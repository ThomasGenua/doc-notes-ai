// @vitest-environment jsdom
import {useState} from 'react';
import {afterEach,expect,it,vi} from 'vitest';
import {cleanup,fireEvent,render,screen,waitFor} from '@testing-library/react';
import {ConsultationReferenceTools} from './ConsultationReferenceTools';
import {ConsultationCalculators} from './ConsultationCalculators';
import {OntarioDrugCoverage} from './OntarioDrugCoverage';
import {guidelinePairs} from '@/lib/guidelineComparisons';
import {LanguageContext} from '@/lib/uiLanguageContext';
import {translatorFor} from '@/lib/uiMessages';
import type {Language} from '@/lib/uiLanguage';
import {CanadianGuidelineComparison} from './CanadianGuidelineComparison';
const post=vi.hoisted(()=>vi.fn());
vi.mock('@/lib/api/client',()=>({apiPost:post}));
vi.mock('@/hooks/useGuidanceRegister',()=>({useGuidanceRegister:()=>null}));
afterEach(()=>{cleanup();post.mockReset();});
const button=(name:string)=>screen.getByRole('button',{name}) as HTMLButtonElement;
const change=(label:string,value:string)=>fireEvent.change(screen.getByLabelText(label),{target:{value}});
it('switches languages without changing the selected units, readings or original guidance',()=>{
  const tools=(language:Language)=>{
    const ui=translatorFor(language);
    return <LanguageContext.Provider value={{language,ui,t:ui,setLanguage:()=>{}}}>
      <ConsultationCalculators note="" onInsert={null}/><CanadianGuidelineComparison/>
    </LanguageContext.Provider>;
  };
  const view=render(tools('en'));
  fireEvent.click(screen.getByText('Consultation calculators'));change('Measurement units','imperial');change('Height (in)','68');
  fireEvent.click(screen.getByText('Compare Canadian guidelines'));
  const {scope,issuer,jurisdiction}=guidelinePairs[0].sources[0];
  change(`My reading of ${issuer} · ${jurisdiction}`,'My own reading');
  view.rerender(tools('fr'));
  expect(screen.getByText('Calculateurs de consultation')).toBeTruthy();
  expect((screen.getByLabelText('Unités de mesure') as HTMLSelectElement).value).toBe('imperial');
  expect((screen.getByLabelText('Taille (po)') as HTMLInputElement).value).toBe('68');
  expect((screen.getByLabelText(`Ma lecture du document de ${issuer} · ${jurisdiction}`) as HTMLTextAreaElement).value).toBe('My own reading');
  expect(screen.getByText(scope).getAttribute('translate')).toBe('no');
});
it('opens four tools in the visit without querying PubMed, passing chart text or releasing unreviewed guidance',async()=>{
  render(<ConsultationReferenceTools region="CA" province="ON" note="synthetic private chart text" onInsert={null}/>);
  fireEvent.click(screen.getByText('Consultation tools: coverage, evidence and calculators'));
  await screen.findByText('Ontario drug coverage (ODB)');
  expect(screen.getByText('Consultation calculators')).toBeTruthy();expect(screen.getByText('Look up evidence and assess its strength')).toBeTruthy();
  fireEvent.click(screen.getByText('Compare Canadian guidelines'));
  const fracture=guidelinePairs[guidelinePairs.length-1];change('Clinical question',fracture.id);
  expect(screen.getByRole('link',{name:'Fragility fracture screening'})).toBeTruthy();
  expect(screen.queryByText(fracture.conclusion)).toBeNull();
  expect(screen.queryByText('synthetic private chart text')).toBeNull();expect(post).not.toHaveBeenCalled();
});
it('requires review before insertion, prevents duplicates and clears results when measurements or units change',()=>{
  const inserted=vi.fn();
  function Draft(){const [note,setNote]=useState('');return <ConsultationCalculators note={note} onInsert={s=>{setNote(s);inserted(s);}}/>;}
  render(<Draft/>);fireEvent.click(screen.getByText('Consultation calculators'));
  change('Height (cm)','180');change('Weight (kg)','80');change('Date of measurements','2025-06-01');fireEvent.click(button('Calculate'));
  expect(button('Insert result into editable draft').disabled).toBe(true);
  fireEvent.click(screen.getByLabelText('I reviewed the inputs, units and result.'));fireEvent.click(button('Insert result into editable draft'));
  expect(inserted).toHaveBeenCalledTimes(1);expect(button('Already in draft').disabled).toBe(true);
  change('Measurement units','imperial');expect(screen.queryByText('24.7 kg/m²')).toBeNull();expect((screen.getByLabelText('Height (in)') as HTMLInputElement).value).toBe('');
});
it('keeps personal guideline comparisons separate by question and invalidates an assessment when one side changes',()=>{
  render(<CanadianGuidelineComparison/>);fireEvent.click(screen.getByText('Compare Canadian guidelines'));
  const left='My reading of Ontario Health (Cancer Care Ontario) · Ontario',right='My reading of BC Cancer · British Columbia',rating='My assessment after reading both originals';
  change(left,'Synthetic reading A');expect((screen.getByLabelText(rating) as HTMLSelectElement).disabled).toBe(true);
  change(right,'Synthetic reading B');change(rating,'Unclear from these sources');
  change('Clinical question',guidelinePairs[1].id);expect((screen.getByLabelText(left) as HTMLTextAreaElement).value).toBe('');
  change('Clinical question',guidelinePairs[0].id);expect((screen.getByLabelText(rating) as HTMLSelectElement).value).toBe('Unclear from these sources');
  change(left,'Revised reading');expect((screen.getByLabelText(rating) as HTMLSelectElement).value).toBe('');
});
it('discards a previous consultation’s tool inputs when the visit identity changes',async()=>{
  const view=render(<ConsultationReferenceTools region="CA" province="ON" key="visit-a" note="" onInsert={null}/>);
  const show=async()=>{fireEvent.click(screen.getByText('Consultation tools: coverage, evidence and calculators'));fireEvent.click(await screen.findByText('Consultation calculators'));};
  await show();change('Height (cm)','180');view.rerender(<ConsultationReferenceTools region="CA" province="ON" key="visit-b" note="" onInsert={null}/>);
  await show();expect((screen.getByLabelText('Height (cm)') as HTMLInputElement).value).toBe('');
});
it('allows a read-only calculation but never offers a writable chart action',()=>{
  render(<ConsultationCalculators note="" onInsert={null}/>);fireEvent.click(screen.getByText('Consultation calculators'));
  change('Height (cm)','180');change('Weight (kg)','80');change('Date of measurements','2025-06-01');fireEvent.click(button('Calculate'));
  fireEvent.click(screen.getByLabelText('I reviewed the inputs, units and result.'));expect(button('Insert result into editable draft').disabled).toBe(true);
});
it('ignores a late DIN result and displays the Ministry criteria only for the exact selected product',async()=>{
  let finish!:(value:unknown)=>void;post.mockImplementationOnce(()=>new Promise(r=>{finish=r;}));
  render(<OntarioDrugCoverage/>);fireEvent.click(screen.getByText('Ontario drug coverage (ODB)'));
  change('Product identifier (DIN, PIN or NPN)','00123456');fireEvent.click(button('Check Ontario listing'));change('Product identifier (DIN, PIN or NPN)','00123457');
  finish({data:{din:'00123456',effective:'2026-01-01',status:'limited-use',criteriaGroup:'000000001'},error:null});
  post.mockResolvedValue({data:{din:'00123457',effective:'2026-01-01',status:'limited-use',criteriaGroup:'000000002'},error:null});
  fireEvent.click(button('Check Ontario listing'));const link=await screen.findByRole('link',{name:/Full Limited Use/});
  expect(link.getAttribute('href')).toContain('pcg9Id=000000002');await waitFor(()=>expect(post.mock.calls.map(c=>c[1])).toEqual([{din:'00123456'},{din:'00123457'}]));
});
