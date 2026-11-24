# Video visits: choosing and running the bridge

Video visits (`VideoVisitRoomView`) embed a Jitsi room. Where that room lives
decides who can join a consultation. See issue #12.

| Bridge | Who can join | Agreement | Status in this app |
| --- | --- | --- | --- |
| Public `meet.jit.si` | Anyone with the link | None | Refused unless `VITE_ALLOW_PUBLIC_BRIDGE=true` (demos only) |
| Contracted healthcare video provider | Provider's controls | Signed DPA/BAA | Set `VITE_JITSI_DOMAIN` if it is Jitsi-compatible; a warning remains because this app does not sign clinicians in |
| Self-hosted Jitsi with JWT auth (this guide) | Clinicians with a token minted by the API; patients only once admitted from the lobby | Needed only if someone else operates the host | Supported end to end |

Neither real option can be completed from this repository: both need a server,
a domain and, for a provider or a hosting operator, a signed agreement. What
the repository provides is the app side and the bridge configuration.

> **Still required of the operator (issue #12 is not closed by this repo).**
> Host the bridge in Canada or sign a data-processing agreement with whoever
> does; set `VITE_JITSI_DOMAIN` / `JITSI_*` / `VITE_JITSI_TOKEN_AUTH` to the
> private bridge; leave `VITE_ALLOW_PUBLIC_BRIDGE` unset for any build that
> sees patients; and update the subprocessor sentence in `src/pages/Privacy.tsx`
> only once an agreement actually exists. A production build with
> `VITE_ALLOW_PUBLIC_BRIDGE=true` is refused at configure time (`vite.config.ts`).

## How the self-hosted mode works

1. The clinician selects an appointment. The app generates a random room name
   (`gptdoc-` + 128 bits). The patient link is `https://<bridge>/<room>` with
   **no credential in it**.
2. On **Start Visit** the app calls `POST /clinical/telehealth-room`. The API
   signs an HS256 token with `JITSI_JWT_APP_SECRET`, scoped to that one room,
   valid for `JITSI_JWT_TTL_SECONDS` (default 2 h), marking the clinician as
   moderator and lobby-bypass. It names no patient.
3. Only a token holder can create a room. The patient joins as a guest, which
   Jitsi admits only once the room exists, and lands in the lobby; the clinician
   admits them by name.
4. If the token cannot be minted, or the API is configured for a different
   bridge than the frontend was built for, the visit does not start, and no
   consent or disclosure is recorded for a call that never happened.

The telehealth disclosure (`POST /clinical/telehealth-disclosure`) and consent
record are written as before, naming the bridge.

## Setting it up

### 1. Host (operator)

A VM in Canada (PHIPA; the rest of the stack is in `ca-central-1`) with a public
IP, 4 vCPU / 8 GB is comfortable for a small clinic. Open TCP 80, 443 and
**UDP 10000** (media). Point a DNS name, e.g. `meet.example.ca`, at it.

### 2. Jitsi

Use an upstream release of
[docker-jitsi-meet](https://github.com/jitsi/docker-jitsi-meet/releases):

```sh
# on the Jitsi host
curl -L https://github.com/jitsi/docker-jitsi-meet/archive/refs/tags/<release>.tar.gz | tar xz
cd docker-jitsi-meet-<release>
cp env.example .env
./gen-passwords.sh
mkdir -p ~/.jitsi-meet-cfg/{web,transcripts,prosody/config,prosody/prosody-plugins-custom,jicofo,jvb,jigasi,jibri}
```

Merge the values from [`deploy/jitsi/jitsi.env.example`](../deploy/jitsi/jitsi.env.example)
into `.env`. Generate the shared secret once and keep it out of git:

```sh
node -e "console.log(require('crypto').randomBytes(48).toString('base64url'))"
```

### 3. Lobby plugins

Jitsi's lobby is off for new rooms unless a moderator turns it on. Two
community plugins make it on by default and let the clinician's token skip it:

```sh
cd ~/.jitsi-meet-cfg/prosody/prosody-plugins-custom
curl -fLo mod_lobby_autostart.lua https://raw.githubusercontent.com/jitsi-contrib/prosody-plugins/main/lobby_autostart/mod_lobby_autostart.lua
curl -fLo mod_token_lobby_bypass.lua https://raw.githubusercontent.com/jitsi-contrib/prosody-plugins/main/token_lobby_bypass/mod_token_lobby_bypass.lua
```

They are enabled by `XMPP_MODULES` / `XMPP_MUC_MODULES` in the env file. Review
the plugin source before installing; pin to a commit for production.

Then `docker compose up -d`.

### 4. GPTDoc

In the root `.env` used by `docker-compose.yml` (see
[`deploy/compose.env.example`](../deploy/compose.env.example)):

```env
VITE_JITSI_DOMAIN=meet.example.ca
VITE_JITSI_TOKEN_AUTH=true
JITSI_DOMAIN=meet.example.ca
JITSI_JWT_APP_ID=gptdoc
JITSI_JWT_APP_SECRET=<same secret as JWT_APP_SECRET on the Jitsi host>
```

Leave `VITE_ALLOW_PUBLIC_BRIDGE` unset. Rebuild the frontend (the `VITE_*`
values are compiled in) and restart the API. The API refuses to start with
only some of the `JITSI_*` values set, a secret under 32 characters, or
`JITSI_DOMAIN=meet.jit.si`.

### 5. Verify before seeing patients

- Opening `https://meet.example.ca/anything` without a token waits for the
  host (or asks to sign in) and does not create a room.
- Start a visit from GPTDoc: the call opens without a prompt.
- Open the patient link in a private window: it waits in the lobby, and the
  clinician sees a request to admit.
- Recording, live streaming and transcription are absent from the toolbar.

### 6. Paperwork the code cannot do

- If anyone other than the clinic operates the Jitsi host (a hosting provider,
  an IT contractor), sign a data-processing agreement with them.
- Add the bridge to the privacy impact assessment
  (`docs/regulatory/`).
- Update the Jitsi entry in the subprocessor list in `src/pages/Privacy.tsx`:
  self-hosted means Jitsi is no longer a subprocessor, but the host operator is.
  It currently says an agreement **must be in place before production
  processing**; change it only once that is true.
- Close issue #12.
