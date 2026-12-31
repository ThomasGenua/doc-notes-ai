// @vitest-environment jsdom
import {cleanup,render,screen} from '@testing-library/react';
import {afterEach,expect,it,vi} from 'vitest';
import {PrescriptionsListView} from './PrescriptionsListView';

const {rows}=vi.hoisted(()=>({rows:{current:[] as Array<Record<string,unknown>>}}));
vi.mock('@/integrations/supabase/client',()=>({supabase:{from:()=>{const chain={select:()=>chain,eq:()=>chain,order:()=>Promise.resolve({data:rows.current,error:null})};return chain;}}}));
vi.mock('@/hooks/useAuth',()=>({useAuth:()=>({user:{id:'doc',email:'doc@test.local'}})}));
vi.mock('@/hooks/useSenderProfile',()=>({useSenderProfile:()=>({profile:{fullName:'Dr. Test'},error:null})}));
vi.mock('@/hooks/use-toast',()=>({useToast:()=>({toast:vi.fn()})}));
vi.mock('@/utils/pdfGenerator',()=>({generatePrescriptionPdf:vi.fn()}));
afterEach(()=>{cleanup();rows.current=[];});
const row=(overrides:Record<string,unknown>={})=>({id:'rx1',patient_id:'p1',patient_name:'Test chart',medication_name:'Fixture drug',dosage:'1 unit',frequency:'daily',duration:null,quantity:null,refills:3,refills_remaining:0,instructions:null,warnings:[],expiration_date:null,last_refill_date:null,status:'active',created_at:'2026-12-01T15:00:00.000Z',...overrides});
it('offers Record refill while written refills remain',async()=>{
  rows.current=[row()];
  render(<PrescriptionsListView onNewPrescription={()=>{}}/>);
  await screen.findByText('Fixture drug 1 unit');
  expect(screen.getByText('Record refill')).toBeTruthy();
  expect(screen.getByText('Record chart change')).toBeTruthy();
});
it('does not offer Record refill once the remaining count is zero',async()=>{
  rows.current=[row({refills_remaining:0,last_refill_date:'2026-12-20T15:00:00.000Z'})];
  render(<PrescriptionsListView onNewPrescription={()=>{}}/>);
  await screen.findByText('Fixture drug 1 unit');
  expect(screen.queryByText('Record refill')).toBeNull();
  expect(screen.getByText('Record chart change')).toBeTruthy();
});
