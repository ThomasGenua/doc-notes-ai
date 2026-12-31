import {randomUUID} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import type {Page} from '@playwright/test';
import {test,expect,openApp,API_URL,PATIENTS} from './fixtures';
test.beforeAll(()=>{if(!['localhost','127.0.0.1'].includes(new URL(API_URL).hostname))throw Error('Synthetic local API only.');});
async function hub(page:Page){await openApp(page);const button=page.getByRole('button',{name:'Research',exact:true}).first();if(!await button.isVisible()){const more=page.getByRole('button',{name:'More',exact:true});if(await more.isVisible())await more.click();else await page.getByRole('button',{name:'Tools',exact:true}).click();}await button.click();await expect(page.getByRole('heading',{name:'Research',exact:true})).toBeVisible();}
const today=()=>new Intl.DateTimeFormat('en-CA',{timeZone:'America/Toronto',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
test('standalone questions, compared evidence, due review and learning persist privately',async({alicePage:page,bobPage})=>{
  test.setTimeout(90000);await page.addInitScript(()=>localStorage.setItem('gptdoc-lang','en'));
  const marker=randomUUID(),questionName=`Question ${marker}`,appraisal=`Appraisal ${marker}`,learning=`Learning ${marker}`,requests:Array<{path:string;body:unknown}>=[];
  const sources=[{pmid:'12345',title:'Synthetic study A',journal:'Test journal',date:'2025',authors:[],publicationTypes:[],abstract:'The synthetic sample contained twenty adults. No treatment conclusion was established.',notices:[],url:'https://pubmed.ncbi.nlm.nih.gov/12345/',hash:'a'.repeat(64)},{pmid:'23456',title:'Synthetic study B',journal:'Test journal',date:'2025',authors:[],publicationTypes:[],abstract:'The synthetic outcome was not reported.',notices:[],url:'https://pubmed.ncbi.nlm.nih.gov/23456/',hash:'b'.repeat(64)}];
  // Public retrieval/recheck is deterministic; all notebook/library persistence and authorization are real.
  await page.route('**/clinical/connected/research/*',async route=>{const path=new URL(route.request().url()).pathname;requests.push({path,body:route.request().postDataJSON()});
    if(path.endsWith('/search'))return route.fulfill({json:{sources,total:'2',queryTranslation:'(Adults) AND (Exercise)',retrievedAt:new Date().toISOString()}});
    if(path.endsWith('/capabilities'))return route.fulfill({json:{synthesisEnabled:false,gatewayHost:'disabled'}});
    if(path.endsWith('/recheck'))return route.fulfill({json:{checkedAt:new Date().toISOString(),items:sources.map(s=>({pmid:s.pmid,title:s.title,url:s.url,date:s.date,notices:['Synthetic correction notice'],previousHash:s.hash,currentHash:'c'.repeat(64),changed:true}))}});
    if(path.endsWith('/review-history')) return route.continue();
    if(path.endsWith('/check-appraisals')){
      const body = route.request().postDataJSON();
      expect(Object.keys(body).sort()).toEqual(['appraisals','confirmed']);
      expect(body.appraisals).toHaveLength(1);
      expect(body.confirmed).toBe(true);
      const target=body.appraisals[0];
      expect(Object.keys(target).sort()).toEqual(['libraryHash','libraryId']);
      return route.fulfill({json:{today:today(),checkedAt:new Date().toISOString(),appraisals:[{
        ...target,consistent:true,clear:false,canRenew:false,
        items:sources.map((s,i)=>({
          pmid:s.pmid,title:s.title,date:s.date,hasAbstract:true,
          previousHash:s.hash,currentHash:i===0?'c'.repeat(64):s.hash,changed:i===0,
          notices:i===0?['EIN: Correction PMID: 7654']:[],
          excerpts:i===0?[{quote:'The synthetic sample contained twenty adults.',status:'missing'}]:[]
        }))
      }]}});
    }
    throw Error('Unexpected paid/model research request');
  });
  await hub(page);await page.getByLabel('Population or condition').fill('Adults');await page.getByLabel('Intervention or exposure').fill('Exercise');await page.getByText('Saved research questions',{exact:true}).click();
  await page.getByLabel('Question name',{exact:true}).fill(questionName);await page.getByRole('checkbox',{name:'This exact question contains no patient-identifying information.'}).check();await page.getByRole('button',{name:'Save private question',exact:true}).click();await expect(page.getByText('Question saved privately.',{exact:true})).toBeVisible();expect(requests).toHaveLength(0);
  const newlySaved=page.locator('article').filter({has:page.getByRole('heading',{name:questionName,exact:true})});
  await expect(newlySaved.getByRole('button',{name:'Follow this question'})).toBeDisabled();
  await newlySaved.getByRole('checkbox',{name:/Allow repeated PubMed checks/}).check();
  await newlySaved.getByRole('button',{name:'Follow this question'}).click();
  await expect(newlySaved.getByRole('button',{name:'Unfollow question'})).toBeVisible();
  await page.reload();await hub(page);await page.getByText('Saved research questions',{exact:true}).click();await page.getByRole('button',{name:'Load saved questions'}).click();
  await newlySaved.getByRole('button',{name:'Unfollow question'}).click();
  await expect(newlySaved.getByRole('button',{name:'Follow this question'})).toBeDisabled();
  const question=page.locator('article').filter({has:page.getByRole('heading',{name:questionName,exact:true})});await question.getByRole('button',{name:'Load question without searching'}).click();await expect(page.getByLabel('Population or condition')).toHaveValue('Adults');expect(requests).toHaveLength(0);
  await page.getByRole('checkbox',{name:/I reviewed this exact query/}).check();await page.getByRole('button',{name:'Retrieve PubMed sources'}).click();await expect(page.getByRole('link',{name:'Synthetic study A',exact:true})).toBeVisible();
  await page.getByRole('checkbox',{name:'Include this source',exact:true}).nth(0).check();await page.getByRole('checkbox',{name:'Include this source',exact:true}).nth(1).check();
  const followup=page.getByRole('region',{name:'Ask about these sources'}),beforeFollowup=requests.length;
  await followup.getByLabel('Follow-up question').fill('Who was in the sample?');
  await followup.getByRole('button',{name:'Find passages in selected abstracts'}).click();
  await expect(followup.locator('blockquote')).toHaveText('The synthetic sample contained twenty adults.');
  expect(requests.length).toBe(beforeFollowup);
  await page.getByText('Compare selected studies',{exact:true}).click();await page.locator('summary').filter({hasText:/^Synthetic study A$/}).click();
  await page.getByLabel('Population — 12345',{exact:true}).fill('Twenty adults in the reported sample.');await page.getByLabel('Supporting excerpt — Population — 12345',{exact:true}).fill('The synthetic sample contained twenty adults.');await page.getByRole('checkbox',{name:'I reviewed this exact comparison and its supporting excerpts.'}).check();
  await page.getByLabel('Canadian and local applicability, conflicts and missing evidence').fill('Full text and local applicability need review.');await page.getByLabel('Clinician assessment',{exact:true}).fill('No clinical recommendation from these synthetic sources.');
  await page.getByText('Save private evidence snapshot',{exact:true}).click();for(const [label,value] of [['Appraisal name',appraisal],['Content owner','Synthetic clinician'],['Province','Ontario'],['Appraisal date',today()],['Review by',today()]])await page.getByLabel(label,{exact:true}).fill(value);
  await page.getByRole('checkbox',{name:/I reviewed this exact snapshot, have permission/}).check();await page.getByRole('button',{name:'Save unapproved private snapshot'}).click();await expect(page.getByText('Saved privately under External evidence. Search the evidence library to reopen it; clinical use is not approved.',{exact:true})).toBeVisible();
  await page.getByRole('button',{name:'Evidence review inbox',exact:true}).click();const inbox=page.getByRole('region',{name:'Evidence review inbox',exact:true});
  async function loadReviewPage(buttonName:string){
    const response=page.waitForResponse(r=>new URL(r.url()).pathname.endsWith('/workbench-library/review-queue')&&r.request().method()==='POST');
    await inbox.getByRole('button',{name:buttonName,exact:true}).click();
    expect((await response).ok()).toBe(true);
    // The response alone precedes React's commit; wait for busy to clear too.
    await expect(inbox.getByRole('button',{name:'Load review inbox',exact:true})).toBeEnabled();
    await expect(inbox.getByText(/^Clinic date:/)).toBeVisible();
  }
  await loadReviewPage('Load review inbox');
  const card=inbox.locator('details').filter({has:page.locator('summary').filter({hasText:appraisal})}).first();
  for(let i=0;i<10&&!await card.count();i++){
    if(!await inbox.getByRole('button',{name:'Next page',exact:true}).count())break;
    await loadReviewPage('Next page');
  }
  await expect(card,'The saved appraisal must be in the due-review queue').toBeVisible();
  await card.locator('summary').first().click();await expect(card.getByRole('table')).toContainText('Twenty adults');
  await card.getByRole('table').screenshot({path:'test-results/research-comparison-desktop.png'});
  await page.setViewportSize({width:390,height:844});expect(await inbox.evaluate(e=>e.scrollWidth<=e.clientWidth+1)).toBe(true);await card.getByRole('table').screenshot({path:'test-results/research-comparison-mobile.png'});await page.setViewportSize({width:1280,height:720});
  await card.getByRole('button',{name:'Recheck saved PubMed sources'}).click();await expect(card.getByText('Source changed — review the original publication.').first()).toBeVisible();await expect(card.getByText('Not available for clinical preparation',{exact:true})).toBeVisible();
  await card.getByRole('button',{name:'Private review history'}).click();
  await expect(card.getByRole('listitem').filter({hasText:'Version 1 · Review by'})).toHaveCount(1);
  const selection=inbox.getByRole('region',{name:'Check saved appraisals'});
  await selection.getByRole('checkbox',{name:new RegExp(appraisal)}).check();
  await expect(selection).toContainText('12345, 23456');
  await selection.getByRole('button',{name:/Check selected sources/}).click();
  const findings=inbox.getByRole('region',{name:'Appraisal checks'});
  await findings.locator('summary').filter({hasText:appraisal}).click();
  await expect(findings.getByText('Excerpt missing',{exact:true})).toBeVisible();
  await expect(findings.getByRole('link',{name:/Open linked publication/})).toHaveAttribute('href','https://pubmed.ncbi.nlm.nih.gov/7654/');
  await expect(findings.getByRole('button',{name:'Review for renewal'})).toHaveCount(0);
  await page.setViewportSize({width:390,height:844});
  expect(await inbox.evaluate(e=>e.scrollWidth<=e.clientWidth+1)).toBe(true);
  await page.setViewportSize({width:1280,height:720});
  await selection.getByRole('button',{name:'Clear selection'}).click();
  await expect(findings).toHaveCount(0);
  await card.getByRole('button',{name:'Record learning from this appraisal'}).click();const journal=page.getByRole('region',{name:'Personal learning journal',exact:true});
  for(const [label,value] of [['Entry name',learning],['Learning question','What is missing from the abstracts?'],['Reflection','Need full text before interpreting the findings.'],['Self-reported minutes','12'],['Learning date',today()]])await journal.getByLabel(label,{exact:true}).fill(value);
  await journal.getByRole('checkbox',{name:'I confirmed this reflection and actual time contain no patient information. No credits are claimed.'}).check();await journal.getByRole('button',{name:'Save private learning entry'}).click();await expect(journal.getByText('Learning entry saved. No accredited credits awarded.',{exact:true})).toBeVisible();
  await page.reload();await hub(page);await page.getByRole('button',{name:'Personal learning journal',exact:true}).click();const reopened=page.getByRole('region',{name:'Personal learning journal',exact:true});await reopened.getByRole('button',{name:'Load learning entries'}).click();await expect(reopened.locator('summary').filter({hasText:learning})).toBeVisible();
  const download=page.waitForEvent('download');await reopened.getByRole('button',{name:'Export displayed learning entries'}).click();const file=await (await download).path();const text=await readFile(file!,'utf8');expect(text).toContain(learning);expect(text).toContain('not accredited credits');expect(text).not.toContain(sources[0].abstract);
  const bob=await (await bobPage.context().request.post(`${API_URL}/auth/refresh`)).json();for(const kind of ['research-question','research-learning']){const response=await bobPage.context().request.post(`${API_URL}/clinical/connected/research-notebook/list`,{headers:{Authorization:`Bearer ${bob.accessToken}`},data:{kind}});expect(response.ok()).toBeTruthy();expect(JSON.stringify(await response.json())).not.toContain(marker);}
  expect(requests.find(r=>r.path.endsWith('/search'))!.body).toEqual({query:'(Adults) AND (Exercise)',confirmed:true});expect(Object.keys(requests.find(r=>r.path.endsWith('/recheck'))!.body as object).sort()).toEqual(['confirmed','libraryHash','libraryId']);
  await page.setViewportSize({width:390,height:844});await expect(reopened.getByRole('button',{name:'Choose an appraisal from the review inbox'})).toBeVisible();expect(await reopened.evaluate(e=>e.scrollWidth<=e.clientWidth+1)).toBe(true);await reopened.screenshot({path:'test-results/research-learning-mobile.png'});
});
test('resume review removes one navigation click without signing, sending or filing',async({alicePage:page})=>{
  await page.addInitScript(()=>localStorage.setItem('gptdoc-lang','en'));
  const http=page.context().request,session=await(await http.post(`${API_URL}/auth/refresh`)).json(),headers={Authorization:`Bearer ${session.accessToken}`};
  const patient=(await(await http.get(`${API_URL}/data/patients?select=id&last_name=eq.${PATIENTS.alice[0].last}`,{headers})).json())[0].id,title=`Synthetic navigation ${randomUUID()}`;
  const created=await http.post(`${API_URL}/data/patient_notes`,{headers,data:{physician_id:session.user.id,patient_id:patient,patient_name:'Synthetic fixture',chief_complaint:title,notes:'Synthetic signed text stays unchanged.',status:'approved'}});expect(created.ok(),await created.text()).toBeTruthy();
  async function note(){await openApp(page);await page.getByRole('button',{name:'Clinical Notes',exact:true}).first().click();await page.getByText(title,{exact:true}).click();return page.getByRole('region',{name:'Finish this visit',exact:true});}
  let guide=await note();const baselineStart=Date.now();await guide.getByRole('button',{name:'Finish this visit',exact:true}).click();await guide.getByRole('button',{name:'Open next review step'}).click();await expect(guide.getByRole('button',{name:'Open EMR handoff'})).toBeVisible();const baselineMs=Date.now()-baselineStart;
  await page.reload();guide=await note();const requests:string[]=[];page.on('request',r=>{if(r.method()==='POST'&&r.url().includes('/clinical/'))requests.push(new URL(r.url()).pathname);});
  const shortcutStart=Date.now();await guide.getByRole('button',{name:'Resume next unfinished review'}).click();await expect(guide.getByRole('button',{name:'Open EMR handoff'})).toBeVisible();const shortcutMs=Date.now()-shortcutStart;
  // The note's existing background letter-status reader may complete after the click.
  // Opening a note also lists its working visit-document drafts. That is a read
  // (POST only because it is a workflow action), so it is allowed here; nothing
  // on this path signs, sends or files anything.
  const readOnlyPaths=['/clinical/connected/encounter-work/board','/clinical/letters/draft-for-note','/clinical/connected/visit-documents/list'];
  expect(requests,JSON.stringify(requests)).toContain('/clinical/connected/encounter-work/board');expect(requests.filter(path=>!readOnlyPaths.includes(path))).toEqual([]);await expect(guide.getByText('No filing confirmation — clinic EMR',{exact:true})).toBeVisible();
  await test.info().attach('synthetic-navigation-measurements',{body:JSON.stringify({scope:'Synthetic UI navigation only; not clinician time saved or clinical validation',baselineClicks:2,shortcutClicks:1,baselineMs,shortcutMs,requests},null,2),contentType:'application/json'});
  const stored=await(await http.get(`${API_URL}/data/patient_notes?select=notes&chief_complaint=eq.${encodeURIComponent(title)}`,{headers})).json();expect(stored[0].notes).toBe('Synthetic signed text stays unchanged.');
});

/**
 * The de-identify helper runs in the browser and the CPD export is a local
 * download, so neither needs a model call. This pins the two properties that
 * matter for PHIPA: a seeded identifier never survives the scrub, and the CSV
 * that leaves the machine contains the scrubbed wording rather than the raw
 * vignette.
 */
test('the local identifier scrubber strips a seeded health card and the Canadian CPD CSV carries only the scrubbed text',async({alicePage:page})=>{
  test.setTimeout(60_000);
  await page.addInitScript(()=>localStorage.setItem('gptdoc-lang','en'));
  const healthCard='1234-567-890',phone='555-010-0100',marker=randomUUID();
  await hub(page);
  await page.getByText('De-identify a lab panel or clinical vignette before searching (browser-only)',{exact:true}).click();
  await page.getByLabel('Case text to de-identify').fill(`Synthetic vignette. Ontario health card ${healthCard}. Callback ${phone}. Reviewed 2026-01-15.`);
  await page.getByRole('button',{name:'Scan & strip identifiers locally'}).click();
  await expect(page.getByText('Identifiers flagged and removed: 3',{exact:true})).toBeVisible();
  const cleaned=page.getByTestId('deidentified-case-text');
  await expect(cleaned).toContainText('[HEALTH_CARD_REMOVED]');
  await expect(cleaned).toContainText('[PHONE_REMOVED]');
  await expect(cleaned).toContainText('[DATE_REMOVED]');
  await expect(cleaned).not.toContainText(healthCard);
  await expect(cleaned).not.toContainText(phone);
  const redacted=(await cleaned.innerText()).trim();

  // The journal list is stubbed so the entry, and therefore the exported row,
  // is exactly the text the scrubber just produced. Nothing is written to the
  // database and nothing leaves the browser.
  const entry={id:randomUUID(),name:`Synthetic CPD ${marker}`,version:1,source_available:true,content:{
    question:'What does the synthetic evidence show?',reflection:redacted,minutes:12,learnedOn:'2026-01-15',
    libraryId:randomUUID(),libraryHash:'a'.repeat(64),sourceName:'Synthetic source',sourceVersion:1,
    sourceUrl:'https://example.test/synthetic',archived:false,accredited:false,cpdFramework:'cfpc_mainpro_self_learning'}};
  await page.route('**/clinical/connected/research-notebook/list',async route=>{
    const body=route.request().postDataJSON() as {kind?:string}|null;
    if(body?.kind!=='research-learning')return route.continue();
    await route.fulfill({json:{items:[entry],nextCursor:null}});
  });
  await page.getByRole('button',{name:'Personal learning journal',exact:true}).click();
  const journal=page.getByRole('region',{name:'Personal learning journal'});
  await journal.getByRole('button',{name:'Load learning entries'}).click();
  await expect(journal.locator('summary').filter({hasText:entry.name})).toBeVisible();
  const download=page.waitForEvent('download');
  await journal.getByRole('button',{name:'Export Canadian CPD log (.csv)'}).click();
  const downloaded=await download;expect(downloaded.suggestedFilename()).toBe('canadian-cpd-learning-log.csv');
  const csv=await readFile((await downloaded.path())!,'utf8');
  const [header,...rows]=csv.split('\r\n');
  expect(header).toBe('"Entry Name","Learning Date","Self-Reported Minutes","Hours","Canadian CPD Framework (Self-Documented)","Clinical Question","Reflection","Learning Outcome","Practice Impact","Reference Title","Reference URL","Evidence Snapshot Hash","Accredited Status"');
  const body=rows.join('\n');
  expect(body).toContain('[HEALTH_CARD_REMOVED]');
  expect(body).toContain('[PHONE_REMOVED]');
  expect(body).toContain('Self-documented only (not accredited by GPTDoc)');
  expect(body).not.toContain(healthCard);
  expect(body).not.toContain(phone);
  await page.unroute('**/clinical/connected/research-notebook/list');
});

test('reading lists and citation rechecks persist privately across sessions',async({alicePage:page,bobPage})=>{
  test.setTimeout(90000);
  await page.addInitScript(()=>localStorage.setItem('gptdoc-lang','en'));
  const listName = 'Journal club '+randomUUID();
  const question = 'Which participants were enrolled '+randomUUID()+'?';
  const paper = {pmid:'557799',title:'Synthetic enrollment study',journal:'Journal',date:'2025',authors:[],
    publicationTypes:[],abstract:'The study enrolled 100 adults.',notices:[],url:'https://pubmed.ncbi.nlm.nih.gov/557799/',
    hash:'a'.repeat(64),pmcid:null,openAccessExcerpt:null,evidenceTier:'randomized_trial'};
  const requests:unknown[]=[];
  // The public records are synthetic. List and thread persistence go through the real API.
  await page.route('**/clinical/connected/research-deep/deep-search',route=>route.fulfill({
    json:{queryUsed:'enrollment[Title]',sources:[paper]}
  }));
  await page.route('**/clinical/connected/research-deep/reload-sources',route=>{
    requests.push(route.request().postDataJSON());
    return route.fulfill({json:{sources:[paper],retrievedAt:new Date().toISOString()}});
  });
  await hub(page);
  const work=page.getByRole('region',{name:'Cited clinical literature search and deep brief'});
  await work.getByLabel('Clinical literature question').fill(question);
  await work.getByLabel(/I confirmed this general clinical question/).check();
  await work.getByRole('button',{name:'Search PubMed & PMC Open Access'}).click();
  await expect(work.getByRole('link',{name:paper.title})).toBeVisible();
  await work.locator('summary').filter({hasText:'Private reading lists'}).click();
  // A returning clinician may already have a starred copy of this study.
  // Create a fresh list instead of renaming their most recently edited list.
  const title=work.getByLabel('Title',{exact:true});
  await expect(title).toBeVisible();
  await work.getByRole('combobox',{name:'Private reading lists'}).selectOption({label:'New reading list'});
  await expect(title).toHaveValue('');
  await title.fill(listName);
  await work.getByLabel(/This list contains public references only/).check();
  await work.getByRole('button',{name:/Save list with selected sources/}).click();
  const star=work.getByRole('button',{name:'Starred 557799'});
  await expect(star).toHaveAttribute('aria-pressed','false');
  await star.click();
  await expect(star).toHaveAttribute('aria-pressed','true');
  await work.getByLabel('Multi-turn literature follow-up').fill('Which adults enrolled?');
  await work.getByRole('button',{name:'Find verbatim passages'}).click();
  await expect(work.locator('blockquote')).toContainText(paper.abstract);
  await work.getByRole('button',{name:'Save thread privately'}).click();
  await expect(work.getByText('Research thread saved privately.')).toBeVisible();
  await page.reload();
  await hub(page);
  await work.locator('summary').filter({hasText:'Private reading lists'}).click();
  await expect(work.getByLabel('Title',{exact:true})).toHaveValue(listName);
  await expect(star).toHaveAttribute('aria-pressed','true');
  await work.locator('summary').filter({hasText:'Saved literature threads'}).click();
  await work.getByRole('button',{name:question,exact:true}).click();
  await expect(work.getByText(/Saved copy\./)).toBeVisible();
  expect(requests).toEqual([]);
  await work.getByRole('button',{name:'Retrieve and check saved references'}).click();
  await expect(work.getByText('Quote matched')).toBeVisible();
  await work.locator('summary').filter({hasText:'View passage in context'}).click();
  await expect(work.locator('mark')).toHaveText(paper.abstract);
  expect(requests).toEqual([{ids:[paper.pmid],confirmed:true,includePmcOpenAccess:true}]);
  const downloadPromise=page.waitForEvent('download');
  await work.getByRole('button',{name:'Export selected citations (RIS)'}).click();
  const download=await downloadPromise;
  const data=await readFile(await download.path(),'utf8');
  expect(data).toContain(paper.url);
  expect(data).not.toContain(listName);
  expect(data).not.toContain(question);
  const bob=await (await bobPage.context().request.post(`${API_URL}/auth/refresh`)).json();
  for (const action of ['collection-list','thread-list']) {
    const response=await bobPage.context().request.post(`${API_URL}/clinical/connected/research-deep/${action}`,{
      headers:{Authorization:`Bearer ${bob.accessToken}`},data:action==='thread-list'?{archived:false}:{}
    });
    expect(response.ok()).toBeTruthy();
    const body=await response.text();
    expect(body).not.toContain(listName);
    expect(body).not.toContain(question);
  }
});
