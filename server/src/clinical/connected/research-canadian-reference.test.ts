import {it} from 'node:test';
import assert from 'node:assert/strict';
import {canadianEntryLinksCheckedOn,canadianPublisher,canadianReferenceEntries,canadianReferenceRevision,canadianReferenceText,validCanadianReference,type CanadianReference} from './research-canadian-reference.js';
import {libraryContent} from './workbench-model.js';
const source:CanadianReference={kind:'canada-ca-manual',url:'https://www.canada.ca/en/public-health/services/synthetic-test.html',
  title:'Synthetic citation, not a real guideline',sourceRevision:'Not stated',sourceDate:'',accessedOn:'2026-10-29',
  locator:'Synthetic section',applicability:'Current local guidance still needs review.',assessment:'Cannot draw a clinical conclusion from this test.'};
it('keeps curated entry links fixed, supported and independently identified from manual citations',()=>{
  assert.equal(canadianReferenceEntries.length,3);
  assert.equal(new Set(canadianReferenceEntries.map(entry=>entry.url)).size,3);
  for(const entry of canadianReferenceEntries){assert.ok(canadianPublisher(entry.url));assert.ok(entry.title);}
  assert.equal(canadianEntryLinksCheckedOn,'2026-11-04');
});
it('allows only direct Canadian health services HTML references, never search, tracking or lookalike URLs',()=>{
  assert.equal(canadianPublisher(source.url),'Public Health Agency of Canada');
  assert.equal(canadianPublisher('https://www.canada.ca/fr/sante-canada/services/synthetic.html'),'Health Canada');
  assert.equal(canadianPublisher('https://www.canada.ca/fr/sante-publique/services/synthetic.html'),'Public Health Agency of Canada');
  assert.equal(canadianPublisher('https://www.canada.ca/en/health-canada/services/synthetic.html'),'Health Canada');
  for(const url of [
    'https://www.canada.ca.evil.test/en/public-health/services/synthetic.html',
    'https://www.canada.ca@evil.test/en/public-health/services/synthetic.html',
    'http://www.canada.ca/en/public-health/services/synthetic.html',
    source.url+'?q=patient',source.url+'#identifier',
    source.url.replace('www.canada.ca','user:pass@www.canada.ca'),
    source.url.replace('www.canada.ca','www.canada.ca:443'),
    source.url.replace('public-health','employment-social-development'),
    source.url.replace('synthetic-test.html','%2e%2e/secret.html'),
    source.url.replace('.html','.pdf'),
    source.url+'\n',
  ])assert.equal(canadianPublisher(url),null,url);
});
it('requires bounded citation and review metadata and rejects future/impossible dates without inferring currency',()=>{
  assert.equal(validCanadianReference(source,'2026-10-29'),true);
  for(const patch of [
    {title:''},{title:'a'.repeat(301)},{title:' leading space'},{assessment:''},{locator:'x'.repeat(501)},
    {sourceRevision:'\u0000instructions'},{accessedOn:'2026-10-30'},{accessedOn:'2026-02-30'},
    {accessedOn:'2026-2-2'},{sourceDate:'2026-10-30'},{sourceDate:'2025-02-29'},
  ])assert.equal(validCanadianReference({...source,...patch},'2026-10-29'),false,JSON.stringify(patch));
  assert.equal(validCanadianReference({...source,sourceDate:'2024-02-29'},'2026-10-29'),true);
});
it('binds persisted provenance to the exact citation, original URL and human-readable snapshot',()=>{
  const content={body:canadianReferenceText(source),sourceUrl:source.url,revision:canadianReferenceRevision,
    province:'Ontario',owner:'Synthetic reviewer',publishedOn:'2026-10-29',reviewBy:'2026-11-29',
    permissionConfirmed:true,noPatientData:true,approvalReference:'',steps:[],requiredSources:[],canadianReference:source};
  assert.equal(libraryContent.safeParse(content).success,true);
  assert.match(content.body,/not retrieved or independently verified/);
  assert.match(content.body,/No source text was imported/);
  assert.match(content.body,/Source publication\/update date \(clinician-entered\): Not stated/);
  for(const bad of [
    {...content,body:'Altered snapshot'},{...content,sourceUrl:'https://example.test'},
    {...content,revision:'PubMed abstract appraisal'},
    {...content,canadianReference:{...source,title:'Altered title'}},
    {...content,canadianReference:{...source,patientId:'not allowed'}},
    {...content,permissionConfirmed:false},{...content,noPatientData:false},
  ])assert.equal(libraryContent.safeParse(bad).success,false);
});
