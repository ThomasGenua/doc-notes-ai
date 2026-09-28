import { describe, expect, it } from 'vitest';
import { PROVINCIAL_REGISTRIES } from './provincialRegistries';

describe('provincial physician registers', () => {
  it('covers every province and territory once, over https', () => {
    expect(PROVINCIAL_REGISTRIES).toHaveLength(13);
    const codes = PROVINCIAL_REGISTRIES.map((r) => r.code);
    expect(new Set(codes).size).toBe(codes.length);
    for (const registry of PROVINCIAL_REGISTRIES) {
      expect(registry.collegeUrl.startsWith('https://'), registry.code).toBe(true);
    }
  });

  it('points at the registers that replaced the pages which now 404', () => {
    const urls = PROVINCIAL_REGISTRIES.map((r) => r.collegeUrl);
    expect(urls).toContain('https://member.cpsm.mb.ca/member/profilesearch');
    expect(urls).toContain('https://cpsnl.alinityapp.com/Client/PublicDirectory/');
    expect(urls).toContain('https://cpsns.ns.ca/registrant-search/');
    expect(urls).toContain('https://www.cmq.org/fr/proteger-le-public/acceder-repertoire-medecins');
    expect(urls).not.toContain('https://www.cpsm.mb.ca/find-a-physician');
    expect(urls).not.toContain('https://www.cpsnl.ca/web/PhysicianSearch.asp');
    expect(urls).not.toContain('https://cpsns.ns.ca/find-a-doctor/');
    expect(urls).not.toContain('https://www.cmq.org/page/fr/trouver-un-medecin.aspx');
    expect(urls).toContain('https://www.cps.sk.ca/imis/PhysicianSearch');
    expect(urls).toContain('https://www.hss.gov.nt.ca/en/services/medical-licence');
    expect(urls).toContain('https://nuphysicians.ca/contact-us');
    expect(urls).toContain(
      'https://www.yukonmedicalcouncil.ca/index.php/public/check-if-a-physician-is-licensed',
    );
    expect(urls).not.toContain('https://yukon.ca/en/health-and-wellness');
    expect(urls).not.toContain('https://www.gov.nu.ca/health');
  });
});
