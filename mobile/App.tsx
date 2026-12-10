import { useEffect, useRef, useState } from 'react';
import {
  Alert,
  AppState,
  Button,
  SafeAreaView,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  View,
} from 'react-native';
import {
  AudioModule,
  RecordingPresets,
  setAudioModeAsync,
  useAudioRecorder,
  useAudioRecorderState,
} from 'expo-audio';
import { randomUUID } from 'expo-crypto';
import { WebView, type WebViewMessageEvent } from 'react-native-webview';
import { discard, register, release, seal, unlock, update, visits, type LocalVisit } from './vault';

const options = { ...RecordingPresets.HIGH_QUALITY, numberOfChannels: 1, sampleRate: 16000, bitRate: 32000 };
const site = process.env.EXPO_PUBLIC_CLINIC_ORIGIN;
function clinicOrigin(value: string | undefined) {
  try {
    const u = new URL(value ?? '');
    return u.protocol === 'https:' && u.origin === value ? u.origin : null;
  } catch {
    return null;
  }
}
const origin = clinicOrigin(site);
const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: '#f7faf9', paddingTop: 28 },
  content: { padding: 22, gap: 16 },
  title: { fontSize: 28, fontWeight: '700', color: '#18362f' },
  text: { color: '#24443a', fontSize: 16 },
  card: { backgroundColor: 'white', borderRadius: 12, padding: 14, gap: 8 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12 },
});
function Handoff({ visit, onClose }: { visit: LocalVisit; onClose: (message: string) => void }) {
  const web = useRef<WebView>(null);
  const stream = useRef<{ nonce: string; data: string; next: number } | null>(null);
  const binding = useRef(visit);
  const opening = useRef(false),
    alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      stream.current = null;
    };
  }, []);
  const path = origin + '/mobile-transfer';
  function tell(msg: Record<string, unknown>) {
    // A navigation between the message and injection cannot deliver bytes to another document.
    web.current?.injectJavaScript(
      'if(location.origin+location.pathname===' +
        JSON.stringify(path) +
        '){window.dispatchEvent(new CustomEvent("gptdoc-transfer",{detail:' +
        JSON.stringify(msg) +
        '}));}true;',
    );
  }
  function part(index: number) {
    const s = stream.current;
    if (!s || index !== s.next) return;
    const total = Math.ceil(s.data.length / 196608);
    if (index >= total) return;
    s.next++;
    tell({
      type: 'chunk',
      nonce: s.nonce,
      id: visit.id,
      index,
      total,
      data: s.data.slice(index * 196608, (index + 1) * 196608),
    });
  }
  async function receive(event: WebViewMessageEvent) {
    const url = new URL(event.nativeEvent.url);
    if (url.origin + url.pathname !== path || event.nativeEvent.data.length > 1200) return;
    let nonce = '';
    try {
      const msg = JSON.parse(event.nativeEvent.data);
      nonce = msg.nonce;
      if (!uuid.test(nonce)) return;
      if (msg.type === 'begin' && uuid.test(msg.owner) && uuid.test(msg.patientId) && !opening.current) {
        opening.current = true;
        try {
          const v = binding.current;
          if (v.actor && (v.actor !== msg.owner || v.patient !== msg.patientId)) throw Error();
          const bound = { ...v, actor: msg.owner, patient: msg.patientId };
          await update(bound);
          binding.current = bound;
          const data = await release(bound);
          if (!alive.current) return;
          stream.current = { nonce, data, next: 0 };
          part(0);
        } finally {
          opening.current = false;
        }
      } else if (stream.current?.nonce === nonce && msg.type === 'next') part(msg.index);
      else if (stream.current?.nonce === nonce && msg.type === 'verified' && msg.id === visit.id) {
        await update({ ...binding.current, verified: true });
        stream.current = null;
        onClose('Desktop review received the recording.');
      }
    } catch {
      stream.current = null;
      tell({ type: 'error', nonce });
    }
  }
  if (!origin) return <Text>A clinic website must be configured for this build.</Text>;
  return (
    <SafeAreaView style={styles.page}>
      <Button title="Back to recordings" onPress={() => onClose('Your recording is saved on this phone.')} />
      <WebView
        ref={web}
        source={{ uri: path }}
        originWhitelist={[origin]}
        incognito
        sharedCookiesEnabled={false}
        allowFileAccess={false}
        javaScriptCanOpenWindowsAutomatically={false}
        setSupportMultipleWindows={false}
        mixedContentMode="never"
        onShouldStartLoadWithRequest={(req) => {
          try {
            return new URL(req.url).origin === origin;
          } catch {
            return false;
          }
        }}
        onMessage={(e) => void receive(e)}
      />
    </SafeAreaView>
  );
}
export default function App() {
  const [unlocked, setUnlocked] = useState(false),
    [consent, setConsent] = useState(false),
    [busy, setBusy] = useState(false);
  const [list, setList] = useState<LocalVisit[]>([]),
    [recording, setRecording] = useState<LocalVisit | null>(null);
  const [selected, setSelected] = useState<LocalVisit | null>(null),
    [notice, setNotice] = useState('');
  const active = useRef<LocalVisit | null>(null),
    sealing = useRef<Promise<void> | null>(null),
    guard = useRef(false);
  const recorder = useAudioRecorder(options, (event) => {
    if (event.isFinished && active.current)
      void finish(active.current).catch(() => setNotice('Unlock the phone to finish saving the recording.'));
  });
  const state = useAudioRecorderState(recorder, 1000);
  useEffect(() => {
    const subscription = AppState.addEventListener('change', (v) => {
      if (v === 'background') {
        setUnlocked(false);
        setSelected(null);
        setConsent(false);
      }
    });
    return () => subscription.remove();
  }, []);
  async function run(fn: () => Promise<void>) {
    if (guard.current) return;
    guard.current = true;
    setBusy(true);
    try {
      await fn();
    } catch (e) {
      setNotice(e instanceof Error ? e.message : 'Unable to complete the operation.');
    } finally {
      guard.current = false;
      setBusy(false);
    }
  }
  async function finish(v: LocalVisit) {
    if (sealing.current) return sealing.current;
    sealing.current = (async () => {
      active.current = null;
      setRecording(null);
      setConsent(false);
      try {
        await seal(v);
        setNotice('Recording saved on this device.');
      } finally {
        setList(await visits());
      }
    })().finally(() => {
      sealing.current = null;
    });
    return sealing.current;
  }
  async function open() {
    await unlock();
    setUnlocked(true);
    const all = await visits();
    setList(all);
    // Also recover a stopped recorder if the OS terminated the app before its finish callback.
    for (const v of all) {
      if (active.current?.id !== v.id) await seal(v).catch(() => {});
    }
  }
  async function start() {
    if (!consent || active.current) return;
    if (sealing.current) await sealing.current;
    if (!(await AudioModule.requestRecordingPermissionsAsync()).granted)
      throw Error('Microphone permission is required.');
    await setAudioModeAsync({
      allowsRecording: true,
      playsInSilentMode: true,
      allowsBackgroundRecording: true,
      interruptionMode: 'doNotMix',
    });
    await recorder.prepareToRecordAsync(options);
    if (!recorder.uri) throw Error('Could not allocate a local recording file.');
    const v = { id: randomUUID(), at: new Date().toISOString(), source: recorder.uri };
    await register(v);
    active.current = v;
    setRecording(v);
    setList(await visits());
    try {
      recorder.record({ forDuration: 3600 });
      setNotice('Recording continues when the screen locks.');
    } catch (e) {
      active.current = null;
      setRecording(null);
      throw e;
    }
  }
  if (!unlocked)
    return (
      <SafeAreaView style={styles.page}>
        <View style={styles.content}>
          <Text style={styles.title}>GPTDoc Recorder</Text>
          <Text style={styles.text}>
            {recording ? 'Recording in progress' : 'Unlock this device to capture or transfer a visit.'}
          </Text>
          <Button title="Unlock recorder" disabled={busy} onPress={() => void run(open)} />
          <Text>{notice}</Text>
        </View>
      </SafeAreaView>
    );
  if (selected)
    return (
      <Handoff
        visit={selected}
        onClose={(message) => {
          setSelected(null);
          setNotice(message);
          void visits().then(setList);
        }}
      />
    );
  return (
    <SafeAreaView style={styles.page}>
      <ScrollView contentContainerStyle={styles.content}>
        <Text style={styles.title}>Visit recorder</Text>
        {recording ? (
          <>
            <Text style={styles.text}>Recording · {Math.floor(state.durationMillis / 1000)} s</Text>
            <Button
              disabled={busy}
              title="Stop and save"
              onPress={() =>
                void run(async () => {
                  const v = active.current;
                  if (v) {
                    await recorder.stop();
                    await finish(v);
                  }
                })
              }
            />
          </>
        ) : (
          <>
            <View style={styles.row}>
              <Switch accessibilityLabel="Patient consent" value={consent} onValueChange={setConsent} />
              <Text style={{ flex: 1 }}>The patient consented to recording this visit.</Text>
            </View>
            <Text>Capture works offline for up to one hour per recording.</Text>
            <Button title="Start recording" disabled={!consent || busy} onPress={() => void run(start)} />
          </>
        )}
        <Text accessibilityLiveRegion="polite">{notice}</Text>
        {list
          .filter((v) => v.id !== recording?.id)
          .map((v) => (
            <View style={styles.card} key={v.id}>
              <Text style={styles.text}>{new Date(v.at).toLocaleString()}</Text>
              <Text>{v.verified ? 'Desktop receipt verified' : 'Saved on this phone'}</Text>
              <Button
                title="Send to desktop review"
                disabled={!origin || busy || !!recording}
                onPress={() =>
                  void run(async () => {
                    await seal(v);
                    setSelected(v);
                  })
                }
              />
              <Button
                title="Delete local copy"
                color="#87352d"
                disabled={busy || !!recording}
                onPress={() =>
                  Alert.alert(
                    'Delete this recording?',
                    v.verified
                      ? 'Desktop review has received this copy.'
                      : 'This phone may hold the only copy.',
                    [
                      { text: 'Keep', style: 'cancel' },
                      {
                        text: 'Delete',
                        style: 'destructive',
                        onPress: () =>
                          void run(async () => {
                            await discard(v);
                            setList(await visits());
                          }),
                      },
                    ],
                  )
                }
              />
            </View>
          ))}
        {!origin && <Text>Set the clinic HTTPS origin when building the app to enable desktop handoff.</Text>}
      </ScrollView>
    </SafeAreaView>
  );
}
