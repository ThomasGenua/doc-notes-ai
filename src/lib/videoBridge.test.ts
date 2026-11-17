import { describe, expect, it } from 'vitest';
import { bridgeMismatch, bridgeSettings, clinicianRoomUrl, patientRoomUrl } from './videoBridge';

const room = `gptdoc-${'ab'.repeat(16)}`;

describe('bridgeSettings', () => {
  it('refuses the public bridge unless it is explicitly allowed', () => {
    expect(bridgeSettings({})).toEqual({ domain: 'meet.jit.si', isPublic: true, blocked: true, tokenAuth: false });
    expect(bridgeSettings({ VITE_ALLOW_PUBLIC_BRIDGE: 'true' }).blocked).toBe(false);
    expect(bridgeSettings({ VITE_JITSI_DOMAIN: 'MEET.JIT.SI ' }).blocked).toBe(true);
  });

  it('never claims token auth on the public bridge', () => {
    expect(bridgeSettings({ VITE_JITSI_TOKEN_AUTH: 'true', VITE_ALLOW_PUBLIC_BRIDGE: 'true' }).tokenAuth).toBe(false);
  });

  it('uses a private bridge, with token auth only when asked for', () => {
    expect(bridgeSettings({ VITE_JITSI_DOMAIN: 'meet.clinic.example' })).toEqual({
      domain: 'meet.clinic.example', isPublic: false, blocked: false, tokenAuth: false,
    });
    expect(bridgeSettings({ VITE_JITSI_DOMAIN: 'meet.clinic.example', VITE_JITSI_TOKEN_AUTH: 'true' }).tokenAuth).toBe(true);
  });
});

describe('room URLs', () => {
  it('keeps the token out of the patient link', () => {
    expect(patientRoomUrl('meet.clinic.example', room)).toBe(`https://meet.clinic.example/${room}`);
  });

  it('puts the token only on the clinician URL', () => {
    expect(clinicianRoomUrl('meet.clinic.example', room, 'a.b.c')).toBe(
      `https://meet.clinic.example/${room}?jwt=a.b.c#config.prejoinPageEnabled=false`,
    );
    expect(clinicianRoomUrl('meet.clinic.example', room, null)).toBe(
      `https://meet.clinic.example/${room}#config.prejoinPageEnabled=false`,
    );
  });

  it('detects a server minting for a different bridge', () => {
    expect(bridgeMismatch('meet.clinic.example', 'MEET.clinic.example')).toBe(false);
    expect(bridgeMismatch('meet.clinic.example', 'other.example')).toBe(true);
  });
});
