import { SignJWT } from 'jose';

/**
 * Room tokens for a self-hosted Jitsi with JWT authentication.
 *
 * On a JWT-secured Jitsi a room can only be created by someone holding a token
 * signed with the deployment's app secret. Patients get no token: they join as
 * guests (ENABLE_GUESTS=1), which Jitsi only admits once an authenticated
 * participant has opened the room, and the clinician admits them from the lobby.
 * A bearer token in a patient link would be a credential anyone the link is
 * forwarded to could use; a guest in a lobby has to be let in by name.
 *
 * The token is scoped to one room and expires. It names no patient: the room
 * name is random and the display name is the clinician's own.
 */

export const ROOM_NAME = /^gptdoc-[0-9a-f]{32}$/;

export interface JitsiTokenConfig {
  domain: string;
  appId: string;
  appSecret: string;
  ttlSeconds: number;
}

export interface JitsiClinician {
  userId: string;
  email?: string | null;
}

export async function clinicianRoomToken(
  config: JitsiTokenConfig,
  room: string,
  clinician: JitsiClinician,
  now: Date = new Date(),
): Promise<{ token: string; expiresAt: string }> {
  if (!ROOM_NAME.test(room)) throw new Error('invalid room name');
  const issuedAt = Math.floor(now.getTime() / 1000);
  const expiresAt = issuedAt + config.ttlSeconds;

  const token = await new SignJWT({
    room,
    context: {
      user: {
        id: clinician.userId,
        name: 'Clinician',
        ...(clinician.email ? { email: clinician.email } : {}),
        moderator: true,
        // The bridge starts every room with the lobby on (lobby_autostart);
        // token_lobby_bypass lets the clinician past it to admit the patient.
        lobby_bypass: true,
      },
    },
  })
    .setProtectedHeader({ alg: 'HS256', typ: 'JWT' })
    .setIssuer(config.appId)
    .setAudience('jitsi')
    // prosody's token_verification compares `sub` with its XMPP domain, which
    // in docker-jitsi-meet is the internal `meet.jitsi`, not the public host.
    // `*` defers to the room claim, which is what scopes this token.
    .setSubject('*')
    .setIssuedAt(issuedAt)
    .setNotBefore(issuedAt - 30)
    .setExpirationTime(expiresAt)
    .sign(new TextEncoder().encode(config.appSecret));

  return { token, expiresAt: new Date(expiresAt * 1000).toISOString() };
}
