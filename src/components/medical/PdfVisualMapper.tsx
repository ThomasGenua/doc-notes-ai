import { useRef, useState } from 'react';
import { PdfPagePreview } from './PdfPagePreview';
import { movePdfField, type PdfField, type PdfPlacement } from '@/lib/pdfForms';
import { useUiTranslation } from '@/hooks/useUiTranslation';

export function PdfVisualMapper({original,fields,onChange}: {original:string;fields:PdfField[];onChange:(index:number,patch:Partial<PdfField>)=>void}) {
  const ui=useUiTranslation(), [page,setPage]=useState(1), [size,setSize]=useState({width:612,height:792,rotation:0,mappingSupported:false});
  const drag=useRef<{index:number;x:number;y:number;placement:PdfPlacement;scale:number}|null>(null);
  return <div className="space-y-2 rounded border p-2">
    <label>{ui('Preview page')}<input className="ml-2 w-20 border p-1" type="number" min={1} max={20} value={page} onChange={e=>setPage(Math.max(1,Math.min(20,Number(e.target.value)||1)))} /></label>
    <p>{ui('Drag a field to move it. Use arrow keys for precise movement; resize with the width and height controls.')}</p>
    {!size.mappingSupported && <p role="alert">{ui('Positioned fields require an unrotated page with a standard coordinate origin and scale.')}</p>}
    <PdfPagePreview base64={original} page={page} onSize={setSize}>
      {fields.map((f,index)=>f.placement?.page===page && <button key={f.name} type="button"
        aria-label={ui('Move field {label}',{label:f.label})} disabled={!size.mappingSupported}
        className="absolute overflow-hidden border-2 border-blue-700 bg-blue-100/60 text-left text-xs focus:outline focus:outline-2 focus:outline-blue-900"
        style={{left:`${100*f.placement.x/size.width}%`,top:`${100*(size.height-f.placement.y-f.placement.height)/size.height}%`,width:`${100*f.placement.width/size.width}%`,height:`${100*f.placement.height/size.height}%`,touchAction:'none'}}
        onPointerDown={e=> {e.currentTarget.setPointerCapture(e.pointerId); drag.current={index,x:e.clientX,y:e.clientY,placement:f.placement!,scale:size.width/e.currentTarget.parentElement!.getBoundingClientRect().width};}}
        onPointerMove={e=> {const d=drag.current;if(d && d.index===index)onChange(index,{placement:movePdfField(d.placement,(e.clientX-d.x)*d.scale,(e.clientY-d.y)*d.scale,size)});}}
        onPointerUp={()=>{drag.current=null;}} onPointerCancel={()=>{drag.current=null;}}
        onKeyDown={e=> {const directions:Record<string,[number,number]>={ArrowLeft:[-1,0],ArrowRight:[1,0],ArrowUp:[0,-1],ArrowDown:[0,1]}; const delta=directions[e.key];if(delta){e.preventDefault();const step=e.shiftKey?10:1;onChange(index,{placement:movePdfField(f.placement!,delta[0]*step,delta[1]*step,size)});}}}>{f.label}</button>)}
    </PdfPagePreview>
  </div>;
}
