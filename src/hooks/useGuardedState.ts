import { useCallback, useState, type Dispatch, type SetStateAction } from 'react';
import { unsavedWork } from '@/lib/unsavedWork';
/** For navigation state, not editor data. Multiple setters from one event wait together. */
export function useGuardedState<T>(initial:T):[T,Dispatch<SetStateAction<T>>,Dispatch<SetStateAction<T>>] {
  const [value,setValue]=useState(initial);
  const set=useCallback<Dispatch<SetStateAction<T>>>(next=>{void unsavedWork.request(()=>setValue(next));},[]);
  // The third setter is only for acknowledging an already-committed save,
  // never for user navigation or replacing unconfirmed editor contents.
  return [value,set,setValue];
}
