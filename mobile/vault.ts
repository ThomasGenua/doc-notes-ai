import { Directory, File, Paths } from 'expo-file-system';
import { AESEncryptionKey, AESSealedData, aesEncryptAsync, aesDecryptAsync } from 'expo-crypto';
import * as SecureStore from 'expo-secure-store';
import * as LocalAuthentication from 'expo-local-authentication';

export interface LocalVisit {
  id: string;
  at: string;
  source: string;
  actor?: string;
  patient?: string;
  verified?: boolean;
}
const options = { keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY };
const dir = new Directory(Paths.document, 'recorded-visits');
const keyName = (id: string) => 'gptdoc.key.' + id;
const metaName = (id: string) => 'gptdoc.visit.' + id;
const storage = (id: string) => new File(dir, id + '.aes');
export async function unlock() {
  if ((await LocalAuthentication.getEnrolledLevelAsync()) === LocalAuthentication.SecurityLevel.NONE)
    throw Error('Set a device passcode to protect recordings.');
  if (
    !(
      await LocalAuthentication.authenticateAsync({
        promptMessage: 'Unlock visit recordings',
        cancelLabel: 'Cancel',
      })
    ).success
  )
    throw Error('Unlock the recorder to continue.');
}
export async function visits() {
  const ids = JSON.parse((await SecureStore.getItemAsync('gptdoc.visits')) ?? '[]') as string[];
  const items = await Promise.all(
    ids.map(async (id) => {
      const raw = await SecureStore.getItemAsync(metaName(id));
      return raw ? (JSON.parse(raw) as LocalVisit) : null;
    }),
  );
  return items.filter((v): v is LocalVisit => !!v);
}
export async function update(v: LocalVisit) {
  await SecureStore.setItemAsync(metaName(v.id), JSON.stringify(v), options);
}
export async function register(v: LocalVisit) {
  const ids = (await visits()).map((x) => x.id);
  const key = await AESEncryptionKey.generate();
  await SecureStore.setItemAsync(keyName(v.id), await key.encoded('base64'), options);
  await update(v);
  await SecureStore.setItemAsync('gptdoc.visits', JSON.stringify([...ids, v.id]), options);
}
async function keyFor(id: string) {
  const encoded = await SecureStore.getItemAsync(keyName(id));
  if (!encoded) throw Error('This device cannot unlock the recording.');
  return AESEncryptionKey.import(encoded, 'base64');
}
export async function seal(v: LocalVisit) {
  if (!dir.exists) dir.create({ idempotent: true, intermediates: true });
  const raw = new File(v.source),
    saved = storage(v.id);
  if (!saved.exists) {
    if (!raw.exists || !raw.size)
      throw Error('No complete audio file is available. Retry after recording stops.');
    if (raw.size > 19 * 1024 * 1024) throw Error('This recording exceeds the mobile handoff size limit.');
    const encrypted = await aesEncryptAsync(await raw.bytes(), await keyFor(v.id));
    const temp = new File(dir, v.id + '.partial');
    temp.write((await encrypted.combined('bytes')) as Uint8Array);
    temp.move(saved);
  }
  if (raw.exists) raw.delete();
}
export async function release(v: LocalVisit) {
  await seal(v);
  return aesDecryptAsync(AESSealedData.fromCombined(await storage(v.id).bytes()), await keyFor(v.id), {
    output: 'base64',
  });
}
export async function discard(v: LocalVisit) {
  for (const file of [new File(v.source), storage(v.id), new File(dir, v.id + '.partial')])
    if (file.exists) file.delete();
  await SecureStore.deleteItemAsync(keyName(v.id));
  await SecureStore.deleteItemAsync(metaName(v.id));
  await SecureStore.setItemAsync('gptdoc.visits', JSON.stringify((await visits()).map((x) => x.id)), options);
}
