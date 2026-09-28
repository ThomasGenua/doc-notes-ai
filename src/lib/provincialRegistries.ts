/**
 * Where to find a licensed physician when this platform's own directory has
 * nobody listed nearby — which, at launch, is most searches. Every Canadian
 * physician regulatory college publishes a public "find a doctor" registry
 * covering every licensed physician in that province or territory, which
 * this platform's opt-in directory cannot match for years, if ever.
 *
 * This is deliberately static, hand-authored data rather than an API
 * integration: it changes rarely, and each college's own site is the source
 * of truth for anything more than a name and a link. As with the rest of
 * this codebase's public claims, this should be reviewed periodically rather
 * than trusted indefinitely — URLs and non-emergency line names do change.
 */

export interface ProvincialRegistry {
  code: string;
  nameEn: string;
  nameFr: string;
  collegeNameEn: string;
  collegeNameFr: string;
  collegeUrl: string;
  /** A provincial non-emergency health line, where one exists. */
  healthLine?: { label: string; url?: string };
}

export const PROVINCIAL_REGISTRIES: ProvincialRegistry[] = [
  {
    code: 'AB',
    nameEn: 'Alberta',
    nameFr: 'Alberta',
    collegeNameEn: 'College of Physicians & Surgeons of Alberta',
    collegeNameFr: 'Collège des médecins et chirurgiens de l’Alberta',
    collegeUrl: 'https://search.cpsa.ca/physiciansearch',
    healthLine: { label: 'Health Link 811' },
  },
  {
    code: 'BC',
    nameEn: 'British Columbia',
    nameFr: 'Colombie-Britannique',
    collegeNameEn: 'College of Physicians and Surgeons of British Columbia',
    collegeNameFr: 'Collège des médecins et chirurgiens de la Colombie-Britannique',
    collegeUrl: 'https://www.cpsbc.ca/directory',
    healthLine: { label: 'HealthLink BC 811' },
  },
  {
    code: 'MB',
    nameEn: 'Manitoba',
    nameFr: 'Manitoba',
    collegeNameEn: 'College of Physicians and Surgeons of Manitoba',
    collegeNameFr: 'Collège des médecins et chirurgiens du Manitoba',
    collegeUrl: 'https://member.cpsm.mb.ca/member/profilesearch',
    healthLine: { label: 'Health Links – Info Santé' },
  },
  {
    code: 'NB',
    nameEn: 'New Brunswick',
    nameFr: 'Nouveau-Brunswick',
    collegeNameEn: 'College of Physicians and Surgeons of New Brunswick',
    collegeNameFr: 'Collège des médecins et chirurgiens du Nouveau-Brunswick',
    collegeUrl: 'https://cpsnb.org/public/find-physician',
    healthLine: { label: 'Tele-Care 811' },
  },
  {
    code: 'NL',
    nameEn: 'Newfoundland and Labrador',
    nameFr: 'Terre-Neuve-et-Labrador',
    collegeNameEn: 'College of Physicians and Surgeons of Newfoundland and Labrador',
    collegeNameFr: 'Collège des médecins et chirurgiens de Terre-Neuve-et-Labrador',
    collegeUrl: 'https://cpsnl.alinityapp.com/Client/PublicDirectory/',
    healthLine: { label: 'HealthLine 811' },
  },
  {
    code: 'NS',
    nameEn: 'Nova Scotia',
    nameFr: 'Nouvelle-Écosse',
    collegeNameEn: 'College of Physicians and Surgeons of Nova Scotia',
    collegeNameFr: 'Collège des médecins et chirurgiens de la Nouvelle-Écosse',
    collegeUrl: 'https://cpsns.ns.ca/registrant-search/',
    healthLine: { label: '811' },
  },
  {
    code: 'NT',
    nameEn: 'Northwest Territories',
    nameFr: 'Territoires du Nord-Ouest',
    collegeNameEn: 'Government of NWT — Health & Social Services',
    collegeNameFr: 'Gouvernement des T.N.-O. — Santé et Services sociaux',
    collegeUrl: 'https://www.hss.gov.nt.ca/en/services/medical-licence',
  },
  {
    code: 'NU',
    nameEn: 'Nunavut',
    nameFr: 'Nunavut',
    collegeNameEn: 'Nunavut Registrar of Health Professions',
    collegeNameFr: 'Registraire des professions de la santé du Nunavut',
    collegeUrl: 'https://nuphysicians.ca/contact-us',
  },
  {
    code: 'ON',
    nameEn: 'Ontario',
    nameFr: 'Ontario',
    collegeNameEn: 'College of Physicians and Surgeons of Ontario',
    collegeNameFr: "Ordre des médecins et chirurgiens de l'Ontario",
    collegeUrl: 'https://register.cpso.on.ca/',
    healthLine: { label: 'Health811' },
  },
  {
    code: 'PE',
    nameEn: 'Prince Edward Island',
    nameFr: 'Île-du-Prince-Édouard',
    collegeNameEn: 'College of Physicians and Surgeons of Prince Edward Island',
    collegeNameFr: "Collège des médecins et chirurgiens de l'Île-du-Prince-Édouard",
    collegeUrl: 'https://cpspei.ca/',
    healthLine: { label: '811' },
  },
  {
    code: 'QC',
    nameEn: 'Quebec',
    nameFr: 'Québec',
    collegeNameEn: 'Collège des médecins du Québec',
    collegeNameFr: 'Collège des médecins du Québec',
    collegeUrl: 'https://www.cmq.org/fr/proteger-le-public/acceder-repertoire-medecins',
    healthLine: { label: 'Info-Santé 811' },
  },
  {
    code: 'SK',
    nameEn: 'Saskatchewan',
    nameFr: 'Saskatchewan',
    collegeNameEn: 'College of Physicians and Surgeons of Saskatchewan',
    collegeNameFr: 'Collège des médecins et chirurgiens de la Saskatchewan',
    collegeUrl: 'https://www.cps.sk.ca/imis/PhysicianSearch',
    healthLine: { label: 'HealthLine 811' },
  },
  {
    code: 'YT',
    nameEn: 'Yukon',
    nameFr: 'Yukon',
    collegeNameEn: 'Yukon Medical Council',
    collegeNameFr: 'Conseil médical du Yukon',
    collegeUrl: 'https://www.yukonmedicalcouncil.ca/index.php/public/check-if-a-physician-is-licensed',
    healthLine: { label: '811' },
  },
];

export function registryFor(code: string | null): ProvincialRegistry | null {
  if (!code) return null;
  return PROVINCIAL_REGISTRIES.find((r) => r.code === code.toUpperCase()) ?? null;
}
