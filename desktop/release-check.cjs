// Release gate. Read-only: never builds, signs, uploads, publishes or installs.
// On Windows and macOS it proves an artifact exists, carries an OS-verified
// signature, matches its published checksum and version, and that the packaged
// configuration contains no localhost URL. It cannot certify clinical,
// privacy or Ontario qualification.
const { execFileSync } = require('node:child_process');
const { createHash } = require('node:crypto');
const { existsSync, readFileSync, readdirSync } = require('node:fs');
const path = require('node:path');
const { validateConfig } = require('./policy.cjs');

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]', '::1']);
const EVIDENCE = {
  'qualification-evidence': ['GPTDOC_DESKTOP_QUALIFICATION_REFERENCE',
    'Windows/macOS hardware and security qualification evidence is missing'],
  'signing-evidence': ['GPTDOC_SIGNING_ATTESTATION_REFERENCE',
    'Independently reviewed code-signing/notarization evidence is missing'],
};

function checksumOf(file) {
  return createHash('sha512').update(readFileSync(file)).digest('base64');
}
function parseUpdateMetadata(text) {
  const version = /^version:\s*['"]?([^'"\s]+)['"]?\s*$/m.exec(text)?.[1] ?? null;
  const updatePath = /^path:\s*['"]?([^'"\n]+?)['"]?\s*$/m.exec(text)?.[1] ?? null;
  const sha512 = [...text.matchAll(/^\s*sha512:\s*['"]?([A-Za-z0-9+/=]+)['"]?\s*$/gm)].map(match => match[1]);
  return { version, path: updatePath, sha512 };
}
function findArtifact(outputDir, platform) {
  const root = path.resolve(outputDir);
  if (!existsSync(root)) return { problem: `The artifact directory ${root} does not exist` };
  const entries = readdirSync(root, { withFileTypes: true });
  if (platform === 'win32') {
    const installers = entries.filter(entry => entry.isFile() && /\.exe$/i.test(entry.name))
      .map(entry => path.join(root, entry.name));
    if (!installers.length) return { problem: `No Windows installer (.exe) was found in ${root}` };
    return { artifact: installers[0], root };
  }
  const apps = [], images = [];
  for (const entry of entries) {
    if (entry.isDirectory() && /^mac/.test(entry.name)) {
      for (const child of readdirSync(path.join(root, entry.name), { withFileTypes: true })) {
        if (child.isDirectory() && child.name.endsWith('.app')) apps.push(path.join(root, entry.name, child.name));
      }
    }
    if (entry.isFile() && entry.name.endsWith('.dmg')) images.push(path.join(root, entry.name));
  }
  if (!apps.length) return { problem: `No signed .app bundle was found under ${root}/mac*` };
  return { artifact: apps[0], image: images[0] ?? null, root };
}
function defaultVerify(artifact, platform, exec) {
  const options = { stdio: 'pipe', timeout: 120000, windowsHide: true };
  if (platform === 'win32') exec('signtool', ['verify', '/pa', '/all', artifact], options);
  else {
    exec('/usr/bin/codesign', ['--verify', '--deep', '--strict', '--verbose=2', artifact], options);
    exec('/usr/sbin/spctl', ['--assess', '--type', 'execute', '--verbose=2', artifact], options);
  }
}
function defaultVersion(artifact, platform, exec) {
  if (platform === 'win32') {
    const environment = { ...process.env, GPTDOC_ARTIFACT: artifact };
    // A parent PowerShell 7 module path can make Windows PowerShell load an
    // incompatible Security module. Let the child resolve its own OS modules.
    delete environment.PSModulePath;
    return String(exec('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
      "$ErrorActionPreference='Stop'; (Get-Item -LiteralPath $env:GPTDOC_ARTIFACT).VersionInfo.ProductVersion"],
    { encoding: 'utf8', env: environment, windowsHide: true, timeout: 60000 })).trim();
  }
  return String(exec('/usr/libexec/PlistBuddy',
    ['-c', 'Print :CFBundleShortVersionString', path.join(artifact, 'Contents', 'Info.plist')],
    { encoding: 'utf8', timeout: 60000 })).trim();
}

function sameArtifactVersion(actual, expected) {
  const value = String(actual ?? '').trim().replace(/^v/i, '');
  if (value === expected) return true;
  // Electron-builder may pad the Windows ProductVersion with a fourth part
  // (0.1.0.0). Compare the three-part release number, but only when the
  // expected version carries no pre-release suffix.
  if (!expected.includes('-')) return /^\d+\.\d+\.\d+/.exec(value)?.[0] === expected;
  return false;
}

function checkRelease({ configPath = process.env.GPTDOC_DESKTOP_CONFIG || path.join(__dirname, 'config.json'),
  outputDir = path.join(__dirname, 'release'),
  platform = process.platform, exec = execFileSync, verify = defaultVerify, readVersion = defaultVersion,
  expectedVersion = require('./package.json').version } = {}) {
  const problems = [], checks = {};
  const add = (code, message) => problems.push({ code, message });
  let config = null;
  try {
    config = validateConfig(JSON.parse(readFileSync(configPath, 'utf8')));
    checks.config = path.resolve(configPath);
  } catch (error) {
    add('config-invalid', 'The desktop config is missing or invalid: ' + error.message);
  }
  if (config) {
    if (config.development) add('config-development', 'Development mode must be disabled in the release config');
    for (const key of ['appUrl', 'apiUrl', 'updateUrl']) {
      const value = config[key];
      if (!value) { add('config-feed', 'Approved HTTPS update feed is missing'); continue; }
      const hostname = new URL(value).hostname;
      if (LOCAL_HOSTS.has(hostname) || hostname.endsWith('.localhost')) {
        add('config-localhost', `${key} must not point at localhost in a release build`);
      }
    }
    checks.feed = config.updateUrl;
  }
  for (const [code, [variable, message]] of Object.entries(EVIDENCE)) {
    if (!process.env[variable]) add(code, `${message} (${variable})`);
  }
  if (!['win32', 'darwin'].includes(platform)) {
    add('platform-skip', `Signature, checksum and version checks need Windows or macOS; this host is ${platform}. A skipped check is not a pass.`);
    return { releasable: false, platform, checks, problems,
      notice: 'Not checked on this host. Run the gate on each target operating system.' };
  }
  const found = findArtifact(outputDir, platform);
  if (found.problem) add('artifact-missing', found.problem);
  if (found.artifact) {
    checks.artifact = found.artifact;
    if (found.image) checks.image = found.image;
    const metadataName = platform === 'win32' ? 'latest.yml' : 'latest-mac.yml';
    const metadataPath = path.join(found.root, metadataName);
    let metadata = null;
    if (!existsSync(metadataPath)) add('metadata-missing', `${metadataName} is missing from ${found.root}`);
    else {
      metadata = parseUpdateMetadata(readFileSync(metadataPath, 'utf8'));
      checks.metadata = metadataPath;
      const actual = checksumOf(found.artifact);
      checks.sha512 = actual;
      if (!metadata.sha512.length) add('metadata-checksum', `${metadataName} contains no sha512 for the artifact`);
      else if (!metadata.sha512.includes(actual)) {
        add('checksum', `The artifact sha512 does not match ${metadataName}; the published bytes and the local artifact differ`);
      }
      if (!metadata.version) add('metadata-version', `${metadataName} contains no version`);
      else if (metadata.version !== expectedVersion) {
        add('version-mismatch', `${metadataName} says ${metadata.version} but package.json says ${expectedVersion}`);
      }
    }
    const blockmaps = readdirSync(found.root).filter(name => name.endsWith('.blockmap'));
    if (!blockmaps.length) add('blockmap-missing', 'No .blockmap file was produced beside the artifact; background downloads need it');
    let version = null;
    try {
      version = readVersion(found.artifact, platform, exec);
      checks.version = version;
    } catch (error) {
      add('version-unreadable', `Could not read the version from the artifact: ${error.message}`);
    }
    if (version !== null && !sameArtifactVersion(version, expectedVersion)) {
      add('artifact-version', `The artifact reports version ${version || '(empty)'} but package.json says ${expectedVersion}`);
    }
    try {
      verify(found.artifact, platform, exec);
      checks.signature = 'verified';
    } catch (error) {
      add('signature', platform === 'win32'
        ? `signtool could not verify an Authenticode signature (is the Windows SDK on PATH?): ${error.message}`
        : `codesign/spctl rejected the .app bundle: ${error.message}`);
    }
    if (platform === 'darwin' && !found.image) add('dmg-missing', 'The distributable .dmg was not found beside the .app');
  }
  const releasable = problems.length === 0;
  return { releasable, platform, checks, problems,
    notice: releasable
      ? 'Artifact, checksum, version, configuration and signature checked on this host. This is not Ontario, clinical or privacy qualification.'
      : 'No release is authorized. Every problem above must be fixed on a machine that holds the signing identities.' };
}

module.exports = { checkRelease, parseUpdateMetadata, checksumOf, findArtifact };

if (require.main === module) {
  const options = {};
  const args = process.argv.slice(2);
  for (let index = 0; index < args.length; index++) {
    const [flag, inline] = args[index].split('=');
    const value = inline ?? args[++index];
    if (flag === '--config') options.configPath = value;
    else if (flag === '--output') options.outputDir = value;
    else if (flag === '--platform') options.platform = value;
    else { console.error(`Unknown option ${args[index]}. Use --config <path>, --output <dir>, --platform <win32|darwin>.`); process.exit(2); }
  }
  const result = checkRelease(options);
  console.log(JSON.stringify(result, null, 2));
  process.exitCode = result.releasable ? 0 : 1;
}
