import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import {spawnSync} from 'node:child_process';
import {canonical,sha256,payload} from './pheme-sur-protocol.mjs';
import {FILES,KEY_ID,planV2,requestFor} from './pheme-content-v2.mjs';
import {NORMAL} from './pheme-v2-exact-evidence.mjs';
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
 return {writer,other,pin,candidate,assertOtherUnchanged,setProtected:v=>protectedBranch=v,tmp,git,remote};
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
