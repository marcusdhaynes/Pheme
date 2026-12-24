import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import crypto from 'node:crypto';
import os from 'node:os';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {FILES,planV2,requestFor} from './pheme-content-v2.mjs';
import {normalProjection,NORMAL,qualified,recoverDecision} from './pheme-v2-exact-evidence.mjs';
const root=process.env.PHEME_TEST_SOURCE,legacy=process.env.PHEME_TEST_LEGACY,sha='9090446d182c245236ac95d3b95c6bdfab4d4a87';
const fixture=()=>{
 const tree=new Map([...new Set([...NORMAL,...FILES])].map(p=>[p,fs.readFileSync(root+'/'+p)]));
 const raw=fs.readFileSync(legacy+'/stable.json');
 const pub=crypto.generateKeyPairSync('ec',{namedCurve:'prime256v1'}).publicKey.export({format:'der',type:'spki'}).toString('base64');
 const plan=planV2({root,legacy,history:legacy+'/never-v2-fixture',pub,buildNumber:1000000,createdAt:'2026-12-24T02:00:00Z',proof:{sourceSha:sha,headSha:sha,liveSha:sha,legacyLiveStatus:200,legacyLiveRaw:raw,v2LiveStatus:404,genesisApproved:true}});
 const r=requestFor(plan,{repository:'marcusdhaynes/Pheme',sourceSha:sha,runId:'123',runAttempt:'1',artifactId:'456',artifactDigest:'sha256:'+'c'.repeat(64)});
 const e={tree,pub,repo:{id:1439118369,ownerId:16930129,fullName:r.repository,mainProtected:true,mainSha:sha},run:{id:'123',attempt:'1',latestAttempt:'1',branch:'main',headSha:sha,checkoutSha:sha,event:'push',workflowPath:'.github/workflows/deploy-pages.yml',workflowSha256:'fixture-approved-digest',status:'in_progress',normalDeploy:'success',qualifiedTests:'success',readResult:'in_progress',started:1,observed:10},artifact:{id:'456',digest:r.artifact_digest,runId:'123',attempt:'1',name:'pheme-sur-qualified-123-1',created:3,expired:false,files:new Map(FILES.map(p=>[p,tree.get(p)]))},normalArtifact:normalProjection(tree,sha),live:normalProjection(tree,sha),legacy:{verified:true,liveExact:true,buildNumber:JSON.parse(raw).buildNumber},v2LiveStatus:404,genesisApproved:true};
 return {e,r,p:{workflowSha256:'fixture-approved-digest',genesisApproved:true,buildNumber:1000000},plan};
};
test('independent central recomputation matches fixture publisher exactly',()=>{const {e,r,p,plan}=fixture();assert.deepEqual(qualified(e,r,p),plan.manifest)});
test('reject modified live, stale run , artifact spoof, main races and unauthorized genesis',()=>{
 for(const mutate of [
  e=>e.live.set('app.js',Buffer.from('tamper')),
  e=>e.normalArtifact.set('news/stories.json',Buffer.from('stale')),
  e=>e.live.delete('updates/updates.css'),
  e=>e.normalArtifact.delete('data/countries.json'),
  e=>e.run.checkoutSha='a'.repeat(40),
  e=>e.run.event='schedule',
  e=>e.run.workflowPath='.github/workflows/news-refresh.yml',
  e=>e.run.latestAttempt='2',
  e=>e.artifact.attempt='2',
  e=>e.artifact.files.set('data/countries.json',Buffer.from('changed')),
  e=>e.repo.mainSha='a'.repeat(40),
  e=>e.repo.mainProtected=false,
  e=>e.legacy.liveExact=false,
 ]){const {e,r,p}=fixture();mutate(e);assert.throws(()=>qualified(e,r,p))}
 const {e,r,p}=fixture();assert.throws(()=>qualified(e,r,{...p,genesisApproved:false}));assert.throws(()=>qualified(e,{...r,descriptor_sha256:'d'.repeat(64)},p));
});
test('bounded timeout and nightly content-change fresh-dispatch; never rerun an attempt',()=>{
 const e={kind:'timeout',sourceSha:sha,mainSha:sha,historiesVerified:true,pending:false,reserved:false,elapsedMs:123,workflowPath:'.github/workflows/deploy-pages.yml',failedStep:'Read immutable signed result from protected central pull authority',failedReason:'CENTRAL_RESULT_TIMEOUT',runHead:sha,normalLiveExact:true};
 assert.equal(recoverDecision(e).reserve,'sur-recovery-reserved-'+sha);assert.deepEqual(recoverDecision(e).dispatch,{workflow:'deploy-pages.yml',ref:'main'});
 for(const change of [{reserved:true},{pending:true},{elapsedMs:43200001},{mainSha:'a'.repeat(40)},{failedReason:'arbitrary error'},{runHead:'a'.repeat(40)}])assert.equal(recoverDecision({...e,...change}),null);
 const n={...e,kind:'news',normalDeployment:'success',contentChanged:true,runHead:'a'.repeat(40)};
 assert(recoverDecision(n));assert.equal(recoverDecision({...n,contentChanged:false}),null);assert.equal(recoverDecision({...n,normalLiveExact:false}),null);
});

test('one-shot reservation is durable and atomic across concurrent callers and dispatch failure',async()=>{
 const {reserveAndDispatch}=await import('./pheme-v2-exact-evidence.mjs');
 const e={kind:'timeout',sourceSha:sha,mainSha:sha,historiesVerified:true,pending:false,reserved:false,elapsedMs:123,workflowPath:'.github/workflows/deploy-pages.yml',failedStep:'Read immutable signed result from protected central pull authority',failedReason:'CENTRAL_RESULT_TIMEOUT',runHead:sha,normalLiveExact:true};
 const records=new Set(),store={reserve:async k=>{if(records.has(k))return false;records.add(k);return true}};
 let n=0;
 const deps={store,currentHead:async()=>sha,dispatch:async()=>{n++;throw Error('dispatch response lost')}};
 const outcomes=await Promise.allSettled([reserveAndDispatch(e,deps),reserveAndDispatch(e,deps)]);
 assert.equal(n,1);assert.equal(records.size,1);assert.equal(outcomes.filter(o=>o.status==='rejected').length,1);
 assert.equal(await reserveAndDispatch(e,deps),'already-reserved');assert.equal(n,1);
 let calls=0;const store2={reserve:async()=>true};
 assert.equal(await reserveAndDispatch(e,{store:store2,currentHead:async()=>++calls===1?sha:'a'.repeat(40),dispatch:async()=>{throw Error('must not dispatch')}}),'head-changed-after-reservation');
});

test('Git-persisted one-shot reservation survives lost dispatch response and independent checkout',async t=>{
 const {reserveAndDispatch}=await import('./pheme-v2-exact-evidence.mjs');
 const {PhemeRecoveryLedger}=await import('./pheme-recovery-ledger.mjs');
 const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'pheme-recovery-ledger-'));t.after(()=>fs.rmSync(tmp,{recursive:true,force:true}));
 const remote=path.join(tmp,'remote.git'),a=path.join(tmp,'a'),b=path.join(tmp,'b');
 const git=(cwd,args)=>{const r=spawnSync('git',args,{cwd,encoding:'utf8',env:{...process.env,GIT_AUTHOR_NAME:'Fixture',GIT_AUTHOR_EMAIL:'fixture@example.invalid',GIT_COMMITTER_NAME:'Fixture',GIT_COMMITTER_EMAIL:'fixture@example.invalid'}});assert.equal(r.status,0,r.stderr);return r.stdout.trim()};
 git(tmp,['init','--bare',remote]);git(tmp,['clone',remote,a]);
 fs.writeFileSync(path.join(a,'README'),'synthetic only');git(a,['add','README']);git(a,['commit','-m','fixture']);git(a,['push','origin','HEAD:refs/heads/pheme-sur-recovery-fixture']);git(tmp,['clone',remote,b]);
 const e={kind:'news',sourceSha:sha,mainSha:sha,historiesVerified:true,pending:false,reserved:false,elapsedMs:123,normalDeployment:'success',normalLiveExact:true,contentChanged:true};
 let attempts=0;
 const deps={currentHead:async()=>sha,dispatch:async()=>{attempts++;throw Error('ambiguous response')}};
 await assert.rejects(reserveAndDispatch(e,{...deps,store:new PhemeRecoveryLedger(a)}),/ambiguous response/);
 assert.equal(await reserveAndDispatch(e,{...deps,store:new PhemeRecoveryLedger(b)}),'already-reserved');
 assert.equal(attempts,1);
 const record=JSON.parse(git(b,['show','FETCH_HEAD:reservations/sur-recovery-reserved-'+sha+'.json']));
 assert.deepEqual(record,{sourceSha:sha,kind:'news',workflow:'deploy-pages.yml'});
});
