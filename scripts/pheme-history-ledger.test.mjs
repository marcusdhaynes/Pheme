import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import {spawnSync} from 'node:child_process';
import {canonical,sha256,payload} from './pheme-sur-protocol.mjs';
import {FILES,KEY_ID,planV2,requestFor} from './pheme-content-v2.mjs';
import {NORMAL,normalProjection} from './pheme-v2-exact-evidence.mjs';
import {createOfficialPhemeEvidence} from './pheme-official-artifact-evidence.mjs';
import {crc32} from './pheme-official-archive.mjs';
import {deflateRawSync} from 'node:zlib';
import {pendingRecord} from './pheme-activation-journal.mjs';
import {PhemeHistoryLedger} from './pheme-history-ledger.mjs';
import {createPhemePublicationCoordinator} from './pheme-publication-coordinator.mjs';
const source=process.env.PHEME_TEST_SOURCE,legacy=process.env.PHEME_TEST_LEGACY;
assert(source&&legacy);
const LEGACY=fs.readFileSync(path.join(legacy,'stable.json')),REF='refs/heads/sur-content-history-v2';
const signed=(m,k)=>Buffer.from(JSON.stringify({...m,signature:{algorithm:'ecdsa-p256-sha256',keyId:KEY_ID,value:crypto.sign('sha256',payload(m),k).toString('base64')}}));
function fixture(t){
 const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'pheme-history-test-'));t.after(()=>fs.rmSync(tmp,{recursive:true,force:true}));
 const remote=path.join(tmp,'remote.git'),a=path.join(tmp,'a'),b=path.join(tmp,'b'),root=path.join(tmp,'source');
 const git=(cwd,args)=>{const r=spawnSync('git',args,{cwd,encoding:'utf8',env:{...process.env,GIT_AUTHOR_NAME:'Fixture',GIT_AUTHOR_EMAIL:'fixture@example.invalid',GIT_COMMITTER_NAME:'Fixture',GIT_COMMITTER_EMAIL:'fixture@example.invalid'}});assert.equal(r.status,0,r.stderr);return r.stdout.trim()};
 git(tmp,['init','--bare',remote]);git(tmp,['clone',remote,a]);fs.writeFileSync(path.join(a,'state.json'),canonical({schemaVersion:1,appId:'pheme'}));git(a,['add','state.json']);git(a,['commit','-m','PHEME history genesis fixture']);git(a,['push','origin','HEAD:'+REF]);git(a,['push','origin','HEAD:refs/heads/other-app-history']);git(tmp,['clone',remote,b]);
 const otherTip=git(tmp,['--git-dir',remote,'rev-parse','refs/heads/other-app-history']);
 fs.mkdirSync(root);
 for(const p of NORMAL){const dest=path.join(root,p);fs.mkdirSync(path.dirname(dest),{recursive:true});fs.copyFileSync(path.join(source,p),dest)}
 const k=crypto.generateKeyPairSync('ec',{namedCurve:'prime256v1'}),pin=k.publicKey.export({format:'der',type:'spki'}).toString('base64');
 let protectedBranch=true;
 const protection=async()=>({protected:protectedBranch,sha:git(tmp,['--git-dir',remote,'rev-parse',REF])});
 const writer=new PhemeHistoryLedger({directory:a,publicPin:pin,legacyRaw:LEGACY,protection}),other=new PhemeHistoryLedger({directory:b,publicPin:pin,legacyRaw:LEGACY,protection});
 let serial=0;
 async function candidate({writer:historyWriter=writer,sourceSha='a'.repeat(40),build=1000000+serial,change=false}={}){
  serial++;if(change)fs.appendFileSync(path.join(root,'app.js'),'\n// synthetic isolated update '+serial);
  const s=await historyWriter.snapshot(),historyDir=path.join(tmp,'history-'+serial);
  if(s.stable){fs.mkdirSync(historyDir);for(const [p,bytes] of s.files){if(p.startsWith('feed/')){const f=path.join(historyDir,p.slice(5));fs.mkdirSync(path.dirname(f),{recursive:true});fs.writeFileSync(f,bytes)}}}
  const plan=planV2({root,legacy,history:historyDir,pub:pin,proof:{sourceSha,headSha:sourceSha,liveSha:sourceSha,legacyLiveStatus:200,legacyLiveRaw:LEGACY,v2LiveStatus:s.stable?200:404,v2LiveRaw:s.stable,genesisApproved:true},buildNumber:build,createdAt:'2026-12-24T03:00:00Z'});
  assert(plan.changed);const request=requestFor(plan,{repository:'marcusdhaynes/Pheme',sourceSha,runId:String(100+serial),runAttempt:'1',artifactId:String(200+serial),artifactDigest:'sha256:'+'1'.repeat(64)});
  const raw=signed(plan.manifest,k.privateKey),record=pendingRecord({request,raw,pin,priorRaw:s.stable,legacyRaw:LEGACY,historySha:s.head,normalInventoryDigest:'2'.repeat(64),pagesArtifactId:String(300+serial),pagesArtifactDigest:'sha256:'+'3'.repeat(64),requestArtifactId:String(400+serial),requestArtifactDigest:'sha256:'+'4'.repeat(64),workflowDigest:'sha256:'+'5'.repeat(64)});
  return {record,request,raw,objects:plan.objects};
 }
 function assertOtherUnchanged(){assert.equal(git(tmp,['--git-dir',remote,'rev-parse','refs/heads/other-app-history']),otherTip)}
 return {writer,other,pin,candidate,assertOtherUnchanged,setProtected:v=>protectedBranch=v,tmp,git,remote,root};
}
function fakeEvidence(){
 const state={liveFeed:new Map(),normalSource:'a'.repeat(40),normalInventoryDigest:'2'.repeat(64),main:'a'.repeat(40),change:null};
 const exact=(a,b)=>a.size===b.size&&[...a].every(([p,v])=>b.get(p)?.equals(v));
 return {state,evidence:{
  async qualifiedProof({record:r}){
   const q={repository:'marcusdhaynes/Pheme',repositoryId:'1439118369',ownerId:'16930129',appId:'pheme',protectedMain:true,protectedHistory:true,sourceSha:r.sourceSha,mainSha:state.main,historySha:r.baseHistorySha,workflowPath:'.github/workflows/deploy-pages.yml',workflowDigest:r.workflowDigest,event:'push',runId:r.runId,runAttempt:r.runAttempt,latestAttempt:r.runAttempt,ordinaryQualified:true,requestArtifactId:r.requestArtifactId,requestArtifactDigest:r.requestArtifactDigest,qualifiedArtifactId:r.qualifiedArtifactId,qualifiedArtifactDigest:r.qualifiedArtifactDigest,pagesArtifactId:r.pagesArtifactId,pagesArtifactDigest:r.pagesArtifactDigest,requestDescriptorSha256:r.descriptorSha256,signedResultSha256:r.manifestSha256,normalLiveSourceSha:state.normalSource,normalInventoryDigest:state.normalInventoryDigest,fullNormalParity:true,legacyLiveSha256:sha256(LEGACY),legacyLiveObjectsVerified:true,priorLiveStatus:state.liveFeed.has('stable.json')?200:404,priorStableSha256:state.liveFeed.has('stable.json')?sha256(state.liveFeed.get('stable.json')):null,genesisApproved:true,priorLiveObjectsVerified:true};
   return {...q,...state.change};
  },
  async pendingProof({snapshot,overlay}){
   const prior=new Map([...snapshot.files].filter(([p])=>p.startsWith('feed/')).map(([p,b])=>[p.slice(5),b]));
   return {historyProtected:true,historySha:snapshot.head,exactJournal:true,immutableCandidateVerified:true,legacyLiveSha256:sha256(LEGACY),liveStatus:state.liveFeed.has('stable.json')?200:404,liveStableSha256:state.liveFeed.has('stable.json')?sha256(state.liveFeed.get('stable.json')):null,priorLiveObjectsVerified:exact(prior,state.liveFeed),candidateLiveObjectsVerified:exact(overlay.files,state.liveFeed),normalLiveSourceSha:state.normalSource,normalInventoryDigest:state.normalInventoryDigest,mainSha:state.main};
  }
 }};
}
test('durable pending before visibility, ambiguous actual deploy recovered without second publication; immutable prior archive retained',async t=>{
 const f=fixture(t),api=fakeEvidence(),c=await f.candidate(),coord=createPhemePublicationCoordinator({writer:f.writer,evidence:api.evidence,pin:f.pin,publishEnabled:true});
 const first=await coord.begin(c);assert.equal(first.action,'overlay');
 const before=await f.other.snapshot();assert(before.pending);assert.equal(before.stable,null);assert.equal(before.staged.size,1);
 assert.equal(await f.other.begin(c),'pending');
 const resumeProof=await api.evidence.pendingProof({snapshot:before,overlay:await f.other.overlay()});
 assert.equal(await f.other.reservePendingResume({record:c.record,proof:resumeProof}),true);
 const later=await f.writer.snapshot(),laterProof=await api.evidence.pendingProof({snapshot:later,overlay:await f.writer.overlay()});assert.equal(await f.writer.reservePendingResume({record:c.record,proof:laterProof}),false);
 let calls=0;
 await assert.rejects(coord.recover({publish:async o=>{calls++;api.state.liveFeed=new Map(o.files);throw Error('ambiguous network response')}}),/ambiguous/);
 assert((await f.other.snapshot()).pending);
 const recovery=createPhemePublicationCoordinator({writer:f.other,evidence:api.evidence,pin:f.pin,publishEnabled:false});
 const outcome=await recovery.recover({publish:async()=>{throw Error('must not republish')}});
 assert.equal(outcome.action,'promoted');assert.equal(calls,1);
 const done=await f.writer.snapshot();assert.equal(done.pending,null);assert.deepEqual(done.stable,c.raw);assert.equal(done.journal.size,1);assert.equal(done.staged.size,1);
 assert.equal((await recovery.recover()).action,'preserve');assert.equal(await f.other.begin(c),'promoted');f.assertOtherUnchanged();
});
test('concurrent different result cannot replace pending; disabling publication abandons staged release but preserves live feed and build floor',async t=>{
 const f=fixture(t),api=fakeEvidence(),coord=createPhemePublicationCoordinator({writer:f.writer,evidence:api.evidence,pin:f.pin,publishEnabled:true});
 const initial=await f.candidate(),first=await coord.begin(initial);api.state.liveFeed=new Map(first.files);assert.equal((await coord.finish()).action,'promoted');
 const c=await f.candidate({build:1000001,change:true}),competing=await f.candidate({build:1000002,change:true});
 const results=await Promise.allSettled([f.writer.begin(c),f.other.begin(competing)]);
 assert.equal(results.filter(r=>r.status==='fulfilled').length,1);
 const before=await f.writer.snapshot(),pending=before.pending;assert(pending);
 assert.deepEqual(before.stable,initial.raw);assert(!before.files.has('feed/releases/'+pending.releaseId+'.json'));
 await assert.rejects(f.writer.reserve('sur-recovery-reserved-'+pending.sourceSha,{sourceSha:pending.sourceSha,kind:'news',workflow:'deploy-pages.yml'}),/pending/);
 const disabled=createPhemePublicationCoordinator({writer:f.other,evidence:api.evidence,pin:f.pin,publishEnabled:false});
 const result=await disabled.recover({publish:async()=>{throw Error('must not deploy')}});
 assert.equal(result.action,'abandoned');const after=await f.writer.snapshot();
 assert.deepEqual(after.stable,initial.raw);assert.equal(after.pending,null);assert(!after.files.has('feed/releases/'+pending.releaseId+'.json'));assert(after.staged.size===2);
 assert(after.floor>=pending.buildNumber);assert.equal((await disabled.recover()).action,'preserve');
 const old=results[0].status==='fulfilled'?c:competing;assert.equal(await f.writer.begin(old),'abandoned');
 const reservation='sur-recovery-reserved-'+'a'.repeat(40);
 assert.equal(await f.writer.reserve(reservation,{sourceSha:'a'.repeat(40),kind:'news',workflow:'deploy-pages.yml'}),true);
 assert.equal(await f.other.reserve(reservation,{sourceSha:'a'.repeat(40),kind:'news',workflow:'deploy-pages.yml'}),false);
 f.assertOtherUnchanged();
});
test('exact artifact/workflow/source and prior bytes required; unknown live pointer and missing branch protection fail closed',async t=>{
 const f=fixture(t),api=fakeEvidence(),c=await f.candidate(),coord=createPhemePublicationCoordinator({writer:f.writer,evidence:api.evidence,pin:f.pin,publishEnabled:true});
 for(const change of [{workflowDigest:'sha256:'+'e'.repeat(64)},{event:'schedule'},{latestAttempt:'2'},{requestArtifactId:'999'},{qualifiedArtifactDigest:'sha256:'+'a'.repeat(64)},{pagesArtifactDigest:'sha256:'+'a'.repeat(64)},{normalInventoryDigest:'f'.repeat(64)},{priorLiveStatus:200}]){
  api.state.change=change;await assert.rejects(coord.begin(c));assert.equal((await f.writer.snapshot()).pending,null);
 }
 api.state.change=null;await coord.begin(c);api.state.liveFeed.set('stable.json',Buffer.from('unexpected'));
 await assert.rejects(coord.recover({publish:async()=>{throw Error('must not deploy')}}),/uncertain live pointer/);
 assert((await f.writer.snapshot()).pending);f.setProtected(false);await assert.rejects(f.writer.snapshot(),/not protected/);f.assertOtherUnchanged();
});
test('fresh-run resume uses known staged result without new signing; prior-main movement safely abandons',async t=>{
 const f=fixture(t),api=fakeEvidence(),c=await f.candidate(),coord=createPhemePublicationCoordinator({writer:f.writer,evidence:api.evidence,pin:f.pin,publishEnabled:true});
 await coord.begin(c);let n=0;
 await assert.rejects(coord.recover({publish:async()=>{n++;throw Error('before actual deploy')}}),/before actual/);assert((await f.writer.snapshot()).pending);
 const finished=await coord.recover({publish:async o=>{n++;api.state.liveFeed=new Map(o.files)}});assert.equal(finished.action,'promoted');assert.equal(n,2);
 const next=await f.candidate({build:1000001,change:true});await coord.begin(next);api.state.main='b'.repeat(40);api.state.normalSource='b'.repeat(40);
 assert.equal((await coord.recover({publish:async()=>{throw Error('must not deploy')}})).action,'abandoned');assert.deepEqual((await f.writer.snapshot()).stable,c.raw);f.assertOtherUnchanged();
});
function tarOf(entries){
 const chunks=[];
 for(const [name,data,type=48] of entries){
   const h=Buffer.alloc(512);
   const field=(s,off,n)=>{const bytes=Buffer.from(s);assert.ok(bytes.length<=n);bytes.copy(h,off)};
   field(name,0,100);field('0000644\0',100,8);field('0000000\0',108,8);field('0000000\0',116,8);
   field(data.length.toString(8).padStart(11,'0')+'\0',124,12);field('00000000000\0',136,12);
   h.fill(32,148,156);h[156]=type;field('ustar\0',257,6);field('00',263,2);
   field([...h].reduce((sum,v)=>sum+v,0).toString(8).padStart(6,'0')+'\0 ',148,8);
   chunks.push(h,data,Buffer.alloc((512-data.length%512)%512));
 }
 return Buffer.concat([...chunks,Buffer.alloc(1024)]);
}
function zipOf(bytes,name='metabolic-web.tar',compressed=false){
 const packed=compressed?deflateRawSync(bytes):bytes,descriptor=compressed?Buffer.alloc(16):Buffer.alloc(0);
 const n=Buffer.from(name),local=Buffer.alloc(30),central=Buffer.alloc(46),e=Buffer.alloc(22),crc=crc32(bytes);
 local.writeUInt32LE(0x04034b50,0);local.writeUInt16LE(20,4);local.writeUInt32LE(crc,14);local.writeUInt32LE(bytes.length,18);local.writeUInt32LE(bytes.length,22);local.writeUInt16LE(n.length,26);
 central.writeUInt32LE(0x02014b50,0);central.writeUInt16LE(20,4);central.writeUInt16LE(20,6);central.writeUInt32LE(crc,16);central.writeUInt32LE(bytes.length,20);central.writeUInt32LE(bytes.length,24);central.writeUInt16LE(n.length,28);
 e.writeUInt32LE(0x06054b50,0);e.writeUInt16LE(1,8);e.writeUInt16LE(1,10);e.writeUInt32LE(46+n.length,12);e.writeUInt32LE(30+n.length+bytes.length,16);
 if(compressed){
   local.writeUInt16LE(8,6);local.writeUInt16LE(8,8);local.fill(0,14,26);
   central.writeUInt16LE(8,8);central.writeUInt16LE(8,10);central.writeUInt32LE(packed.length,20);
   e.writeUInt32LE(30+n.length+packed.length+descriptor.length,16);
   descriptor.writeUInt32LE(0x08074b50,0);descriptor.writeUInt32LE(crc,4);descriptor.writeUInt32LE(packed.length,8);descriptor.writeUInt32LE(bytes.length,12);
 }
 return Buffer.concat([local,n,packed,descriptor,central,n,e]);
}


test('actual official API/archive adapter independently verifies exact artifacts and promotes only complete actual public bytes',async t=>{
 const f=fixture(t),c=await f.candidate(),sha=c.record.sourceSha,tree=new Map(NORMAL.map(p=>[p,fs.readFileSync(path.join(f.root,p))])),normal=normalProjection(tree,sha);
 const old=new Map([['sur/stable.json',LEGACY]]);for(const name of fs.readdirSync(path.join(legacy,'objects')))old.set('sur/objects/'+name,fs.readFileSync(path.join(legacy,'objects',name)));
 const wf=Buffer.from('synthetic reviewed exact ordinary workflow'),workflowDigest='sha256:'+sha256(wf),qZip=zipOf(tarOf(FILES.map(p=>[p,tree.get(p)])),'pheme-web.tar',true);
 const request={...c.request,artifact_digest:'sha256:'+sha256(qZip)},rZip=zipOf(Buffer.from(canonical(request)),'request.json',true),nZip=zipOf(tarOf([...normal,...old]),'artifact.tar',true);
 const record=pendingRecord({request,raw:c.raw,pin:f.pin,priorRaw:null,legacyRaw:LEGACY,historySha:(await f.writer.snapshot()).head,normalInventoryDigest:sha256(Buffer.from(canonical([...normal].map(([path,b])=>({path,sha256:sha256(b)}))))),pagesArtifactId:c.record.pagesArtifactId,pagesArtifactDigest:'sha256:'+sha256(nZip),requestArtifactId:c.record.requestArtifactId,requestArtifactDigest:'sha256:'+sha256(rZip),workflowDigest});
 const ids=[record.qualifiedArtifactId,record.pagesArtifactId,record.requestArtifactId],suffix=record.runId+'-'+record.runAttempt;
 const artifacts=[[ids[0],'pheme-sur-qualified-'+suffix,qZip],[ids[1],'github-pages-'+suffix,nZip],[ids[2],'pheme-sur-request-'+suffix,rZip]].map(([id,name,bytes])=>({id:Number(id),name,expired:false,digest:'sha256:'+sha256(bytes),size_in_bytes:bytes.length,created_at:'2026-12-24T02:59:20Z',workflow_run:{id:Number(record.runId),head_sha:sha,repository_id:1439118369,head_repository_id:1439118369}}));
 const steps=['Check out PHEME','Confirm exact event checkout','Validate JavaScript','Stage static app','Upload PHEME site','Check that this edition is still current','Publish live edition','Confirm exact normal public bytes','Upload qualified PHEME static source','Publish immutable SUR signing request','Read immutable signed result from protected central pull authority'].map(name=>({name,status:'completed',conclusion:'success',started_at:'2026-12-24T02:59:10Z',completed_at:'2026-12-24T03:00:10Z'}));
 const run={id:Number(record.runId),run_attempt:Number(record.runAttempt),repository:{id:1439118369},head_repository:{id:1439118369},head_sha:sha,head_branch:'main',event:'push',path:'.github/workflows/deploy-pages.yml',run_number:1,run_started_at:'2026-12-24T02:59:00Z',status:'in_progress'};
 const job={name:'Test and deploy PHEME',status:'completed',conclusion:'success',head_sha:sha,run_id:Number(record.runId),steps};
 const state={public:new Map([...normal,...old]),run,artifacts,currentMain:sha};
 const base='https://api.github.com/repos/marcusdhaynes/Pheme',json=(x,status=200)=>Response.json(x,{status}),zip=new Map([[ids[0],qZip],[ids[1],nZip],[ids[2],rZip]]);
 const fetchImpl=async(u,o)=>{
  const url=String(u);assert.equal(o.method,'GET');
  if(url===base)return json({id:1439118369,owner:{id:16930129},full_name:'marcusdhaynes/Pheme',private:false});
  if(url.startsWith(base+'/')){
   const p=url.slice(base.length);
   if(p==='/branches/main')return json({protected:true,commit:{sha:state.currentMain}});
   if(p==='/actions/runs/'+record.runId||p==='/actions/runs/'+record.runId+'/attempts/'+record.runAttempt)return json(state.run);
   if(p==='/actions/runs/'+record.runId+'/attempts/'+record.runAttempt+'/jobs?per_page=100')return json({total_count:1,jobs:[job]});
   if(p==='/actions/runs/'+record.runId+'/artifacts?per_page=100')return json({total_count:3,artifacts:state.artifacts});
   if(p==='/pages/deployments/'+sha)return json({status:'succeed'});
   const m=p.match(/^\/actions\/artifacts\/(\d+)(\/zip)?$/);if(m)return m[2]?new Response(zip.get(m[1])):json(state.artifacts.find(a=>String(a.id)===m[1]));
   throw Error('unexpected API '+p);
  }
  assert.equal(o.headers.Authorization,undefined);
  const name=decodeURIComponent(new URL(url).pathname.slice('/Pheme/'.length)),b=state.public.get(name);return b?new Response(b):new Response('',{status:404});
 };
 const evidence=createOfficialPhemeEvidence({fetchImpl,writer:f.writer,pin:f.pin,genesisApproved:true,approvedWorkflowDigest:workflowDigest,readSource:async(p,source)=>{assert.equal(source,sha);return p==='.github/workflows/deploy-pages.yml'?wf:tree.get(p)},readLegacy:async(source)=>{assert.equal(source,sha);return old}});
 const coordinator=createPhemePublicationCoordinator({writer:f.writer,evidence,pin:f.pin,publishEnabled:true});
 // Actual API-origin metadata, not an app-supplied boolean, drives qualification.
 state.run.event='schedule';await assert.rejects(coordinator.begin({...c,record,request}),/ordinary/);state.run.event='push';
 state.public.delete('updates/updates.js');await assert.rejects(coordinator.begin({...c,record,request}),/live bytes/);state.public.set('updates/updates.js',normal.get('updates/updates.js'));
 const digest=state.artifacts[0].digest;state.artifacts[0].digest='sha256:'+'a'.repeat(64);
 await assert.rejects(coordinator.begin({...c,record,request}),/listed artifact/);state.artifacts[0].digest=digest;
 const ready=await coordinator.begin({...c,record,request});assert.equal(ready.action,'overlay');
 for(const [p,b] of ready.files)state.public.set('sur-v2/'+p,b);
 const missing=[...ready.files.keys()].find(p=>p.startsWith('objects/'));state.public.delete('sur-v2/'+missing);await assert.rejects(coordinator.finish(),/full archived bytes proof/);
 state.public.set('sur-v2/'+missing,ready.files.get(missing));assert.equal((await coordinator.finish()).action,'promoted');
 assert.deepEqual((await f.writer.snapshot()).stable,c.raw);f.assertOtherUnchanged();
});
