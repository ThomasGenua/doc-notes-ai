// Keep the frontend's public import while sharing the same values with the
// standalone server build (whose rootDir cannot include frontend sources).
export { PILOT_ACCEPTANCE, type PilotAcceptance } from '../../server/src/release/pilot-acceptance';
