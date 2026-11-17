/**
 * Where video visits are hosted, and how a room on it is opened.
 *
 * On the public meet.jit.si bridge the room name is the only access control:
 * anyone who has the link joins. A private bridge is set with
 * VITE_JITSI_DOMAIN. With VITE_JITSI_TOKEN_AUTH=true the bridge is a self-hosted
 * Jitsi that requires a signed token to open a room (docs/video-bridge.md): the
 * API mints one for the signed-in clinician, and the patient's link carries no
 * token — the patient joins as a guest and waits in the lobby.
 */

export const PUBLIC_BRIDGE = 'meet.jit.si';

export interface BridgeSettings {
  domain: string;
  isPublic: boolean;
  /** The public bridge without VITE_ALLOW_PUBLIC_BRIDGE: the screen refuses. */
  blocked: boolean;
  /** Rooms are opened with a token minted by the API. */
  tokenAuth: boolean;
}

export interface BridgeEnv {
  VITE_JITSI_DOMAIN?: string;
  VITE_ALLOW_PUBLIC_BRIDGE?: string;
  VITE_JITSI_TOKEN_AUTH?: string;
}

export function bridgeSettings(env: BridgeEnv): BridgeSettings {
  const domain = (env.VITE_JITSI_DOMAIN ?? '').trim().toLowerCase() || PUBLIC_BRIDGE;
  const isPublic = domain === PUBLIC_BRIDGE;
  return {
    domain,
    isPublic,
    blocked: isPublic && env.VITE_ALLOW_PUBLIC_BRIDGE !== 'true',
    // Token auth on the public bridge would be meaningless; it has no secret
    // this deployment holds.
    tokenAuth: !isPublic && env.VITE_JITSI_TOKEN_AUTH === 'true',
  };
}

/** What the patient is sent. Never carries a token. */
export function patientRoomUrl(domain: string, room: string): string {
  return `https://${domain}/${encodeURIComponent(room)}`;
}

/** What the clinician's embedded call opens. */
export function clinicianRoomUrl(domain: string, room: string, token: string | null): string {
  const query = token ? `?jwt=${encodeURIComponent(token)}` : '';
  return `${patientRoomUrl(domain, room)}${query}#config.prejoinPageEnabled=false`;
}

/**
 * The server and this build must agree on the bridge. A token minted for one
 * deployment opening a room on another would fail at best; at worst a stale
 * build would send patients somewhere the server does not vouch for.
 */
export function bridgeMismatch(expected: string, fromServer: string): boolean {
  return expected.toLowerCase() !== fromServer.trim().toLowerCase();
}
