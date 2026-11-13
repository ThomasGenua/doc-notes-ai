import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const bash = process.platform === 'win32' ? 'C:/Program Files/Git/bin/bash.exe' : 'bash';
const helper = fileURLToPath(new URL('../../../deploy/storage-request.sh', import.meta.url)).replaceAll('\\', '/');
function run(statuses: number[], emitStatus = false) {
  return execFileSync(bash, ['-c', `
    set -euo pipefail
    source "$1"
    fixture=$(mktemp -d)
    trap 'rm -f "$fixture/count" "$fixture/output"; rmdir "$fixture"' EXIT
    printf '0\n' > "$fixture/count"
    calls=0; waits=0; values=(${statuses.join(' ')})
    curl() {
      [[ "$1 $2 $3 $4" == '--connect-timeout 2 --max-time 5' ]] || exit 99
      read -r calls < "$fixture/count"
      calls=$((calls + 1))
      printf '%s\n' "$calls" > "$fixture/count"
      if [[ '${emitStatus}' == true ]]; then
        if [[ "\${values[$((calls - 1))]}" == 0 ]]; then printf 403; else printf 000; fi
      fi
      return "\${values[$((calls - 1))]}"
    }
    sleep() { [[ "$1" == 1 ]] || exit 98; waits=$((waits + 1)); }
    if storage_request -fsS https://synthetic.invalid > "$fixture/output"; then status=0; else status=$?; fi
    read -r calls < "$fixture/count"
    printf '%s %s %s' "$status" "$calls" "$waits"
    if [[ '${emitStatus}' == true ]]; then printf ' %s' "$(< "$fixture/output")"; fi
  `, 'storage-test', helper], { encoding: 'utf8', timeout: 10_000 });
}
test('synthetic CORS requests recover from bounded startup transport failures', () => {
  assert.equal(run([52, 56, 7, 28, 0]), '0 5 4');
});
test('HTTP failures and other curl failures are never retried', () => {
  assert.equal(run([22]), '22 1 0');
  assert.equal(run([60]), '60 1 0');
});
test('a persistent transport failure remains a failure after five attempts', () => {
  assert.equal(run([52, 52, 52, 52, 52]), '52 5 4');
});

test('only the successful HTTP status reaches stdout after transport retries', () => {
  assert.equal(run([52, 56, 0], true), '0 3 2 403');
  assert.equal(run([52, 52, 52, 52, 52], true), '52 5 4 ');
});
