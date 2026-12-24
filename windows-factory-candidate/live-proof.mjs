// Actual immutable factory + public data-only route. No account, real link navigation, or article text logs.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
const mode=process.argv[2],receiptPath=process.argv[3],PORT=19222,sleep=ms=>new Promise(r=>setTimeout(r,ms));
const poll=async(fn,ms=65000)=>{const end=Date.now()+ms;do{try{const x=await fn();if(x)return x}catch{}await sleep(250)}while(Date.now()<end);throw Error('bounded wait expired '+mode);};
const list=async()=>await(await fetch('http://127.0.0.1:'+PORT+'/json/list')).json();
const target=await poll(async()=> (await list()).find(x=>x.url==='http://sur.localhost/index.html'&&x.webSocketDebuggerUrl));
const ws=new WebSocket(target.webSocketDebuggerUrl);
await new Promise((ok,no)=>{ws.addEventListener('open',ok,{once:true});ws.addEventListener('error',no,{once:true})});
let id=0,pending=new Map();
ws.addEventListener('message',e=>{let m=JSON.parse(e.data);if(!pending.has(m.id))return;let {ok,no}=pending.get(m.id);pending.delete(m.id);m.error?no(Error('CDP command failed')):ok(m.result)});
async function call(method,params={}){let n=++id;return await Promise.race([new Promise((ok,no)=>{pending.set(n,{ok,no});ws.send(JSON.stringify({id:n,method,params}))}),sleep(40000).then(()=>{throw Error('CDP timeout '+method)})]);}
async function evaluate(expression){let r=await call('Runtime.evaluate',{expression,awaitPromise:true,returnByValue:true});if(r.exceptionDetails)throw Error('Native expression failed');return r.result.value}
const click=sel=>evaluate('(()=>{const e=document.querySelector('+JSON.stringify(sel)+');if(!e)throw Error("No control");e.click();return true;})()');
try{
 await poll(()=>evaluate("document.readyState==='complete' && !!window.PHEME_NEWS && window.PHEME_NEWS.getStoryCount()>0"));
 assert.equal(await evaluate("location.origin"),"http://sur.localhost");
 const data=await evaluate("(async()=>{const r=await fetch('./news/stories.json');const bytes=await r.arrayBuffer();const d=JSON.parse(new TextDecoder().decode(bytes));const digest=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),x=>x.toString(16).padStart(2,'0')).join('');return {status:r.status,state:r.headers.get('X-Pheme-Feed-State'),updated:r.headers.get('X-Pheme-Feed-Updated'),header:r.headers.get('X-Pheme-Feed-Sha256'),digest,count:d.events.length,bytes:bytes.byteLength,view:window.PHEME_NEWS.getStoryCount(),dateMatches:r.headers.get('X-Pheme-Feed-Updated')===d.updatedAt,country:d.events.find(e=>e.publications.some(p=>p.lang==='en'))?.countries[0]}})()");
 assert.equal(data.status,200);assert.equal(data.header,data.digest);assert.equal(data.dateMatches,true);
 assert.match(data.digest,/^[0-9a-f]{64}$/);assert.ok(data.count>0&&data.count<=1400&&data.bytes<=12*1024*1024);
 assert.equal(data.view,data.count);
 assert.ok((await evaluate("document.querySelector('#pheme-native-feed-status').textContent")).includes('collected'));
 assert.equal(await evaluate("document.querySelector('#somniel-login-button').disabled"),true);
 assert.equal(await evaluate("fetch('./news/stories.json?bad=1').then(r=>r.status)"),403);
 assert.equal(await evaluate("fetch('./sw.js').then(r=>r.status)"),404);
 assert.equal(await evaluate("fetch('https://fixture.invalid/no-egress').then(()=>false,()=>true)"),true);
 // Original reader settings, previously set in synthetic offline fixture, persist into public edition.
 assert.equal(await evaluate("document.body.dataset.paper"),'linen');
 assert.equal(await evaluate("document.querySelector('#font-output').textContent"),'115%');
 assert.equal(await evaluate("document.querySelector('#ink-output').textContent"),'80%');
 if(mode==='online'){
  assert.equal(data.state,'online');
  // Use an actual country present in the public English edition, without printing news titles.
  if(!(await evaluate("window.PHEME_NEWS.getSelectedCountries()")).includes(data.country)){
   await click('#settings-toggle');
   await evaluate("(()=>{const e=document.querySelector('#pheme-country-search');e.value="+JSON.stringify(data.country)+";e.dispatchEvent(new Event('input',{bubbles:true}));return true})()");
   await evaluate("(()=>{const e=[...document.querySelectorAll('#pheme-country-list input')].find(x=>x.value==="+JSON.stringify(data.country)+");if(!e)throw Error('country missing');e.click();return true})()");
   await click('#settings-close');
  }
  await poll(()=>evaluate("document.querySelectorAll('.pheme-story-card:not(.pheme-placeholder) .read-link').length>0"));
  await click('.pheme-story-card:not(.pheme-placeholder) .read-link');
  assert.equal(await evaluate("document.querySelector('#reader-dialog').open"),true);
  assert.ok(await evaluate("document.querySelector('#dialog-title').textContent.length>0"));
  assert.ok((await evaluate("document.querySelector('#dialog-body').innerText")).includes('SOURCE-ATTRIBUTED REPORTING'));
  // Observe the exact trusted click marker without launching a real publisher's page.
  // Untrusted scripted click must not produce even the marker.
  const link=await evaluate("(()=>{const a=document.querySelector('#dialog-body a[href^=\"https:\"]');if(!a)return false;a.scrollIntoView({block:'center'});window.__qa_marker=null;window.open=(url)=>{window.__qa_marker=url;return null};a.click();const r=a.getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2,untrusted:window.__qa_marker===null,href:a.href}})()");
  assert.ok(link&&link.untrusted&&link.x>=0&&link.y>=0);
  await call('Input.dispatchMouseEvent',{type:'mousePressed',x:link.x,y:link.y,button:'left',clickCount:1});
  await call('Input.dispatchMouseEvent',{type:'mouseReleased',x:link.x,y:link.y,button:'left',clickCount:1});
  const marker=await poll(()=>evaluate('window.__qa_marker'));
  const u=new URL(marker);assert.equal(u.origin,'http://sur.localhost');assert.equal(u.pathname,'/open-source');assert.equal(u.searchParams.get('url'),link.href);
  console.log('PASS actual public edition rendered and read; trusted source link marker only, external browser launch intentionally not exercised');
 }else{
  const previous=JSON.parse(await fs.readFile(receiptPath,'utf8'));
  if(mode==='refresh'){
   assert.ok(['not-modified','online'].includes(data.state));
   if(data.state==='not-modified')assert.equal(data.digest,previous.digest);
   else assert.ok(Date.parse(data.updated)>=Date.parse(previous.updated));
  }else{
   assert.equal(mode,'offline');assert.equal(data.state,'cached');assert.equal(data.digest,previous.digest);
   assert.ok((await evaluate("document.querySelector('#pheme-native-feed-status').textContent")).includes('saved edition'));
  }
  assert.ok((await evaluate('window.PHEME_NEWS.getSelectedCountries()')).length>0);
 }
 // Public metadata only, no headlines, text, publisher links or user data in receipt.
 const receipt={state:data.state,updated:data.updated,sha256:data.digest,digest:data.digest,count:data.count,bytes:data.bytes};
 await fs.writeFile(receiptPath,JSON.stringify(receipt));
 console.log('PASS public feed state, exact data hash, original reader count and persistent preferences '+JSON.stringify(receipt));
}finally{ws.close()}
