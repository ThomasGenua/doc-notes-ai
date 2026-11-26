const { spawnSync } = require('node:child_process');
const { existsSync, readFileSync, rmSync, writeFileSync } = require('node:fs');
const path = require('node:path');
const { validateConfig, validateUpdateFeed } = require('./policy.cjs');

const target = process.argv[2];
const options = process.argv.slice(3);
if (!['dir', 'windows', 'mac'].includes(target)) throw new Error('Choose dir, windows or mac');
if (options.some(option => option !== '--release')) throw new Error('Unknown option; the only supported option is --release');
const release = options.includes('--release');
if (target === 'mac' && process.platform !== 'darwin') throw new Error('Build and test macOS on a Mac');
if (release && target === 'dir') throw new Error('A release build must produce an installer; choose windows or mac');

const developmentConfig = validateConfig(require('./config.json'));
if (!release && !developmentConfig.development) {
  throw new Error('This build script is for unsigned development builds only; pass --release for a signed release build');
}

function required(name, purpose) {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is required for a signed release build: ${purpose}`);
  return value;
}
function windowsSigning() {
  const certificateFile = process.env.GPTDOC_WINDOWS_CERTIFICATE_FILE;
  const certificateSubjectName = process.env.GPTDOC_WINDOWS_CERTIFICATE_SUBJECT;
  if (!certificateFile && !certificateSubjectName) {
    throw new Error('GPTDOC_WINDOWS_CERTIFICATE_FILE (path to the code-signing .pfx) or GPTDOC_WINDOWS_CERTIFICATE_SUBJECT (exact subject name of the certificate in the Windows certificate store) is required for a signed release build');
  }
  required('CSC_KEY_PASSWORD', 'the password for the Windows code-signing key');
  if (!certificateFile) return { certificateSubjectName };
  const file = path.resolve(certificateFile);
  if (!existsSync(file)) throw new Error('GPTDOC_WINDOWS_CERTIFICATE_FILE does not exist on this machine');
  return { certificateFile: file };
}
function macSigning() {
  const identity = process.env.GPTDOC_APPLE_IDENTITY;
  const link = process.env.CSC_LINK;
  if (!identity && !link) {
    throw new Error('GPTDOC_APPLE_IDENTITY (a Developer ID Application identity from `security find-identity -v -p codesigning`) or CSC_LINK (a Developer ID Application .p12) is required for a signed release build');
  }
  if (link) required('CSC_KEY_PASSWORD', 'the password for the Developer ID .p12 supplied in CSC_LINK');
  const teamId = required('APPLE_TEAM_ID', 'the Apple Developer team identifier used for notarization');
  if (!/^[A-Z0-9]{10}$/.test(teamId)) throw new Error('APPLE_TEAM_ID must be the 10-character Apple team identifier');
  required('APPLE_ID', 'the Apple Developer account used for notarization');
  required('APPLE_APP_SPECIFIC_PASSWORD', 'the app-specific password used for notarization');
  return { identity, teamId };
}

const appConfig = release
  ? validateConfig(JSON.parse(readFileSync(path.resolve(required('GPTDOC_DESKTOP_CONFIG',
    'path to the non-development desktop config JSON that the packaged app will ship')), 'utf8')))
  : developmentConfig;
if (release && appConfig.development) throw new Error('GPTDOC_DESKTOP_CONFIG must not be a development configuration');
let feed = null;
if (release) {
  feed = validateUpdateFeed(required('GPTDOC_UPDATE_FEED', 'the approved HTTPS update feed')).href;
  if (!appConfig.updateUrl) throw new Error('The release config must set updateUrl to the same approved HTTPS feed');
  if (appConfig.updateUrl !== feed) throw new Error('GPTDOC_UPDATE_FEED and updateUrl in the release config must be the same URL');
}

const pkg = require('./package.json');
const builderConfig = JSON.parse(JSON.stringify(pkg.build));
const args = target === 'dir' ? ['--dir'] : target === 'windows' ? ['--win', 'nsis'] : ['--mac', 'dmg'];
let stagedConfig = null;
let generatedConfig = null;
if (release) {
  try {
    require.resolve('electron-updater');
  } catch {
    throw new Error('electron-updater is not installed; run `npm ci` in desktop/ before a signed release build');
  }
  const raw = readFileSync(path.resolve(process.env.GPTDOC_DESKTOP_CONFIG), 'utf8');
  stagedConfig = path.join(__dirname, 'config.release.json');
  writeFileSync(stagedConfig, raw);
  builderConfig.files = (Array.isArray(builderConfig.files) ? builderConfig.files : []).filter(file => file !== 'config.json');
  // The packaged app reads config.json from its own asar; ship the operator's
  // release config under that name instead of the committed development one.
  builderConfig.files.push({ from: 'config.release.json', to: 'config.json' });
  builderConfig.publish = [{ provider: 'generic', url: feed }];
  builderConfig.forceCodeSigning = true;
  if (target === 'windows') {
    builderConfig.win = { ...builderConfig.win, signAndEditExecutable: true,
      signingHashAlgorithms: ['sha256'], ...windowsSigning() };
  } else {
    const entitlements = path.join(__dirname, 'entitlements.mac.plist');
    if (!existsSync(entitlements)) throw new Error('entitlements.mac.plist is missing from desktop/');
    const signing = macSigning();
    const mac = { ...builderConfig.mac, target: ['dmg', 'zip'],
      entitlements: 'entitlements.mac.plist', entitlementsInherit: 'entitlements.mac.plist',
      notarize: { teamId: signing.teamId } };
    // An explicit identity wins; otherwise electron-builder resolves CSC_LINK
    // or the Developer ID certificate already installed in the keychain.
    if (signing.identity) mac.identity = signing.identity; else delete mac.identity;
    builderConfig.mac = mac;
  }
  generatedConfig = path.join(__dirname, '.electron-builder.release.json');
  builderConfig.electronDist = path.join(__dirname, 'node_modules/electron/dist');
  writeFileSync(generatedConfig, JSON.stringify(builderConfig, null, 2));
  args.length = 0;
  if (target === 'windows') args.push('--win', 'nsis');
  else args.push('--mac', 'dmg', 'zip');
  args.push('--config', generatedConfig);
}
args.push('--publish', 'never');

console.log(release
  ? `Signed release build for ${feed}. Metadata is written beside the artifacts; this script never uploads and never publishes.`
  : 'Unsigned development build: no signing identity is used, no update feed is configured and publishing is disabled.');

let status = 1;
try {
  const web = spawnSync(process.execPath, [path.join(__dirname, '../node_modules/vite/bin/vite.js'), 'build', '--logLevel', 'error'], {
    cwd: path.join(__dirname, '..'), stdio: 'inherit', env: { ...process.env, VITE_API_URL: appConfig.apiUrl },
  });
  if (web.status === 0) {
    const environment = release ? { ...process.env }
      : { ...process.env, CSC_IDENTITY_AUTO_DISCOVERY: 'false', CSC_LINK: '', WIN_CSC_LINK: '' };
    const builderArgs = release ? args : [...args,
      '--config.electronDist=' + path.join(__dirname, 'node_modules/electron/dist')];
    const result = spawnSync(process.execPath, [require.resolve('electron-builder/cli.js'), ...builderArgs], {
      cwd: __dirname, stdio: 'inherit', env: environment,
    });
    status = result.status ?? 1;
  }
} finally {
  if (stagedConfig) rmSync(stagedConfig, { force: true });
  if (generatedConfig) rmSync(generatedConfig, { force: true });
}
process.exit(status);
