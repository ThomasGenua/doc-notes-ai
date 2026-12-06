const ehr = '(?:Epic|Cerner|athenahealth|eClinicalWorks)';
const connection = '(?:integrat(?:es?|ed|ions?)|connect(?:s|ed|ions?)|sync(?:s|ed)?)';
const forbidden = [
  /\bHIPAA(?:[\s-]+(?:or|and)\s+GDPR)?[\s-]*(?:compli(?:ant|ance)|certif(?:ied|ication)|ready|readiness)\b/i,
  /\b(?:compliant|certified)\s+(?:with|under)\s+HIPAA\b/i,
  /\bSOC[\s-]*(?:2|II)\b/i,
  /\bsecure\s+for\s+(?:PHI|protected health information)\b/i,
  /\bauto(?:matic(?:ally)?)?[\s-]*(?:submit|submission)\w*\b/i,
  /\bautomatic(?:ally)?\s+claim\s+submission\b/i,
  /\bsubmits?\s+(?:(?:electronic|insurance|medical)\s+)*claims\b/i,
  /\b(?:offers?|provides?|includes?|has|signed|executed)\s+(?:an?\s+)?(?:signed\s+)?(?:BAA|business associate agreement)\b/i,
  /\b(?:BAA|business associate agreement)\s+(?:is\s+)?(?:available|in place|signed|included|exists)\b/i,
  /\b(?:assigns?\s+(?:(?:CPT|ICD-10-CM|billing|diagnostic)\s+)?codes|guaranteed coding accuracy)\b/i,
  /\b(?:payer connectivity|clearinghouse integration|connects? (?:directly )?to (?:payers|clearinghouses))\b/i,
  new RegExp('\\b'+connection+'\\s+(?:(?:directly|with|to|into|for|the|your|EHR|and)\\s+){0,5}'+ehr+'\\b','i'),
  new RegExp('\\b'+ehr+'[\\s-]+(?:EHR[\\s-]+)?'+connection+'\\b','i'),
];

export function checkUsClaims(text, location) {
  const normalized = text.replace(/<[^>]+>/g,' ').replace(/&(?:nbsp|#160);/gi,' ').replace(/\s+/g,' ')
    .replace(/\bGPTDoc does not submit claims\b/gi,'');
  if (forbidden.some(pattern => pattern.test(normalized))) throw new Error('Unsupported US product claim in ' + location);
}
