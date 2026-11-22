// @vitest-environment jsdom
import {afterEach,expect,it,vi} from 'vitest';
import {cleanup,fireEvent,render,screen,waitFor} from '@testing-library/react';
import {ProtocolSourceReviews} from './ProtocolSourceReviews';
const {post}=vi.hoisted(()=>({post:vi.fn()}));vi.mock('@/lib/api/client',()=>({apiPost:post}));
afterEach(()=>{cleanup();post.mockReset();});
const old={title:'Original paper',hash:'old',date:'2024',journal:'Journal',types:[],notices:[],authorsHash:'a',abstractHash:'b'};
it('shows the exact changed sources and sends only the displayed task revision when the owner reviews',async()=>{
  const t={id:'t',protocol_id:'p',name:'Protocol A',version:2,updated_at:'2026-11-20',revision:3,reviewed_at:null,changes:{'123':{cited:old,from:old,to:{...old,hash:'new',notices:['EIN: Correction'],abstractHash:'c'}}}};
  post.mockResolvedValueOnce({data:{items:[t]}}).mockResolvedValueOnce({data:{ok:true}}).mockResolvedValueOnce({data:{items:[]}});
  render(<ProtocolSourceReviews/>);fireEvent.click(screen.getByRole('button',{name:'Clinic protocol source reviews'}));
  await screen.findByText('Protocol A · v2');expect(screen.getByText(/EIN: Correction/)).toBeTruthy();expect(screen.getByText(/indexed abstract changed/)).toBeTruthy();
  fireEvent.click(screen.getByText('I reviewed these changes'));await screen.findByText('No protocol reviews in this view.');
  expect(post.mock.calls[1]).toEqual(['/clinical/connected/protocol-reviews/review',{id:'t',revision:3,confirmed:true}]);
});
it('previews then explicitly binds a PMID and both fingerprints to the selected protocol',async()=>{
  post.mockImplementation(async(url:string)=>({data:url.endsWith('/protocols')?{items:[{id:'p',hash:'versionHash',name:'Protocol',version:3,current:true}]}:url.endsWith('/queue')?{items:[]}:url.endsWith('/links')?[]:url.endsWith('/preview')?{pmid:'123',snapshot:old}:{ok:true}}));
  render(<ProtocolSourceReviews/>);fireEvent.click(screen.getByText('Clinic protocol source reviews'));fireEvent.click(screen.getByText('Manage my protocol sources'));
  fireEvent.change(await screen.findByLabelText('Clinic protocol version'),{target:{value:'p'}});
  fireEvent.change(screen.getByLabelText('PubMed ID cited by this protocol version'),{target:{value:'123'}});fireEvent.click(screen.getByText('Preview PubMed source'));
  fireEvent.click(await screen.findByText('Link this exact source and monitor changes'));
  await waitFor(()=>expect(post).toHaveBeenCalledWith('/clinical/connected/protocol-reviews/link',{protocolId:'p',protocolHash:'versionHash',pmid:'123',sourceHash:'old',confirmed:true}));
});
