import { fileURLToPath } from 'node:url';
import { runPilotReleaseCommand } from '../src/release/pilot-release-command.js';

process.exitCode = await runPilotReleaseCommand(process.argv.slice(2), fileURLToPath(new URL('../../', import.meta.url)));
