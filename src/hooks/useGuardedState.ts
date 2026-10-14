import { useCallback, useState, type Dispatch, type SetStateAction } from 'react';
import { unsavedWork } from '@/lib/unsavedWork';
/** For navigation state, not editor data. Multiple setters from one event wait together. */
export function useGuardedState<T>(initial:T):[T,Dispatch<SetStateAction<T>>] {
  const [value,setValue]=useState(initial);
  const set=useCallback<Dispatch<SetStateAction<T>>>(next=>{void unsavedWork.request(()=>setValue(next));},[]);
  return [value,set];
}
