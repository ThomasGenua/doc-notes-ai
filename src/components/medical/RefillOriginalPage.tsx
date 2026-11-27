import {useEffect,useRef,useState} from 'react';
import {Button} from '@/components/ui/button';
import {documentPagePreview} from '@/lib/documentTextReview';
import {useUiTranslation} from '@/hooks/useUiTranslation';

export type RefillOriginal={reviewId:string;version:number;count:number};
/** Fetch one rendered page from the version-checked clinic preview, only on request. */
export function RefillOriginalPage({patientId,documentId,original}:{patientId:string;documentId:string;original:RefillOriginal}){
  const ui=useUiTranslation(),[page,setPage]=useState(1),[open,setOpen]=useState(false),[url,setUrl]=useState(''),[failed,setFailed]=useState(false);
  const current=useRef(0);
  useEffect(()=>{
    if(!open)return;
    const token=++current.current,controller=new AbortController();let objectUrl='';
    setFailed(false);setUrl('');
    void documentPagePreview({patientId,documentId,reviewId:original.reviewId,version:original.version,page},controller.signal).then(r=>{
      if(token!==current.current)return;
      if(r.data){objectUrl=URL.createObjectURL(r.data);setUrl(objectUrl);}else setFailed(true);
    }).catch(()=>{if(token===current.current)setFailed(true);});
    return ()=>{current.current++;controller.abort();if(objectUrl)URL.revokeObjectURL(objectUrl);};
  },[patientId,documentId,original.reviewId,original.version,page,open]);
  return <div className="space-y-2">
    {!open?<Button type="button" variant="outline" onClick={()=>setOpen(true)}>{ui('Open original page preview')}</Button>:<>
      {original.count>1&&<label>{ui('Page')}<select value={page} onChange={e=>{setUrl('');setPage(Number(e.target.value));}}>{Array.from({length:Math.min(original.count,20)},(_,i)=><option key={i} value={i+1}>{i+1}</option>)}</select></label>}
      {failed?<p role="alert">{ui('The original document could not be opened.')}</p>:url?<img className="max-h-96 object-contain" alt={ui('Original scan')} src={url}/>:<p role="status">{ui('Loading…')}</p>}
      <Button type="button" variant="ghost" onClick={()=>{setOpen(false);setUrl('');setFailed(false);}}>{ui('Close')}</Button>
    </>}
  </div>;
}
