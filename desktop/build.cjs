const { spawnSync } = require('node:child_process');
const path = require('node:path');
const config = require('./config.json');
require('./policy.cjs').validateConfig(config);
if (!config.development) throw new Error('This build script is for unsigned development builds only');
const target = process.argv[2];
if (!['dir', 'windows', 'mac'].includes(target)) throw new Error('Choose dir, windows or mac');
if (target === 'mac' && process.platform !== 'darwin') throw new Error('Build and test macOS on a Mac');
const args = target === 'dir' ? ['--dir'] : target === 'windows' ? ['--win', 'nsis'] : ['--mac', 'dmg'];
const web = spawnSync(process.execPath, [path.join(__dirname, '../node_modules/vite/bin/vite.js'), 'build', '--logLevel', 'error'], {
  cwd: path.join(__dirname, '..'), stdio: 'inherit', env: { ...process.env, VITE_API_URL: config.apiUrl },
});
if (web.status !== 0) process.exit(web.status ?? 1);
const result = spawnSync(process.execPath, [require.resolve('electron-builder/cli.js'), ...args, '--publish', 'never',
  '--config.electronDist=' + path.join(__dirname, 'node_modules/electron/dist')], {
  cwd: __dirname, stdio: 'inherit', env: { ...process.env, CSC_IDENTITY_AUTO_DISCOVERY: 'false', CSC_LINK: '', WIN_CSC_LINK: '' },
});
process.exit(result.status ?? 1);
