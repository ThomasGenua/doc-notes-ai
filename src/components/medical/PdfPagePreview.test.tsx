// @vitest-environment jsdom
import {afterEach,beforeEach,describe,expect,it,vi} from 'vitest';
import {act,cleanup,render,screen,waitFor} from '@testing-library/react';
const engine=vi.hoisted(()=>({getDocument:vi.fn()}));
vi.mock('pdfjs-dist/legacy/build/pdf.mjs',()=>({GlobalWorkerOptions:{},getDocument:engine.getDocument}));
import {PdfPagePreview} from './PdfPagePreview';
beforeEach(()=>engine.getDocument.mockReset());afterEach(cleanup);
function fixture(rendered:Promise<void>,view=[0,0,612,792]){
  const destroy=vi.fn().mockResolvedValue(undefined);
  engine.getDocument.mockReturnValue({destroy,promise:Promise.resolve({getPage:async()=>({rotate:0,userUnit:1,view,getViewport:()=>({width:612,height:792}),render:()=>({promise:rendered})})})});
  return destroy;
}
describe('PDF preview readiness',()=>{
  it('reports readiness only after rendering completes and destroys its worker on exit',async()=>{
    let done!:()=>void;const rendered=new Promise<void>(resolve=>{done=resolve;}),destroy=fixture(rendered),ready=vi.fn(),size=vi.fn();
    const view=render(<PdfPagePreview base64="AA==" onReady={ready} onSize={size}><button>Mapped field</button></PdfPagePreview>);
    await waitFor(()=>expect(engine.getDocument).toHaveBeenCalled());expect(ready).not.toHaveBeenCalledWith(true);expect(screen.queryByRole('button')).toBeNull();
    await act(async()=>done());await screen.findByRole('button',{name:'Mapped field'});expect(ready).toHaveBeenLastCalledWith(true);expect(size).toHaveBeenCalledWith(expect.objectContaining({mappingSupported:true}));
    view.unmount();expect(destroy).toHaveBeenCalledOnce();expect(ready).toHaveBeenLastCalledWith(false);
  });
  it('keeps readiness false and hides mapping controls after a failed render',async()=>{
    let fail!:(error:Error)=>void;fixture(new Promise((_,reject)=>{fail=reject;}));const ready=vi.fn();
    render(<PdfPagePreview base64="AA==" onReady={ready}><button>Mapped field</button></PdfPagePreview>);
    await waitFor(()=>expect(engine.getDocument).toHaveBeenCalled());await act(async()=>fail(new Error('Synthetic rendering failure')));
    await screen.findByRole('alert');expect(ready).not.toHaveBeenCalledWith(true);expect(screen.queryByRole('button')).toBeNull();
  });
  it('disallows visual positioning on nonstandard crop origins',async()=>{
    fixture(Promise.resolve(),[10,10,612,792]);const size=vi.fn();render(<PdfPagePreview base64="AA==" onSize={size}/>);
    await waitFor(()=>expect(size).toHaveBeenCalledWith(expect.objectContaining({mappingSupported:false})));
  });
});
