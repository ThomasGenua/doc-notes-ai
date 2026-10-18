import {useEffect,useRef,useState} from 'react';
import workerUrl from 'pdfjs-dist/legacy/build/pdf.worker.min.mjs?url';
import {useUiTranslation} from '@/hooks/useUiTranslation';

/** One local PDF decode for the strip. Thumbnails never count as page review. */
export function PdfThumbnailStrip({base64,count,page,onPage}:{base64:string;count:number;page:number;onPage:(page:number)=>void}){
  const ui=useUiTranslation(),canvases=useRef<Array<HTMLCanvasElement|null>>([]),[failed,setFailed]=useState(false);
  useEffect(()=>{let stopped=false,dispose:(()=>void)|undefined;setFailed(false);
    void(async()=>{try{
      const pdfjs=await import('pdfjs-dist/legacy/build/pdf.mjs');if(stopped)return;
      pdfjs.GlobalWorkerOptions.workerSrc=workerUrl;
      const task=pdfjs.getDocument({data:Uint8Array.from(atob(base64),c=>c.charCodeAt(0)),stopAtErrors:true});dispose=()=>{void task.destroy();};
      const doc=await task.promise;
      for(let n=1;n<=Math.min(count,20)&&!stopped;n++){
        const p=await doc.getPage(n),raw=p.getViewport({scale:1}),v=p.getViewport({scale:Math.min(100/raw.width,140/raw.height)}),canvas=canvases.current[n-1];
        if(stopped||!canvas)break;canvas.width=Math.ceil(v.width);canvas.height=Math.ceil(v.height);
        await p.render({canvas,viewport:v}).promise;
      }
    }catch{if(!stopped)setFailed(true);}})();
    return()=>{stopped=true;dispose?.();};
  },[base64,count]);
  return <div>{failed&&<p role="status">{ui('Thumbnails unavailable; use the full page preview.')}</p>}<div className="flex gap-2 overflow-x-auto pb-2" aria-label={ui('Document page thumbnails')}>
    {Array.from({length:Math.min(count,20)},(_,i)=><button type="button" key={i} aria-current={page===i+1?'page':undefined} className={`shrink-0 border rounded p-1 ${page===i+1?'ring-2 ring-primary':''}`} onClick={()=>onPage(i+1)}>
      <canvas ref={el=>{canvases.current[i]=el;}} aria-hidden="true"/><span>{ui('Page {number}',{number:i+1})}</span>
    </button>)}
  </div></div>;
}
