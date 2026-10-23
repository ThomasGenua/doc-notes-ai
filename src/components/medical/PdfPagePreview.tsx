import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useUiTranslation } from '@/hooks/useUiTranslation';
// The legacy build: pdf.js 6 calls Map.prototype.getOrInsertComputed, which
// browsers only recently shipped (not Chromium 141). The legacy build carries
// the polyfills, in the worker too, so a slightly older browser still renders.
import workerUrl from 'pdfjs-dist/legacy/build/pdf.worker.min.mjs?url';

/** Local canvas only: no scripts, forms, remote links, attachments or browser PDF plugin. */
export function PdfPagePreview({ base64,page=1,children,onSize,onReady,onPageCount }: { base64:string; page?:number; children?:ReactNode; onSize?:(size:{width:number;height:number;rotation:number;mappingSupported:boolean})=>void;onReady?:(ready:boolean)=>void;onPageCount?:(count:number)=>void }) {
  const ui=useUiTranslation(), canvas=useRef<HTMLCanvasElement>(null), [size,setSize]=useState({width:612,height:792}), [error,setError]=useState(''), [loading,setLoading]=useState(true);
  const sizeCallback=useRef(onSize); sizeCallback.current=onSize;
  const readyCallback=useRef(onReady);readyCallback.current=onReady;
  const pageCountCallback=useRef(onPageCount);pageCountCallback.current=onPageCount;
  useEffect(()=> {
    let disposed=false;
    let cleanup: (()=>void)|undefined;
    setError(''); setLoading(true);readyCallback.current?.(false);
    void (async()=> {
      try {
        const pdfjs=await import('pdfjs-dist/legacy/build/pdf.mjs');
        if (disposed) return;
        pdfjs.GlobalWorkerOptions.workerSrc=workerUrl;
        const task=pdfjs.getDocument({data:Uint8Array.from(atob(base64),c=>c.charCodeAt(0)),stopAtErrors:true});
        cleanup=()=> { void task.destroy(); };
        const doc=await task.promise;
        if (disposed) return;
        pageCountCallback.current?.(doc.numPages);
        const pdfPage=await doc.getPage(page), viewport=pdfPage.getViewport({scale:1});
        if (disposed || !canvas.current) return;
        if (viewport.width>3000 || viewport.height>3000) throw new Error('Page exceeds preview limits');
        setSize({width:viewport.width,height:viewport.height});
        sizeCallback.current?.({width:viewport.width,height:viewport.height,rotation:pdfPage.rotate,mappingSupported:pdfPage.rotate===0&&pdfPage.userUnit===1&&pdfPage.view[0]===0&&pdfPage.view[1]===0});
        canvas.current.width=Math.ceil(viewport.width); canvas.current.height=Math.ceil(viewport.height);
        await pdfPage.render({canvas:canvas.current,viewport}).promise;
        if (!disposed) {setLoading(false);readyCallback.current?.(true);}
      } catch { if (!disposed) { setLoading(false); setError('The PDF preview could not be rendered.'); } }
    })();
    return ()=> { disposed=true; cleanup?.(); readyCallback.current?.(false); };
  },[base64,page]);
  return <div>
    {loading && <p role="status">{ui('Loading PDF preview…')}</p>}{error && <p role="alert">{ui(error)}</p>}
    <div className="relative mx-auto bg-white text-black" style={{maxWidth:size.width,aspectRatio:`${size.width}/${size.height}`}}>
      <canvas ref={canvas} className="block w-full" aria-label={ui('PDF page preview')} />
      {!loading && !error && children}
    </div>
  </div>;
}
