import { useUiTranslation } from '@/hooks/useUiTranslation';
import { useCallback, useEffect, useState } from 'react';
import { AlertCircle, Mic, Square } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { useMicrophoneTest } from '@/hooks/useMicrophoneTest';
import {
  describeDevice,
  listAudioInputs,
  recalledDevice,
  rememberDevice,
  resolveDevice,
  type AudioInput,
} from '@/lib/audioDevices';

/**
 * Choosing a microphone, and checking it works, before the patient is in the
 * room.
 *
 * The scribe used to take whatever the operating system called the default. On
 * a clinic workstation that is often a webcam array pointed at the ceiling or a
 * dock nobody speaks into, and the first evidence was a thin transcript after
 * the consultation had already happened.
 */

/** The picker's value for "whatever the operating system prefers". */
const SYSTEM_DEFAULT = 'system-default';

interface MicrophoneSetupProps {
  deviceId: string | null;
  onDeviceChange: (deviceId: string | null) => void;
  /**
   * False while an encounter is running. The device cannot be swapped under a
   * live recording — see the deliberate-change rule in recordingState.ts.
   */
  canChange: boolean;
  /** Copy explaining why the picker is locked, when it is. */
  lockedReason?: string;
  /** The consultation's bounded clinic check can own the local test instead. */
  showTest?: boolean;
}

export function MicrophoneSetup({
  deviceId,
  onDeviceChange,
  canChange,
  lockedReason,
  showTest = true,
}: MicrophoneSetupProps) {
  const ui = useUiTranslation();
  const [devices, setDevices] = useState<AudioInput[]>([]);
  const [missingRemembered, setMissingRemembered] = useState(false);
  const test = useMicrophoneTest(deviceId);
  const stopTest = test.stop;
  useEffect(() => { if (!canChange || !showTest) stopTest(); }, [canChange, showTest, stopTest]);

  const refresh = useCallback(async () => {
    const found = await listAudioInputs();
    setDevices(found);
    return found;
  }, []);

  // The remembered choice is only resolvable once the device list is known, so
  // it is applied here rather than at first render.
  useEffect(() => {
    let cancelled = false;
    void refresh().then((found) => {
      if (cancelled || found.length === 0) return;
      const resolution = resolveDevice(recalledDevice(), found);
      setMissingRemembered(resolution.status === 'remembered-device-missing');
      if (resolution.status === 'remembered-device-missing') {
        // The saved id no longer resolves — the headset was unplugged, or the
        // browser re-randomised its ids when site data was cleared. Forget it
        // rather than leaving a preference that silently never applies.
        rememberDevice(null);
      }
      onDeviceChange(resolution.deviceId);
    });
    return () => { cancelled = true; };
    // Runs once: re-resolving on every parent render would fight the
    // clinician's own selection.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [refresh]);

  // Labels are withheld until permission has been granted at least once, so the
  // list is worth re-reading after a test — and after anything is plugged in.
  useEffect(() => {
    if (typeof navigator === 'undefined' || !navigator.mediaDevices) return;
    const onChange = () => { void refresh(); };
    navigator.mediaDevices.addEventListener?.('devicechange', onChange);
    return () => navigator.mediaDevices.removeEventListener?.('devicechange', onChange);
  }, [refresh]);

  useEffect(() => {
    if (!test.testing) void refresh();
  }, [refresh, test.testing]);

  const select = (value: string) => {
    const next = value === SYSTEM_DEFAULT ? null : value;
    setMissingRemembered(false);
    rememberDevice(next);
    onDeviceChange(next);
    // The old device is still open if a test is running; it is not the one
    // being asked about any more.
    if (test.testing) test.stop();
  };

  const meter = Math.min(100, Math.round(test.level * 400));

  return (
    <div className="space-y-2">
      <Label htmlFor="scribe-microphone" className="text-sm font-medium">{ui("Microphone")}</Label>

      <div className="flex flex-wrap items-center gap-2">
        <Select
          value={deviceId ?? SYSTEM_DEFAULT}
          onValueChange={select}
          disabled={!canChange}
        >
          <SelectTrigger id="scribe-microphone" className="w-full sm:w-72">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={SYSTEM_DEFAULT}>{ui("System default microphone")}</SelectItem>
            {devices
              .filter((d) => d.deviceId && d.deviceId !== 'default')
              .map((device, index) => (
                <SelectItem key={device.deviceId} value={device.deviceId}>
                  {describeDevice(device, index)}
                </SelectItem>
              ))}
          </SelectContent>
        </Select>

        {showTest && <Button
          type="button"
          disabled={!canChange}
          variant="outline"
          size="sm"
          onClick={() => (test.testing ? test.stop() : void test.start())}
          className="gap-2"
        >
          {test.testing ? (
            <><Square className="w-4 h-4" />{ui("Stop test")}</>
          ) : (
            <><Mic className="w-4 h-4" />{ui("Test microphone")}</>
          )}
        </Button>}
      </div>

      {!canChange && lockedReason && (
        <p className="text-xs text-muted-foreground">{lockedReason}</p>
      )}

      {missingRemembered && (
        <p className="text-xs text-warning">{ui("The microphone saved for this workstation is no longer connected. The system default is selected instead — check it before recording.")}</p>
      )}

      {devices.length === 0 && (
        <p className="text-xs text-muted-foreground">{ui("No microphones are listed yet. Connect one, or run the test once to let the browser name the devices it has.")}</p>
      )}

      {test.testing && (
        <div className="space-y-1" aria-live="polite">
          <div
            className="h-2 w-full rounded bg-muted overflow-hidden"
            role="meter"
            aria-label={ui("Microphone input level")}
            aria-valuenow={meter}
            aria-valuemin={0}
            aria-valuemax={100}
          >
            <div
              className="h-full bg-primary transition-[width] duration-75"
              style={{ width: `${meter}%` }}
            />
          </div>
          <p className="text-xs text-muted-foreground">
            {ui(test.noInputDetected
              ? 'No sound is reaching this microphone. Check it is not muted, and that the right one is selected.'
              : 'Speak normally — the bar should move.')}
          </p>
          {/* A level meter proves samples are arriving and are not silence. It
              says nothing about whether the transcript will be any good, which
              depends on the room, the accent and the vocabulary. Claiming more
              than it shows is how a clinician ends up trusting a bad setup. */}
          <p className="text-xs text-muted-foreground">{ui("This checks that audio reaches the browser. It is not a check of transcription accuracy.")}</p>
        </div>
      )}

      {test.error && (
        <p className="flex items-start gap-2 text-xs text-destructive">
          <AlertCircle className="w-3.5 h-3.5 mt-0.5 flex-shrink-0" />
          <span>{test.error}</span>
        </p>
      )}
    </div>
  );
}
