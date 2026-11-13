import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const bash = process.platform === 'win32' ? 'C:/Program Files/Git/bin/bash.exe' : 'bash';
const helper = fileURLToPath(new URL('../../../deploy/storage-s3.sh', import.meta.url)).replaceAll('\\', '/');
function run(responses: string[], action = 'bucket', region = 'ca-central-1') {
  const dir = mkdtempSync(join(tmpdir(), 'gptdoc-s3-test-'));
  try {
    const status = execFileSync(bash, ['-c', `
      set -euo pipefail
      source "$1"
      fixture=$2; action=$3; region=$4
      values=(${responses.join(' ')})
      aws() {
        [[ "$1 $2 $3 $4" == '--cli-connect-timeout 2 --cli-read-timeout 5' ]] || exit 99
        [[ "$AWS_MAX_ATTEMPTS" == 1 ]] || exit 98
        local count=0 value
        [[ ! -f "$fixture/count" ]] || read -r count < "$fixture/count"
        value=\${values[$count]:-unexpected}
        printf '%s\n' "$((count + 1))" > "$fixture/count"
        printf '%s\n' "$*" >> "$fixture/commands"
        case "$value" in
          ok) printf 'synthetic'; return 0 ;;
          missing) echo 'An error occurred (404) when calling HeadBucket: Not Found' >&2 ;;
          closed) echo 'Connection was closed before we received a valid response' >&2 ;;
          owned) echo 'An error occurred (BucketAlreadyOwnedByYou)' >&2 ;;
          denied) echo 'An error occurred (AccessDenied)' >&2 ;;
          conflict) echo 'An error occurred (BucketAlreadyExists)' >&2 ;;
          tls) echo 'SSL validation failed' >&2 ;;
          unavailable) echo 'An error occurred (ServiceUnavailable)' >&2 ;;
          *) echo "Unexpected AWS call: $*" >&2 ;;
        esac
        return 255
      }
      sleep() { [[ "$1" == 1 ]] || exit 97; }
      if [[ "$action" == bucket ]]; then
        if storage_ensure_bucket http://127.0.0.1:9000 patient-documents "$region"; then printf 0; else printf 1; fi
      else
        if storage_s3 --endpoint-url http://127.0.0.1:9000 s3api put-object --bucket patient-documents --key smoke.bin >/dev/null; then printf 0; else printf 1; fi
      fi
    `, 'storage-test', helper, dir.replaceAll('\\', '/'), action, region], { encoding: 'utf8', timeout: 10_000, stdio: ['ignore', 'pipe', 'pipe'] });
    return { status, commands: readFileSync(join(dir, 'commands'), 'utf8').trim().split('\n') };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test('a missing bucket is created in the selected region and HEAD-verified before upload', () => {
  const result = run(['missing', 'ok', 'ok']);
  assert.equal(result.status, '0');
  assert.equal(result.commands.length, 3);
  assert.match(result.commands[0]!, /head-bucket/);
  assert.match(result.commands[1]!, /create-bucket.*LocationConstraint=ca-central-1/);
  assert.match(result.commands[2]!, /head-bucket/);
});
test('an existing accessible bucket is not recreated', () => {
  assert.equal(run(['ok']).commands.length, 1);
});
test('us-east-1 omits CreateBucketConfiguration', () => {
  assert.doesNotMatch(run(['missing', 'ok', 'ok'], 'bucket', 'us-east-1').commands[1]!, /LocationConstraint/);
});
test('a lost create response followed by own-bucket conflict still requires HEAD', () => {
  const result = run(['missing', 'closed', 'owned', 'ok']);
  assert.equal(result.status, '0');
  assert.equal(result.commands.length, 4);
  assert.match(result.commands[3]!, /head-bucket/);
});
test('post-create visibility is bounded and must actually become ready', () => {
  assert.equal(run(['missing', 'ok', 'missing', 'ok']).status, '0');
  const result = run(['missing', 'ok', 'missing', 'missing', 'missing', 'missing', 'missing']);
  assert.equal(result.status, '1');
  assert.equal(result.commands.length, 7);
});
test('access denied on HEAD does not trigger bucket creation', () => {
  const result = run(['denied']);
  assert.equal(result.status, '1');
  assert.equal(result.commands.length, 1);
});
test('a bucket owned by someone else is never accepted', () => {
  assert.equal(run(['missing', 'conflict']).status, '1');
});
test('smoke upload recovers from a closed connection and temporary service failure', () => {
  const result = run(['closed', 'unavailable', 'ok'], 'upload');
  assert.equal(result.status, '0');
  assert.equal(result.commands.length, 3);
});
test('persistent transport failure stops after five bounded requests', () => {
  const result = run(['closed', 'closed', 'closed', 'closed', 'closed'], 'upload');
  assert.equal(result.status, '1');
  assert.equal(result.commands.length, 5);
});
test('permission and certificate failures fail immediately, not after retries', () => {
  for (const response of ['denied', 'tls']) {
    const result = run([response], 'upload');
    assert.equal(result.status, '1');
    assert.equal(result.commands.length, 1);
  }
});
