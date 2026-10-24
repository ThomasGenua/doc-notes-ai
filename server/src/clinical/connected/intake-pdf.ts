import {PDFDocument,PDFArray,PDFDict,PDFName,PDFStream} from 'pdf-lib';
import {renderOriginalPage} from '../../documents/preview.js';
import {WorkflowError} from './shared.js';

/** Static incoming PDFs only. Never alter a form, signature or active PDF. */
export async function inspectIntakePdf(bytes:Buffer){
  if(bytes.length>10*1024*1024||bytes.subarray(0,5).toString()!=='%PDF-')throw new WorkflowError(415,'Use a static PDF up to 10 MB.');
  let doc:PDFDocument;
  try{doc=await PDFDocument.load(bytes,{updateMetadata:false});}catch{throw new WorkflowError(422,'The PDF is encrypted, damaged or unsupported.');}
  if(doc.getPageCount()<1||doc.getPageCount()>20)throw new WorkflowError(413,'The sorting workspace accepts 1 to 20 pages per PDF.');
  const forbidden=new Set(['AcroForm','Widget','Sig','ByteRange','JS','JavaScript','AA','OpenAction','Launch','EmbeddedFile','EmbeddedFiles','Filespec','XFA','RichMedia','GoToR','GoToE','URI','SubmitForm','ImportData','Sound','Movie','Rendition']);
  const seen=new Set<unknown>();
  function scan(value:unknown,depth=0){
    if(seen.has(value))return;if(depth>100||seen.size>50000)throw new WorkflowError(422,'PDF structure exceeds the supported limits.');seen.add(value);
    if(value instanceof PDFDict)for(const [key,child]of value.entries()){if(forbidden.has(key.decodeText())||(child instanceof PDFName&&forbidden.has(child.decodeText())))throw new WorkflowError(422,'Forms, signatures, attachments and active PDFs cannot be split here. Keep the original in its existing workflow.');scan(child,depth+1);}
    if(value instanceof PDFArray)for(const child of value.asArray())scan(child,depth+1);
    if(value instanceof PDFStream)scan(value.dict,depth+1);
  }
  for(const [,object]of doc.context.enumerateIndirectObjects())scan(object);
  return {pageCount:doc.getPageCount()};
}
export function selectedPages(pages:number[],count:number){
  if(!pages.length||pages.length>20||new Set(pages).size!==pages.length||pages.some(p=>!Number.isInteger(p)||p<1||p>count))throw new WorkflowError(400,'Select unique pages from this original.');
  return [...pages].sort((a,b)=>a-b);
}
/** Render visible selected pages only: no shared resources, hidden text, metadata
 * or another patient's unselected page can leak into the derived chart copy. */
export async function splitIntakePdf(bytes:Buffer,pages:number[]){
  const info=await inspectIntakePdf(bytes),selected=selectedPages(pages,info.pageCount),out=await PDFDocument.create();
  out.setCreationDate(new Date('2026-10-17T00:00:00Z'));out.setModificationDate(new Date('2026-10-17T00:00:00Z'));
  const deadline=AbortSignal.timeout(120000);let size=0;
  for(const pageNumber of selected){
    const rendered=await renderOriginalPage(bytes,pageNumber,undefined,deadline,3300);size+=rendered.bytes.length;
    if(size>9*1024*1024)throw new WorkflowError(413,'Selected pages exceed the copy limit. Select fewer pages.');
    const image=await out.embedPng(rendered.bytes);const scale=612/image.width;
    const page=out.addPage([612,image.height*scale]);page.drawImage(image,{x:0,y:0,width:612,height:image.height*scale});
  }
  return Buffer.from(await out.save());
}
export function suggestedCategory(text:string){
  if(/\b(discharge|hospital course)\b/i.test(text))return 'discharge';
  if(/\b(radiology|ultrasound|x-ray|mri|ct scan)\b/i.test(text))return 'imaging';
  if(/\b(laboratory|reference range|specimen)\b/i.test(text))return 'lab';
  if(/\b(referral|consultation|consultant)\b/i.test(text))return 'referral';
  return 'general';
}
