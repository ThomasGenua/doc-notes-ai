import type { GroundedClaim, NoteOmission } from './grounding';
import type { ReviewMark } from './reviewFindings';
export interface GroundingCheckpoint {
  sourceKey: string;
  checkedNote: string;
  claims: GroundedClaim[];
  omissions: NoteOmission[];
  inconclusive: boolean;
  marks: Array<[string, ReviewMark]>;
}
