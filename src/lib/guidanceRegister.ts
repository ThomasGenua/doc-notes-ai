import { API_URL } from './api/origin';
import type { GuidanceRelease } from './canadianGuidanceCatalog';

export const REGISTER_LEASE_MS = 60_000;
export interface Register { releases: GuidanceRelease[]; revision: bigint; deadline: number }
export function parseRegister(input: unknown, now: number): Register | null {
  if (!input || typeof input !== 'object') return null;
  const row=input as Record<string,unknown>;
  if (row.schema!==1 || typeof row.revision!=='string' || !/^(0|[1-9]\d{0,18})$/.test(row.revision) ||
      typeof row.issuedAt!=='string' || !Array.isArray(row.releases) || row.releases.length>256) return null;
  const issued=Date.parse(row.issuedAt);
  if (!Number.isFinite(issued) || issued>now+5_000 || now>=issued+REGISTER_LEASE_MS) return null;
  const seen=new Set<string>();
  const releases: GuidanceRelease[]=[];
  for (const r of row.releases) {
    if (!r || typeof r.topicId!=='string' || !/^[a-z0-9-]{1,80}$/.test(r.topicId) || seen.has(r.topicId) ||
      typeof r.sha256!=='string' || !/^[a-f0-9]{64}$/.test(r.sha256) ||
      typeof r.reviewRecord!=='string' || !/^release-[1-9]\d{0,18}$/.test(r.reviewRecord) ||
      BigInt(r.reviewRecord.slice(8))>BigInt(row.revision) ||
      typeof r.reviewedOn!=='string' || typeof r.expiresOn!=='string' ||
      !/^\d{4}-\d\d-\d\d$/.test(r.reviewedOn) || !/^\d{4}-\d\d-\d\d$/.test(r.expiresOn)) return null;
    seen.add(r.topicId); releases.push(r);
  }
  return {releases, revision:BigInt(row.revision), deadline:Math.min(now,issued)+REGISTER_LEASE_MS};
}
/** No chart, question, selected topic, token, cookie or referrer leaves the tab. */
export async function readRegister(signal: AbortSignal) {
  const r=await fetch(API_URL.replace(/\/$/,'')+'/public/guidance-register',{
    method:'GET', credentials:'omit', referrerPolicy:'no-referrer', cache:'no-store', redirect:'error', signal,
  });
  if (!r.ok) return null;
  return parseRegister(await r.json(),Date.now());
}
