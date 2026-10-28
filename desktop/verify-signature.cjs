// Read-only qualification helper. Never signs, uploads, installs or updates.
const { execFileSync } = require('node:child_process');
const { resolve } = require('node:path');
const { existsSync } = require('node:fs');
function verifySignature(file, identity, platform = process.platform, run = execFileSync) {
  const artifact = resolve(file);
  if (!existsSync(artifact)) throw new Error('Artifact does not exist');
  if (platform === 'win32') {
    if (!/^[a-f0-9]{40}$/i.test(identity)) throw new Error('Expected Windows signer certificate thumbprint is required');
    const environment = { ...process.env, GPTDOC_VERIFY_ARTIFACT: artifact };
    // A parent PowerShell 7 module path can make Windows PowerShell load an
    // incompatible Security module. Let the child resolve its own OS modules.
    delete environment.PSModulePath;
    const result = JSON.parse(run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
      "$ErrorActionPreference='Stop'; $s=Get-AuthenticodeSignature -LiteralPath $env:GPTDOC_VERIFY_ARTIFACT; @{status=[string]$s.Status;thumbprint=$s.SignerCertificate.Thumbprint;timestamped=($null -ne $s.TimeStamperCertificate)} | ConvertTo-Json -Compress"],
    { encoding: 'utf8', env: environment, windowsHide: true, timeout: 60000 }));
    if (result.status !== 'Valid' || result.thumbprint?.toLowerCase() !== identity.toLowerCase() || !result.timestamped) throw new Error('Valid, timestamped signature from the expected publisher is required');
  } else if (platform === 'darwin') {
    if (!/^[A-Z0-9]{10}$/.test(identity)) throw new Error('Expected Apple team identifier is required');
    run('/usr/bin/codesign', ['--verify', '--deep', '--strict', '--verbose=2', '-R', `anchor apple generic and certificate leaf[subject.OU] = "${identity}"`, artifact], { timeout: 60000, stdio: 'pipe' });
    run('/usr/sbin/spctl', ['--assess', '--type', 'execute', '--verbose=2', artifact], { timeout: 60000, stdio: 'pipe' });
    run('/usr/bin/xcrun', ['stapler', 'validate', artifact], { timeout: 60000, stdio: 'pipe' });
  } else throw new Error('Verify on the target Windows or macOS machine');
  return { platform, verified: true, notice: 'Signature checks only; not clinical, privacy or hardware qualification. Updates remain disabled.' };
}
module.exports = { verifySignature };
if (require.main === module) {
  try {
    if (process.argv.length !== 4) throw Error('Usage: node verify-signature.cjs artifact expected-publisher-identity');
    console.log(JSON.stringify(verifySignature(process.argv[2], process.argv[3]), null, 2));
  } catch { console.error('Signature/notarization verification failed. No release is authorized. Supply an artifact and its independently confirmed publisher identity.'); process.exitCode = 1; }
}
