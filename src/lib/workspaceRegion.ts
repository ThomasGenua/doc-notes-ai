import { PROVINCES } from './provinces';
import type { JurisdictionCode } from './jurisdiction';

export type ResourceRegion = JurisdictionCode | 'international';
export type RegionPreference = ResourceRegion | 'auto' | 'practice';
export interface AccountRegion {
  practiceCountry: string | null;
  practiceSubdivision: string | null;
  profileCountry: string | null;
  profileProvince: string | null;
  preference: RegionPreference;
  signInCountry: string | null;
}

export const REGION_LABELS: Record<ResourceRegion, string> = {
  CA: 'Canada', US: 'United States', GB: 'United Kingdom', international: 'International',
};

export function resourceRegion(country: unknown): ResourceRegion | null {
  if (typeof country !== 'string' || !/^[a-z]{2}$/i.test(country)) return null;
  const code = country.toUpperCase();
  if (code === 'XX' || code === 'ZZ') return null;
  return code === 'US' || code === 'CA' || code === 'GB' ? code : 'international';
}

// IANA zone.tab identifiers identify a country without sending the zone or an IP to a service.
// Fixed offsets and UTC can occur anywhere and carry no country information.
const zones: Record<JurisdictionCode, ReadonlySet<string>> = {
  CA: new Set([
    'America/Atikokan', 'America/Blanc-Sablon', 'America/Cambridge_Bay',
    'America/Creston', 'America/Dawson', 'America/Dawson_Creek',
    'America/Edmonton', 'America/Fort_Nelson', 'America/Glace_Bay',
    'America/Goose_Bay', 'America/Halifax', 'America/Inuvik',
    'America/Iqaluit', 'America/Moncton', 'America/Montreal',
    'America/Nipigon', 'America/Pangnirtung', 'America/Rainy_River',
    'America/Rankin_Inlet', 'America/Regina', 'America/Resolute',
    'America/St_Johns', 'America/Swift_Current', 'America/Thunder_Bay',
    'America/Toronto', 'America/Vancouver', 'America/Whitehorse',
    'America/Winnipeg', 'America/Yellowknife', 'Canada/Eastern',
    'Canada/Pacific',
  ]),
  US: new Set([
    'America/Adak', 'America/Anchorage', 'America/Boise',
    'America/Chicago', 'America/Denver', 'America/Detroit',
    'America/Indiana/Indianapolis', 'America/Indiana/Knox', 'America/Indiana/Marengo',
    'America/Indiana/Petersburg', 'America/Indiana/Tell_City', 'America/Indiana/Vevay',
    'America/Indiana/Vincennes', 'America/Indiana/Winamac', 'America/Indianapolis',
    'America/Juneau', 'America/Kentucky/Louisville', 'America/Kentucky/Monticello',
    'America/Knox_IN', 'America/Los_Angeles', 'America/Louisville',
    'America/Menominee', 'America/Metlakatla', 'America/New_York',
    'America/Nome', 'America/North_Dakota/Beulah', 'America/North_Dakota/Center',
    'America/North_Dakota/New_Salem', 'America/Phoenix', 'America/Sitka',
    'America/Yakutat', 'Pacific/Honolulu', 'US/Central',
    'US/Eastern', 'US/Mountain', 'US/Pacific',
  ]),
  GB: new Set([
    'Europe/London', 'GB', 'GB-Eire',
  ]),
};

export function deviceRegion(timeZone: string | undefined, language: string | undefined): ResourceRegion | null {
  if (timeZone) {
    let zone = timeZone;
    try { zone = new Intl.DateTimeFormat('en', { timeZone }).resolvedOptions().timeZone; }
    catch { zone = ''; }
    for (const code of ['CA', 'US', 'GB'] as const) {
      if (zones[code].has(timeZone) || zones[code].has(zone)) return code;
    }
    if (/^(America|Europe|Asia|Africa|Australia|Pacific|Indian|Atlantic|Arctic|Antarctica)\//.test(zone)) return 'international';
  }
  try { return language ? resourceRegion(new Intl.Locale(language).region) : null; }
  catch { return null; }
}

export function browserRegion(useLanguage = true) {
  try { return deviceRegion(Intl.DateTimeFormat().resolvedOptions().timeZone, useLanguage ? navigator.language : undefined); }
  catch { return null; }
}

export const REGION_SOURCE_LABELS = {
  selection: 'Your selection', practice: 'Practice location', edge: 'Sign-in location', device: 'Device region estimate',
  locale: 'Device locale', profile: 'Profile country', general: 'General resources',
} as const;
export type RegionSource = keyof typeof REGION_SOURCE_LABELS;

export function featuredRegion(state: AccountRegion, device: ResourceRegion | null, language: ResourceRegion | null = null): { region: ResourceRegion; source: RegionSource } {
  const practice = resourceRegion(state.practiceCountry);
  const edge = resourceRegion(state.signInCountry);
  const profile = resourceRegion(state.profileCountry);
  if (state.preference !== 'auto' && state.preference !== 'practice') return { region: state.preference, source: 'selection' };
  if (state.preference === 'practice' && practice) return { region: practice, source: 'practice' };
  if (state.preference === 'practice' && profile) return { region: profile, source: 'profile' };
  if (edge) return { region: edge, source: 'edge' };
  if (device) return { region: device, source: 'device' };
  if (practice) return { region: practice, source: 'practice' };
  if (profile) return { region: profile, source: 'profile' };
  if (language) return { region: language, source: 'locale' };
  return { region: 'international' as const, source: 'general' };
}

export function clinicalProvince(state: AccountRegion, userProvince: unknown) {
  if (resourceRegion(state.practiceCountry ?? state.profileCountry) !== 'CA') return null;
  const personal = resourceRegion(state.profileCountry) === 'CA'
    ? (typeof userProvince === 'string' && userProvince.trim()) || state.profileProvince?.trim()
    : null;
  const name = state.practiceSubdivision?.trim() || personal;
  if (typeof name !== 'string') return null;
  const normalized = name.trim().normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
  return PROVINCES.find(p => p.code.toLowerCase() === normalized || p.name.toLowerCase() === normalized)?.code ?? null;
}

export const REFERENCE_LINKS: Record<ResourceRegion, readonly { name: string; url: string }[]> = {
  CA: [
    { name: 'Health Canada drugs and health products', url: 'https://www.canada.ca/en/health-canada/services/drugs-health-products.html' },
    { name: 'Canadian Immunization Guide', url: 'https://www.canada.ca/en/public-health/services/canadian-immunization-guide.html' },
  ],
  US: [
    { name: 'USPSTF recommendations', url: 'https://www.uspreventiveservicestaskforce.org/uspstf/topic_search_results' },
    { name: 'DailyMed drug labels', url: 'https://dailymed.nlm.nih.gov/dailymed/' },
  ],
  GB: [
    { name: 'NICE guidance', url: 'https://www.nice.org.uk/guidance' },
    { name: 'MHRA drug safety updates', url: 'https://www.gov.uk/drug-safety-update' },
  ],
  international: [
    { name: 'WHO guidance', url: 'https://www.who.int/publications/who-guidelines' },
    { name: 'Cochrane evidence', url: 'https://www.cochrane.org/evidence' },
  ],
};
