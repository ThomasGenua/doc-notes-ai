// @vitest-environment jsdom
import {afterEach,expect,it,vi} from 'vitest';
import {cleanup,render,screen} from '@testing-library/react';
import {MemoryRouter} from 'react-router-dom';
import {HelmetProvider} from 'react-helmet-async';
const state=vi.hoisted(()=>({language:'en'}));
vi.mock('@/hooks/useLanguage',()=>({useLanguage:()=>state}));
vi.mock('@/components/LanguageToggle',()=>({LanguageToggle:()=>null}));
import Privacy from './Privacy';
afterEach(cleanup);
for(const language of ['en','fr'])it(`publishes customer-facing privacy and Canadian licensing in ${language}`,()=>{
  state.language=language;render(<HelmetProvider><MemoryRouter><Privacy/></MemoryRouter></HelmetProvider>);
  const text=document.body.textContent!;
  expect(text).not.toMatch(/NPI|AI_GATEWAY|multi-region|multi-régions|not yet configured|repository|dépôt|row-level security/);
  expect(text).toContain('CPSO');expect(text).toContain('Lovable');
  expect(text).toMatch(language==='en'?/outside Canada/:/hors du Canada/);
  expect(screen.getAllByRole('link',{name:'privacy@gptdoc.ai'}).every(a=>a.getAttribute('href')==='mailto:privacy@gptdoc.ai')).toBe(true);
  expect(text).toContain(language==='en'?'production service refuses AI processing':'production refuse le traitement IA');
});

// Refs #10: the policy must not assert PIPEDA/LPRPDE (or HIPAA/GDPR) compliance
// it cannot certify, and must say the rest depends on contracts and operating
// measures the clinic and operator finish themselves.
for(const language of ['en','fr'])it(`does not over-claim privacy compliance in ${language}`,()=>{
  state.language=language;render(<HelmetProvider><MemoryRouter><Privacy/></MemoryRouter></HelmetProvider>);
  const text=document.body.textContent!;
  // No affirmative compliance claim in either language.
  expect(text).not.toMatch(/designed to comply|in compliance with PIPEDA|fully compliant|certified as/i);
  expect(text).not.toMatch(/conçu pour se conformer|se conforme à la LPRPDE|entièrement conforme|certifié comme/i);
  // The honest stance is stated: we disclaim completed compliance, and say
  // compliance depends on agreements and operational measures.
  if(language==='en'){
    expect(text).toMatch(/does not claim( certified or completed)? compliance/i);
    expect(text).toMatch(/compliance depends on/i);
  }else{
    expect(text).toMatch(/ne revendique pas( une conformité certifiée ou achevée)?/i);
    expect(text).toMatch(/la conformité dépend/i);
  }
});
