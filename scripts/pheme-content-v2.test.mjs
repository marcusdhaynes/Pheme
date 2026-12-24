import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import {createServer} from 'node:http';
import {planV2,requestFor,resultPath,awaitCentral,materialize,stagePriorV2,KEY_ID,BASE,FILES,appPin} from './pheme-content-v2.mjs';
import {PINNED_B64,payload,sha256,verify,gates} from './pheme-sur-protocol.mjs';
import {pendingRecord,decidePending} from './pheme-activation-journal.mjs';
const source=process.env.PHEME_TEST_SOURCE,legacy=process.env.PHEME_TEST_LEGACY;
assert(source&&legacy,'explicit fixture paths required');
const commit='58bc9ec473ae08bd0211f4f4cf76212826ae05d6';
const signed=(m,k,id=KEY_ID)=>Buffer.from(JSON.stringify({...m,signature:{algorithm:'ecdsa-p256-sha256',keyId:id,value:crypto.sign('sha256',payload(m),{key:k,dsaEncoding:'der'}).toString('base64')}}));
const keys=()=>crypto.generateKeyPairSync('ec',{namedCurve:'prime256v1'});
function fixture(t){
 const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'pheme-v2-'));t.after(()=>fs.rmSync(tmp,{recursive:true,force:true}));
 const root=path.join(tmp,'source'),old=path.join(tmp,'legacy'),history=path.join(tmp,'empty-v2');
 fs.cpSync(source,root,{recursive:true});fs.cpSync(legacy,old,{recursive:true});
 fs.mkdirSync(path.join(root,'news'),{recursive:true});fs.writeFileSync(path.join(root,'news/stories.json'),'original runtime news');fs.writeFileSync(path.join(root,'sw.js'),'ordinary worker');
 const k=keys(),pub=k.publicKey.export({type:'spki',format:'der'}).toString('base64'),oldRaw=fs.readFileSync(path.join(old,'stable.json'));
 const proof={sourceSha:commit,headSha:commit,liveSha:commit,legacyLiveStatus:200,legacyLiveRaw:oldRaw,v2LiveStatus:404,genesisApproved:true};
 const opts={root,legacy:old,history,pub,proof,buildNumber:1000000,createdAt:'2026-12-23T17:00:00Z'};
 return {tmp,root,old,oldRaw,k,pub,opts,out:n=>path.join(tmp,n)};
}
test('legacy exact published feed and current interface can seed separate app-key v2, not overwrite v1',t=>{
 const f=fixture(t);assert.equal(sha256(f.oldRaw),'107a851043e8bfc5c3958ea0cb957476f57eabc67a29d00827fffcb3a9422532');
 assert.throws(()=>appPin(PINNED_B64),/legacy/);
 assert.equal(appPin(f.pub),f.pub);
 assert.throws(()=>planV2({...f.opts,proof:{...f.opts.proof,genesisApproved:false}}),/genesis/);
 const p=planV2(f.opts);assert(p.changed);assert.equal(p.manifest.blobBaseUrl,BASE);assert.deepEqual(p.manifest.files.map(x=>x.path),FILES);assert.equal(p.manifest.files.length,12);
 const old=JSON.parse(f.oldRaw);assert.deepEqual(p.manifest.files,old.files);
 const r=requestFor(p,{repository:'marcusdhaynes/Pheme',sourceSha:commit,runId:'123',runAttempt:'1',artifactId:'456',artifactDigest:'sha256:'+'c'.repeat(64)});
 assert.equal(resultPath(r),'https://raw.githubusercontent.com/marcusdhaynes/Somniel-SUR-Signer/sur-signer-state-pheme/results/pheme/'+commit+'-123-1-'+r.descriptor_sha256+'.json');
 assert.equal(r.descriptor_sha256,sha256(payload(p.manifest)));
 const raw=signed(p.manifest,f.k.privateKey),m=materialize(p,raw,f.out('first'));
 assert.equal(m.signature.keyId,KEY_ID);assert.deepEqual(fs.readFileSync(path.join(f.out('first'),'sur/stable.json')),f.oldRaw);
 assert.deepEqual(fs.readFileSync(path.join(f.out('first'),'sur-v2/stable.json')),raw);
 assert.deepEqual(fs.readFileSync(path.join(f.out('first'),'sur-v2/releases',m.releaseId+'.json')),raw);
 for(const file of old.files)assert.deepEqual(fs.readFileSync(path.join(f.out('first'),'sur/objects',file.sha256)),fs.readFileSync(path.join(f.old,'objects',file.sha256)));
 assert.deepEqual(fs.readFileSync(path.join(f.old,'stable.json')),f.oldRaw);
});
test('news-only no-op, changed interface delta and immutable release history, reject replay and cross-key',async t=>{
 const f=fixture(t),p=planV2(f.opts),raw=signed(p.manifest,f.k.privateKey);materialize(p,raw,f.out('first'));
 const history=path.join(f.out('first'),'sur-v2'),proof={...f.opts.proof,v2LiveStatus:200,v2LiveRaw:raw};
 fs.writeFileSync(path.join(f.root,'news/stories.json'),'new runtime news');
 fs.writeFileSync(path.join(f.root,'sw.js'),'new ordinary worker');
 const same=planV2({...f.opts,history,proof,buildNumber:1000001});
 assert(!same.changed);assert.deepEqual(same.prior.raw,raw);
 fs.appendFileSync(path.join(f.root,'app.js'),'\nnew PHEME interface');
 assert.throws(()=>planV2({...f.opts,history,proof}),/floor/);
 const next=planV2({...f.opts,history,proof,buildNumber:1000001,createdAt:'2026-12-23T17:01:00Z'});assert(next.changed);
 const oldHashes=new Set(p.manifest.files.map(x=>x.sha256));
 assert.deepEqual(next.manifest.files.filter(x=>!oldHashes.has(x.sha256)).map(x=>x.path),['app.js']);
 const req=requestFor(next,{repository:'marcusdhaynes/Pheme',sourceSha:commit,runId:'123',runAttempt:'2',artifactId:'456',artifactDigest:'sha256:'+'d'.repeat(64)});
 const response=signed(next.manifest,f.k.privateKey);
 assert.deepEqual(await awaitCentral(next,req,async url=>{assert.equal(url,resultPath(req));return response}),response);
 await assert.rejects(awaitCentral(next,{...req,descriptor_sha256:'a'.repeat(64)},async()=>assert.fail('wrong descriptor reached reader')),/mismatch/);
 assert.throws(()=>materialize(next,signed(next.manifest,keys().privateKey),f.out('wrong-key')),/signature/);
 assert.throws(()=>materialize(next,signed(next.manifest,f.k.privateKey,'somniel-sur-2026-1'),f.out('legacy-key')),/signature/);
 const forged=structuredClone(next.manifest);forged.releaseId+='-different';
 assert.throws(()=>materialize(next,signed(forged,f.k.privateKey),f.out('wrong-candidate')),/differs/);
 assert.throws(()=>materialize(next,raw,f.out('replay')),/differs/);
 const m=materialize(next,response,f.out('second'));
 assert.equal(gates(p.manifest,{floorBuild:m.buildNumber}),'downgrade-floor');
 assert.deepEqual(fs.readFileSync(path.join(f.out('second'),'sur-v2/releases',p.manifest.releaseId+'.json')),raw);
 for(const h of oldHashes)assert.deepEqual(fs.readFileSync(path.join(f.out('second'),'sur-v2/objects',h)),fs.readFileSync(path.join(history,'objects',h)));
 assert.deepEqual(fs.readFileSync(path.join(f.out('second'),'sur/stable.json')),f.oldRaw);
 assert.throws(()=>planV2({...f.opts,proof:{...proof,v2LiveStatus:200,v2LiveRaw:raw}}),/missing V2 history/);
 fs.appendFileSync(path.join(history,'objects',p.manifest.files[0].sha256),'tamper');
 assert.throws(()=>planV2({...f.opts,history,proof,buildNumber:1000002}),/corrupt v2 object/);
});
test('independent v2 HTTP ETag and immutable delta preserve legacy public bytes',async t=>{
 const f=fixture(t),p=planV2(f.opts),raw=signed(p.manifest,f.k.privateKey);materialize(p,raw,f.out('first'));
 let active=f.out('first');
 const server=createServer((req,res)=>{
  const n=req.url?.match(/^\/(sur(?:-v2)?)\/(stable\.json|objects\/[0-9a-f]{64})$/);if(!n){res.writeHead(404);res.end();return}
  const b=fs.readFileSync(path.join(active,n[1],n[2])),tag='"'+sha256(b)+'"';
  if(req.headers['if-none-match']===tag){res.writeHead(304,{ETag:tag});res.end();return;}
  res.writeHead(200,{ETag:tag,'Content-Length':b.length});res.end(b);
 });
 await new Promise((ok,fail)=>{server.once('error',fail);server.listen(0,'127.0.0.1',ok)});t.after(()=>new Promise(ok=>{server.close(ok);server.closeAllConnections()}));
 const b='http://127.0.0.1:'+server.address().port;
 let r=await fetch(b+'/sur/stable.json');const legacyTag=r.headers.get('etag');assert.deepEqual(Buffer.from(await r.arrayBuffer()),f.oldRaw);
 r=await fetch(b+'/sur-v2/stable.json');const v2Tag=r.headers.get('etag');assert.deepEqual(Buffer.from(await r.arrayBuffer()),raw);
 fs.appendFileSync(path.join(f.root,'app.js'),'new interface');
 const next=planV2({...f.opts,history:path.join(active,'sur-v2'),proof:{...f.opts.proof,v2LiveStatus:200,v2LiveRaw:raw},buildNumber:1000001});materialize(next,signed(next.manifest,f.k.privateKey),f.out('next'));active=f.out('next');
 r=await fetch(b+'/sur/stable.json',{headers:{'If-None-Match':legacyTag}});assert.equal(r.status,304);assert.equal((await r.arrayBuffer()).byteLength,0);
 r=await fetch(b+'/sur-v2/stable.json',{headers:{'If-None-Match':v2Tag}});assert.equal(r.status,200);const tag=r.headers.get('etag'),m=await r.json();assert.notEqual(tag,v2Tag);assert(verify(m,{[KEY_ID]:f.pub}));
 const delta=m.files.filter(x=>!p.manifest.files.some(y=>y.sha256===x.sha256));assert.equal(delta.length,1);
 r=await fetch(b+'/sur-v2/objects/'+delta[0].sha256);assert.equal(sha256(Buffer.from(await r.arrayBuffer())),delta[0].sha256);
 r=await fetch(b+'/sur-v2/stable.json',{headers:{'If-None-Match':tag}});assert.equal(r.status,304);assert.equal((await r.arrayBuffer()).byteLength,0);
});


test('reject shared legacy, independently verified live MeTABolic and reviewed other-app pins',t=>{
 const f=fixture(t),metabolic='MFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAEXV8TJ1SgOPkgouYQIo69wVa5W88suuSOtl/JAbCqVMMJ3yrAzGnSF+K/ZuZAk4fWzHRdHD63zQ/jhatnwZpb+Q==';
 assert.equal(sha256(Buffer.from(metabolic,'base64')),'c89c840d0abe2292058531e725476758aae704fef5d182365213091e362483aa');
 assert.throws(()=>appPin(metabolic),/registered other-app pin/);
 assert.throws(()=>planV2({...f.opts,proof:{...f.opts.proof,reviewedOtherPins:[f.pub]}}),/registered other-app pin/);
});

test('stage exact previous v2 feed additively in either ordinary/news output, require genesis approval',t=>{
 const f=fixture(t),p=planV2(f.opts),raw=signed(p.manifest,f.k.privateKey),active=f.out('active');materialize(p,raw,active);
 const dist=f.out('dist');fs.mkdirSync(dist);fs.mkdirSync(path.join(dist,'sur'));fs.writeFileSync(path.join(dist,'sur/stable.json'),f.oldRaw);
 stagePriorV2({history:path.join(active,'sur-v2'),pub:f.pub,proof:{...f.opts.proof,v2LiveStatus:200,v2LiveRaw:raw},dist});
 assert.deepEqual(fs.readFileSync(path.join(dist,'sur/stable.json')),f.oldRaw);
 assert.deepEqual(fs.readFileSync(path.join(dist,'sur-v2/stable.json')),raw);
 for(const f of p.manifest.files)assert(fs.existsSync(path.join(dist,'sur-v2/objects',f.sha256)));
 assert.throws(()=>stagePriorV2({history:path.join(active,'sur-v2'),pub:f.pub,proof:{...f.opts.proof,v2LiveStatus:200,v2LiveRaw:raw},dist}),/collision/);
});
test('pending journal can only promote fully proven candidate; resume or safely abandon old live pointer',t=>{
 const f=fixture(t),p=planV2(f.opts),raw=signed(p.manifest,f.k.privateKey);
 const request=requestFor(p,{repository:'marcusdhaynes/Pheme',sourceSha:commit,runId:'123',runAttempt:'1',artifactId:'456',artifactDigest:'sha256:'+'c'.repeat(64)});
 const record=pendingRecord({request,raw,pin:f.pub,priorRaw:null,legacyRaw:f.oldRaw,historySha:'a'.repeat(40),normalInventoryDigest:'e'.repeat(64),pagesArtifactId:'789',pagesArtifactDigest:'sha256:'+'1'.repeat(64),requestArtifactId:'790',requestArtifactDigest:'sha256:'+'2'.repeat(64),workflowDigest:'sha256:'+'3'.repeat(64)});
 const proof={historyProtected:true,exactJournal:true,immutableCandidateVerified:true,legacyLiveSha256:sha256(f.oldRaw),liveStatus:404,liveStableSha256:null,normalLiveSourceSha:commit,normalInventoryDigest:record.normalInventoryDigest,mainSha:commit};
 assert.equal(decidePending({record,raw,pin:f.pub,proof}),'resume');
 assert.equal(decidePending({record,raw,pin:f.pub,proof:{...proof,mainSha:'b'.repeat(40)}}),'abandon');
 const published={...proof,liveStatus:200,liveStableSha256:record.manifestSha256,candidateLiveObjectsVerified:true};
 assert.equal(decidePending({record,raw,pin:f.pub,proof:published}),'promote');
 assert.throws(()=>decidePending({record,raw,pin:f.pub,proof:{...published,candidateLiveObjectsVerified:false}}),/full archived bytes proof/);
 assert.throws(()=>decidePending({record,raw,pin:f.pub,proof:{...proof,liveStatus:200,liveStableSha256:'d'.repeat(64)}}),/uncertain live pointer/);
 assert.throws(()=>decidePending({record,raw,pin:f.pub,proof:{...proof,immutableCandidateVerified:false}}),/history/);
});
