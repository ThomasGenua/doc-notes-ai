import {apiPost} from '@/lib/api/client';

/** The next note waiting for review after `after`, or null when the queue is confirmed empty. */
export async function nextReviewNote(after?:string):Promise<string|null>{
  const result=await apiPost<{items:Array<{id:string}>}>('/clinical/connected/encounter-work/review-queue',after?{cursor:after}:{});
  if(result.error||!Array.isArray(result.data?.items))throw new Error('The review queue could not be loaded. It is not confirmed empty.');
  return result.data.items[0]?.id??null;
}
