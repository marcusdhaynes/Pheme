// Fixture-only: no real news content, external calls or credential interaction.
import assert from 'node:assert/strict';
const mode=process.argv[2],PORT=19222,sleep=ms=>new Promise(r=>setTimeout(r,ms));
const TARGET='http://sur.localhost/news/stories.json';
const pub=(name,lang)=>({name:'Synthetic QA only',title:'QA ONLY – '+name,description:'Fictional test record for Pheme reader controls. Not a real-world report.',lang,url:'https://fixture.invalid/'+name.toLowerCase(),publishedAt:'2020-01-02T00:00:00Z'});
const fixture={updatedAt:'2020-01-02T00:00:00Z',events:[
 {id:'qa-alpha',title:'QA ONLY – Alpha',countries:['Canada'],section:'Science',publications:[pub('Alpha','en'),pub('Alpha FR','fr')],unknowns:['Synthetic fixture only; no independently established facts.'],updatedAt:'2020-01-02T00:00:00Z'},
 {id:'qa-beta',title:'QA ONLY – Beta',countries:['Canada'],section:'World',publications:[pub('Beta','en')],updatedAt:'2020-01-01T00:00:00Z'}
]};
const poll=async(fn,ms=30000)=>{let end=Date.now()+ms,last;do{try{const v=await fn();if(v)return v}catch(e){last=e}await sleep(250)}while(Date.now()<end);throw Error('wait expired '+(last?.message||''));};
const target=await poll(async()=>{let a=await(await fetch('http://127.0.0.1:'+PORT+'/json/list')).json();return a.find(x=>x.url==='http://sur.localhost/index.html'&&x.webSocketDebuggerUrl)});
const ws=new WebSocket(target.webSocketDebuggerUrl);await new Promise((ok,no)=>{ws.addEventListener('open',ok,{once:true});ws.addEventListener('error',no,{once:true});});
let id=0,pending=new Map(),served=0,fetchError=null;
ws.addEventListener('message',e=>{
 let m=JSON.parse(e.data);
 if(m.method==='Fetch.requestPaused'){
  const p=m.params;
  if(p.request.url!==TARGET||p.request.method!=='GET'){call('Fetch.failRequest',{requestId:p.requestId,errorReason:'BlockedByClient'}).catch(e=>fetchError=e);return;}
  served++;
  call('Fetch.fulfillRequest',{requestId:p.requestId,responseCode:200,responseHeaders:[{name:'Content-Type',value:'application/json'},{name:'Cache-Control',value:'no-store'}],body:Buffer.from(JSON.stringify(fixture)).toString('base64')}).catch(e=>fetchError=e);return;
 }
 if(!pending.has(m.id))return;let {ok,no}=pending.get(m.id);pending.delete(m.id);m.error?no(Error(JSON.stringify(m.error))):ok(m.result);
});
async function call(method,params={}){let n=++id;return await Promise.race([new Promise((ok,no)=>{pending.set(n,{ok,no});ws.send(JSON.stringify({id:n,method,params}));}),sleep(15000).then(()=>{throw Error('CDP timeout '+method)})]);}
async function evaluate(expression){let r=await call('Runtime.evaluate',{expression,awaitPromise:true,returnByValue:true});if(r.exceptionDetails)throw Error(JSON.stringify(r.exceptionDetails));return r.result.value;}
const click=sel=>evaluate('(()=>{const e=document.querySelector('+JSON.stringify(sel)+');if(!e)throw Error("No control");e.click();return true;})()');
const set=(sel,value,event='input')=>evaluate('(()=>{const e=document.querySelector('+JSON.stringify(sel)+');e.value='+JSON.stringify(value)+';e.dispatchEvent(new Event('+JSON.stringify(event)+',{bubbles:true}));return true;})()');
const titles=()=>evaluate("Array.from(document.querySelectorAll('.pheme-story-card:not(.pheme-placeholder) h2,.pheme-story-card:not(.pheme-placeholder) h3')).map(x=>x.textContent)");
const waitTitles=async names=>poll(async()=>{let a=await titles();return JSON.stringify(a)===JSON.stringify(names)});
try{
 await poll(()=>evaluate("document.readyState==='complete' && !!window.PHEME_NEWS"));
 assert.equal(await evaluate("location.origin"),'http://sur.localhost');
 assert.equal(await evaluate("window.PHEME_NEWS.getStoryCount()"),0);
 assert.equal(await evaluate("fetch('./news/stories.json').then(r=>r.status)"),503);
 assert.equal(await evaluate("fetch('./sw.js').then(r=>r.status)"),404);
 assert.equal(await evaluate("fetch('./data/countries.json').then(r=>r.status)"),200);
 console.log('PASS actual factory contains no real or synthetic news feed; empty edition and local static asset route verified');
 await call('Page.enable');await call('Fetch.enable',{patterns:[{urlPattern:TARGET,requestStage:'Request'}]});await call('Page.reload');
 await poll(async()=>{if(fetchError)throw fetchError;return served>0&&await evaluate("!!window.PHEME_NEWS && window.PHEME_NEWS.getStoryCount()===2")});
 console.log('PASS existing relative news fetch parsed synthetic fixture through original reader; no external request');
 if(mode==='restart'){
  assert.deepEqual(await evaluate('window.PHEME_NEWS.getSelectedCountries()'),['Canada']);
  assert.equal(await evaluate('document.body.dataset.paper'),'linen');
  assert.equal(await evaluate("document.querySelector('#font-output').textContent"),'115%');
  assert.equal(await evaluate("document.querySelector('#ink-output').textContent"),'80%');
  assert.equal(await evaluate("JSON.parse(localStorage.getItem('pheme.sectionAssignments')).['qa-alpha']".replace('.[','[')),'Technology');
  assert.deepEqual(await evaluate("JSON.parse(localStorage.getItem('pheme.newsBookmarks'))"),['qa-alpha']);
  await waitTitles(['QA ONLY – Alpha','QA ONLY – Beta']);
  console.log('PASS actual country/paper/font/ink/section/bookmark settings retained across normal close/relaunch');
 }else{
  assert.deepEqual(await evaluate('window.PHEME_NEWS.getSelectedCountries()'),[]);
  await click('#settings-toggle');await set('#pheme-country-search','Canada');await click('#pheme-country-list input[value="Canada"]');
  assert.deepEqual(await evaluate('window.PHEME_NEWS.getSelectedCountries()'),['Canada']);
  await click('input[name="paper"][value="linen"]');await set('#font-range','115');await set('#ink-range','80');
  assert.equal(await evaluate('document.body.dataset.paper'),'linen');
  assert.equal(await evaluate("document.querySelector('#font-output').textContent"),'115%');
  assert.equal(await evaluate("document.querySelector('#ink-output').textContent"),'80%');
  await set('#pheme-language-select','fr','change');await waitTitles(['QA ONLY – Alpha FR']);
  await set('#pheme-language-select','en','change');await click('#settings-close');await waitTitles(['QA ONLY – Alpha','QA ONLY – Beta']);
  await click('#search-toggle');await set('#search-input','Alpha');await waitTitles(['QA ONLY – Alpha']);
  await click('.pheme-story-card:not(.pheme-placeholder) .bookmark-button');
  await click('.pheme-story-card:not(.pheme-placeholder) .read-link');
  assert.equal(await evaluate("document.querySelector('#reader-dialog').open"),true);
  assert.equal(await evaluate("document.querySelector('#dialog-title').textContent"),'QA ONLY – Alpha');
  assert.ok((await evaluate("document.querySelector('#dialog-body').innerText")).includes('Facts — independently established'));
  assert.ok((await evaluate("document.querySelector('#dialog-body').innerText")).includes('SOURCE-ATTRIBUTED REPORTING'));
  await set('select[aria-label="Assign this story to a newspaper section"]','Technology','change');await click('#dialog-close');
  await click('#search-close');await waitTitles(['QA ONLY – Alpha','QA ONLY – Beta']);
  await click('#bookmarks-button');await waitTitles(['QA ONLY – Alpha']);
  await click('#bookmarks-button');await waitTitles(['QA ONLY – Alpha','QA ONLY – Beta']);
  await click('#settings-toggle');
  let label=await evaluate("Array.from(document.querySelectorAll('#pheme-section-checkboxes label')).find(n=>n.textContent.trim()==='World')?.querySelector('input')?.checked");assert.equal(label,true);
  await evaluate("Array.from(document.querySelectorAll('#pheme-section-checkboxes label')).find(n=>n.textContent.trim()==='World').querySelector('input').click()");
  await waitTitles(['QA ONLY – Alpha']);
  await evaluate("Array.from(document.querySelectorAll('#pheme-section-checkboxes label')).find(n=>n.textContent.trim()==='World').querySelector('input').click()");
  await click('#settings-close');await waitTitles(['QA ONLY – Alpha','QA ONLY – Beta']);
  console.log('PASS actual country, source language, section, search, bookmarks, evidence reader and paper/font/ink controls');
 }
}catch(e){try{console.error('QA fixture diagnostic',JSON.stringify({served,titles:await titles(),country:await evaluate('window.PHEME_NEWS?.getSelectedCountries()'),paper:await evaluate('document.body.dataset.paper')}))}catch{}throw e;}
finally{try{await call('Fetch.disable')}catch{}ws.close();}
