import { z } from 'zod';

/** Pure input bounds: validating a snapshot does not require a database. */
export const letterInput = z.object({
  id: z.string().uuid(), patientId: z.string().uuid(),
  kind: z.enum(['referral_letter', 'work_note']),
  title: z.string().trim().min(1).max(300),
  text: z.string().min(1).max(100000).refine(value => value.trim().length > 0),
  fileName: z.string().min(1).max(200).regex(/^[^/\\\r\n]+\.txt$/),
  recipient: z.string().max(300),
}).strict();
