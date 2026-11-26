/**
 * Two gates, both required for a production phone capture session:
 *
 * 1. the server has a TURN relay configured (server/src/companion/sessions.ts),
 *    because host candidates alone only work on one LAN; and
 * 2. the bundle was built with VITE_PHONE_COMPANION=1.
 *
 * Development remains available without the build flag for qualification.
 * The refusal is explicit: a production page must not silently try host-only
 * candidates and appear to work on the developer's desk.
 */
export function companionBuildAllowed(production: boolean, flag: string | undefined): boolean {
  return !production || flag === '1';
}

export function companionBuildRefusal(production: boolean, flag: string | undefined): string | null {
  if (companionBuildAllowed(production, flag)) return null;
  return 'Phone capture is not enabled in this production build. Set VITE_PHONE_COMPANION=1 when building the companion surface, and configure TURN on the server.';
}
