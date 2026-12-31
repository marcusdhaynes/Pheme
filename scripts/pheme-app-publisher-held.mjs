// Hard-disabled PHEME publisher draft; only reviewed root code changes can release.
import fs from 'node:fs';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {canonical,sha256,payload} from './pheme-sur-protocol.mjs';
import {FILES,planV2,requestFor,resultPath,materialize,stagePriorV2,appPin} from './pheme-content-v2.mjs';
import {NORMAL,normalProjection,assertNormalParity} from './pheme-v2-exact-evidence.mjs';
import {pendingRecord} from './pheme-activation-journal.mjs';
import {PhemeHistoryLedger} from './pheme-history-ledger.mjs';
import {createPhemePublicationCoordinator} from './pheme-publication-coordinator.mjs';
import {createOfficialPhemeEvidence} from './pheme-official-artifact-evidence.mjs';
import {reserveAndDispatch} from './pheme-v2-exact-evidence.mjs';
import {singleZipMember} from './pheme-official-archive.mjs';
import {strictJson} from './pheme-strict-json.mjs';
import {verifyStream,diskSpace,fetchHeaders,idleChunks} from './pheme-stream-evidence.mjs';
const PHEME_APP_ACTIVATION_RELEASED=false;
const PHEME_HISTORY_WRITER_RELEASED=false;
const mode=process.argv[2],preserveMode=['stage-prior','stage-prior-news','recover-pending','recover-pending-news','verify-recovered-normal','verify-live-and-promote'].includes(mode);
// After first production activation prior-feed preservation remains enabled even
// while all new signing/publication is disabled. These are distinct switches.
const selectedFlag=preserveMode?process.env.PHEME_SUR_V2_PRESERVE_ENABLED:process.env.PHEME_SUR_V2_ENABLED;
if(!PHEME_APP_ACTIVATION_RELEASED||selectedFlag!=='true'){console.log('PHEME app v2 publisher held; no network/history/publication access');process.exit(0)}
const require=(v,m)=>{if(!v)throw Error(m)};
const repo='marcusdhaynes/Pheme',root=path.resolve('.'),temp=path.resolve(process.env.RUNNER_TEMP||''),work=path.join(temp,'pheme-v2-held');
require(process.env.RUNNER_ENVIRONMENT==='github-hosted'&&process.env.GITHUB_REPOSITORY===repo&&process.env.GITHUB_REF==='refs/heads/main'&&process.env.GITHUB_REF_PROTECTED==='true'&&temp===process.env.RUNNER_TEMP,'exact protected PHEME runner required');
const runId=process.env.GITHUB_RUN_ID,attempt=process.env.GITHUB_RUN_ATTEMPT,build=1000000+Number(process.env.GITHUB_RUN_NUMBER);
let source=process.env.GITHUB_SHA;
require(/^[1-9][0-9]*$/.test(runId)&&/^[1-9][0-9]*$/.test(attempt)&&/^[a-f0-9]{40}$/.test(source)&&Number.isSafeInteger(build)&&build<=2147483647,'invalid run metadata');
const pin=process.env.PHEME_SUR_V2_PUBLIC_SPKI_B64,reviewedOtherPins=JSON.parse(process.env.PHEME_SUR_OTHER_PUBLIC_PINS_JSON||'null');
require(Array.isArray(reviewedOtherPins),'independently reviewed public pin exclusions required');appPin(pin,reviewedOtherPins);
const genesisApproved=process.env.PHEME_SUR_V2_GENESIS_APPROVED==='true';
const dist=path.join(root,'dist');
fs.mkdirSync(work,{recursive:true,mode:0o700});
const file=p=>{require(fs.lstatSync(p).isFile(),'regular file required');return fs.readFileSync(p)};
function git(args,{binary=false,limit=32*1024*1024}={}){
 const r=spawnSync('git',['-C',root,...args],{encoding:binary?null:'utf8',timeout:30000,maxBuffer:limit,env:{...process.env,GIT_TERMINAL_PROMPT:'0'}});
 require(r.status===0,'Git evidence command failed: '+args[0]);return binary?r.stdout:r.stdout.trim();
}
if(['stage-prior-news','recover-pending-news'].includes(mode)||mode==='reserve-fresh-normal-recovery'&&process.env.PHEME_RECOVERY_KIND==='news')source=git(['rev-parse','HEAD']);
else if(['prepare-source','freeze-request','wait-result'].includes(mode))require(['push','workflow_dispatch'].includes(process.env.GITHUB_EVENT_NAME),'ordinary main event required; never sign from scheduled news');
async function get(url,{api=false,allow404=false,max=2*1024*1024,expected=null}={}){
 const u=new URL(url);require(u.protocol==='https:'&&!u.username&&!u.password&&!u.port,'invalid fixed HTTPS evidence URL');
 const headers={'User-Agent':'somniel-pheme-held','Cache-Control':'no-cache'};
 if(api){require(u.origin==='https://api.github.com'&&u.pathname.startsWith('/repos/'+repo+'/'),'API scope');headers.Accept='application/vnd.github+json';if(process.env.GH_TOKEN)headers.Authorization='Bearer '+process.env.GH_TOKEN}
 else require(u.origin==='https://marcusdhaynes.github.io'&&u.pathname.startsWith('/Pheme/')||u.origin==='https://raw.githubusercontent.com'&&u.pathname.startsWith('/marcusdhaynes/Somniel-SUR-Signer/sur-signer-state-pheme/results/pheme/'),'public proof URL scope');
 const r=await fetchHeaders(fetch,u.href,{method:'GET',redirect:'error',headers},20000);
 if(allow404&&r.status===404){await r.body?.cancel();return {status:404,raw:null}}
 require(r.status===200,'public evidence HTTP '+r.status+' '+u.pathname);
 if(expected!==null){await verifyStream(r.body,expected.length,sha256(expected));return {status:200,verified:true}}
 let length=0,parts=[];for await(const chunk of idleChunks(r.body)){length+=chunk.length;require(length<=max,'evidence exceeds bound');parts.push(Buffer.from(chunk))}
 return {status:200,raw:Buffer.concat(parts)};
}
const api=async p=>JSON.parse((await get('https://api.github.com/repos/'+repo+p,{api:true,max:2*1024*1024})).raw);
async function artifact(id,name){
 require(/^[1-9][0-9]*$/.test(id),'artifact ID');const a=await api('/actions/artifacts/'+id);
 require(String(a.id)===id&&a.name===name&&a.expired===false&&/^sha256:[a-f0-9]{64}$/.test(a.digest)&&String(a.workflow_run?.id)===runId&&a.workflow_run?.head_sha===source,'exact artifact metadata mismatch');return a;
}
const live=async(p,allow404=false,expected=null)=>get('https://marcusdhaynes.github.io/Pheme/'+p.split('/').map(encodeURIComponent).join('/')+'?sur-verify='+source,{allow404,expected});
async function head(){
 const b=await api('/branches/main');require(b.protected===true&&b.commit?.sha===source&&git(['rev-parse','HEAD'])===source&&git(['ls-remote','--exit-code','origin','refs/heads/main']).split(/\s+/)[0]===source,'protected exact main moved');
}
function writer(){
 require(PHEME_HISTORY_WRITER_RELEASED,'PHEME history writer hard held');
 return new PhemeHistoryLedger({directory:root,publicPin:pin,reviewedOtherPins,legacyRaw:file(path.join(root,'sur/stable.json')),fixtureOnly:false,productionEnabled:true,protection:async()=>{const b=await api('/branches/sur-content-history-v2');return {protected:b.protected===true,sha:b.commit?.sha}}});
}
async function history(){
 const s=await writer().snapshot();require(!s.pending,'resolve existing pending before new qualification');
 const top=path.join(work,'history-'+s.head);if(!fs.existsSync(top))fs.mkdirSync(top,{mode:0o700});
 for(const [name,bytes] of s.files){if(!name.startsWith('feed/'))continue;const dest=path.join(top,name);fs.mkdirSync(path.dirname(dest),{recursive:true});if(fs.existsSync(dest))require(file(dest).equals(bytes),'history cache mismatch');else fs.writeFileSync(dest,bytes,{flag:'wx'});}
 return {sha:s.head,feed:path.join(top,'feed'),top};
}
function ensureSource(sha){
 require(/^[a-f0-9]{40}$/.test(sha),'invalid exact source');
 const test=spawnSync('git',['-C',root,'cat-file','-e',sha+'^{commit}'],{timeout:30000});
 if(test.status!==0)git(['fetch','--no-tags','origin',sha]);
}
function gitBlob(sha){
 const size=Number(git(['cat-file','-s',sha]));
 require(Number.isSafeInteger(size)&&size>=0&&size<=100*1024*1024,'GitHub regular-object platform limit exceeded');
 diskSpace(work,size);
 require(process.availableMemory()>=size+16*1024*1024,'insufficient runner memory for exact source object; retry on larger runner');
 const b=git(['cat-file','blob',sha],{binary:true,limit:size+65536});require(b.length===size,'exact Git object size mismatch');return b;
}
async function readSource(p,sha){
 ensureSource(sha);
 require(NORMAL.includes(p)||p==='.github/workflows/deploy-pages.yml'||p==='sur/stable.json'||/^sur\/objects\/[a-f0-9]{64}$/.test(p),'source evidence path out of scope');
 const row=git(['ls-tree',sha,'--',p]),m=row.match(/^100644 blob ([a-f0-9]{40})\t(.*)$/);
 require(m&&m[2]===p,'nonregular source blob');return gitBlob(m[1]);
}
async function readLegacy(sha){
 ensureSource(sha);const out=new Map([['sur/stable.json',await readSource('sur/stable.json',sha)]]);
 for(const row of git(['ls-tree','-r',sha,'--','sur/objects']).split('\n').filter(Boolean)){
  const m=row.match(/^100644 blob ([a-f0-9]{40})\t(sur\/objects\/[a-f0-9]{64})$/);require(m,'invalid legacy tree entry');out.set(m[2],gitBlob(m[1]));
 }
 return out;
}
function coordinator(){
 const w=writer(),adapter=createOfficialPhemeEvidence({writer:w,pin,genesisApproved,approvedWorkflowDigest:process.env.PHEME_SUR_APPROVED_WORKFLOW_SHA256,readSource,readLegacy,readToken:process.env.GH_TOKEN?async()=>process.env.GH_TOKEN:null});
 return {w,adapter,c:createPhemePublicationCoordinator({writer:w,evidence:adapter,pin,publishEnabled:process.env.PHEME_SUR_V2_ENABLED==='true'})};
}
function writeOverlay(files){
 const target=path.join(dist,'sur-v2');require(!fs.existsSync(target),'existing v2 overlay collision in fresh dist');
 const bytes=[...files.values()].reduce((n,b)=>n+b.length,0);diskSpace(dist,bytes);
 const staging=fs.mkdtempSync(path.join(dist,'.pheme-candidate-v2-'));
 try{
  for(const [p,b] of files){require(/^(?:stable\.json|objects\/[a-f0-9]{64}|releases\/[A-Za-z0-9][A-Za-z0-9._-]{0,127}\.json)$/.test(p)&&Buffer.isBuffer(b),'overlay path out of scope');const dest=path.join(staging,p);fs.mkdirSync(path.dirname(dest),{recursive:true});fs.writeFileSync(dest,b,{flag:'wx'});}
  fs.renameSync(staging,target);
 }catch(e){fs.rmSync(staging,{recursive:true,force:true});throw e;}
}
const resumeMarker=path.join(work,'resume.json'),timeoutMarker=path.join(work,'timeout.json');
function noteResume(action){if(action.action==='overlay'){const raw=Buffer.from(canonical(action.record));if(fs.existsSync(resumeMarker))require(file(resumeMarker).equals(raw),'resume marker changed');else fs.writeFileSync(resumeMarker,raw,{flag:'wx'});return true}return false;}
async function evidence({normal=false}={}){
 await head();const h=await history(),old=await live('sur/stable.json'),v2=await live('sur-v2/stable.json',true);
 const proof={sourceSha:source,headSha:source,liveSha:source,legacyLiveStatus:old.status,legacyLiveRaw:old.raw,v2LiveStatus:v2.status,v2LiveRaw:v2.raw,genesisApproved,reviewedOtherPins};
 const tree=new Map(NORMAL.map(p=>[p,file(path.join(root,p))]));
 let normalInventoryDigest=null;
 if(normal){
  const staged=new Map(NORMAL.map(p=>[p,file(path.join(dist,p))]));
  for(const [p,b] of staged)await live(p,false,b);
  assertNormalParity(tree,source,staged,staged); // streamed live bytes independently verified above
  normalInventoryDigest=sha256(Buffer.from(canonical([...staged].map(([p,b])=>({path:p,sha256:sha256(b)})))));
  // Compare all old immutable objects, not only stable pointer.
  for(const n of fs.readdirSync(path.join(root,'sur/objects'))){require(/^[a-f0-9]{64}$/.test(n),'legacy name');await live('sur/objects/'+n,false,file(path.join(root,'sur/objects',n)))}
 }
 return {h,proof,normalInventoryDigest};
}
async function prepare(createdAt){
 const e=await evidence({normal:true});
 const plan=planV2({root,legacy:path.join(root,'sur'),history:e.h.feed,pub:pin,proof:e.proof,buildNumber:build,createdAt});
 return {plan,e};
}
function output(k,v){require(typeof v==='string'&&!/[\r\n]/.test(v)&&['changed','manifest_sha256','descriptor_sha256','resume_required'].includes(k),'bad output');fs.appendFileSync(process.env.GITHUB_OUTPUT,k+'='+v+'\n')}
const requestFile=path.join(work,'request.json'),intentFile=path.join(work,'intent.json');
if(mode==='stage-prior'||mode==='stage-prior-news'){
 const {c}=coordinator(),ready=await c.prepareOverlay();
 if(noteResume(ready)){require(mode==='stage-prior','pending normal resume required before news deploy');writeOverlay(ready.files);process.exit(0)}
 const e=await evidence();stagePriorV2({history:e.h.feed,pub:pin,proof:e.proof,dist});
}else if(mode==='prepare-source'){
 const createdAt=new Date().toISOString().replace(/\.\d{3}Z$/,'Z'),{plan,e}=await prepare(createdAt);
 output('changed',String(plan.changed));if(!plan.changed)process.exit(0);
 fs.writeFileSync(intentFile,canonical({createdAt,source,historySha:e.h.sha,normalInventoryDigest:e.normalInventoryDigest}),{flag:'wx'});
 const r=spawnSync('tar',['--format=ustar','--sort=name','--owner=0','--group=0','--numeric-owner','--mtime=@0','-cf',path.join(work,'pheme-web.tar'),'-C',root,...FILES],{timeout:30000});
 require(r.status===0,'exact signed-source tar failed');
}else if(mode==='freeze-request'){
 const i=JSON.parse(file(intentFile)),{plan,e}=await prepare(i.createdAt);
 require(plan.changed&&i.source===source&&i.historySha===e.h.sha&&i.normalInventoryDigest===e.normalInventoryDigest,'prepared source/history moved');
 const artifactId=process.env.PHEME_QUALIFIED_ARTIFACT_ID;
 require(/^[1-9][0-9]*$/.test(artifactId),'qualified artifact ID');
 const a=await api('/actions/artifacts/'+artifactId);
 require(String(a.id)===artifactId&&a.name==='pheme-sur-qualified-'+runId+'-'+attempt&&a.expired===false&&/^sha256:[a-f0-9]{64}$/.test(a.digest)&&String(a.workflow_run?.id)===runId&&a.workflow_run?.head_sha===source,'qualified artifact metadata mismatch');
 const request=requestFor(plan,{repository:repo,sourceSha:source,runId,runAttempt:attempt,artifactId,artifactDigest:a.digest});
 fs.writeFileSync(requestFile,canonical(request),{flag:'wx'});
}else if(mode==='wait-result'){
 const q=JSON.parse(file(requestFile)),{plan,e}=await prepare(q.created_at);
 require(plan.changed&&q.source_sha===source&&q.run_id===runId&&q.run_attempt===attempt&&q.descriptor_sha256===sha256(payload(plan.manifest)),'request no longer current');
 const deadline=Date.now()+15*60000;
 let raw=null;
 while(Date.now()<deadline){const r=await get(resultPath(q),{allow404:true,max:256*1024});if(r.status===200){raw=r.raw;break}await new Promise(resolve=>setTimeout(resolve,10000))}
 if(!raw){await head();fs.writeFileSync(timeoutMarker,canonical({sourceSha:source,runId,runAttempt:attempt,reason:'CENTRAL_RESULT_TIMEOUT',descriptorSha256:q.descriptor_sha256}),{flag:'wx'});throw Error('CENTRAL_RESULT_TIMEOUT')}
 await head();const h=await history();require(h.sha===e.h.sha,'history moved during signing wait');
 const candidate=path.join(work,'candidate-overlay');materialize(plan,raw,candidate);
 const pagesId=process.env.PHEME_NORMAL_PAGES_ARTIFACT_ID,requestId=process.env.PHEME_REQUEST_ARTIFACT_ID;
 const pages=await artifact(pagesId,'github-pages-'+runId+'-'+attempt),req=await artifact(requestId,'pheme-sur-request-'+runId+'-'+attempt);
 const workflowDigest='sha256:'+sha256(file(path.join(root,'.github/workflows/deploy-pages.yml')));require(workflowDigest===process.env.PHEME_SUR_APPROVED_WORKFLOW_SHA256,'independently approved app workflow digest mismatch');
 fs.writeFileSync(path.join(work,'signed-result.json'),raw,{flag:'wx'});
 fs.writeFileSync(path.join(work,'pending-preview.json'),canonical(pendingRecord({request:q,raw,pin,priorRaw:e.proof.v2LiveRaw,legacyRaw:e.proof.legacyLiveRaw,historySha:e.h.sha,normalInventoryDigest:e.normalInventoryDigest,pagesArtifactId:pagesId,pagesArtifactDigest:pages.digest,requestArtifactId:requestId,requestArtifactDigest:req.digest,workflowDigest})),{flag:'wx'});
 output('manifest_sha256',sha256(raw));output('descriptor_sha256',q.descriptor_sha256);
}else if(mode==='persist-pending-and-stage-overlay'){
 const q=strictJson(file(requestFile)),{plan,e}=await prepare(q.created_at);
 require(q.source_sha===source&&q.run_id===runId&&q.run_attempt===attempt&&q.descriptor_sha256===sha256(payload(plan.manifest)),'exact request no longer current');
 const raw=(await get(resultPath(q),{max:256*1024})).raw;require(sha256(raw)===process.env.PHEME_EXPECTED_MANIFEST_SHA256,'central result changed since waiting job');
 const pagesId=process.env.PHEME_NORMAL_PAGES_ARTIFACT_ID,requestId=process.env.PHEME_REQUEST_ARTIFACT_ID;
 const pages=await artifact(pagesId,'github-pages-'+runId+'-'+attempt),req=await artifact(requestId,'pheme-sur-request-'+runId+'-'+attempt);
 const workflowDigest='sha256:'+sha256(file(path.join(root,'.github/workflows/deploy-pages.yml')));require(workflowDigest===process.env.PHEME_SUR_APPROVED_WORKFLOW_SHA256,'approved workflow changed');
 const record=pendingRecord({request:q,raw,pin,priorRaw:e.proof.v2LiveRaw,legacyRaw:e.proof.legacyLiveRaw,historySha:e.h.sha,normalInventoryDigest:e.normalInventoryDigest,pagesArtifactId:pagesId,pagesArtifactDigest:pages.digest,requestArtifactId:requestId,requestArtifactDigest:req.digest,workflowDigest});
 const {c}=coordinator(),ready=await c.begin({record,request:q,raw,objects:plan.objects});
 require(ready.action==='overlay','exact durable pending overlay not eligible');writeOverlay(ready.files);
}else if(mode==='verify-live-and-promote'||mode==='verify-recovered-normal'){
 if(mode==='verify-recovered-normal'&&!fs.existsSync(resumeMarker))process.exit(0);
 const {c,w}=coordinator(),done=await c.finish();require(done.action==='promoted'||done.action==='preserve','public candidate not fully verified; pending retained');
 const s=await w.snapshot(),expected=mode==='verify-recovered-normal'?strictJson(file(resumeMarker)).manifestSha256:process.env.PHEME_EXPECTED_MANIFEST_SHA256;
 require(s.stable&&sha256(s.stable)===expected&&!s.pending,'stable history/public result mismatch');
}else if(mode==='recover-pending'||mode==='recover-pending-news'){
 const {c}=coordinator(),ready=await c.prepareOverlay();output('resume_required',String(noteResume(ready)));
}else if(mode==='reserve-fresh-normal-recovery'){
 const {w,adapter,c}=coordinator();await head();
 const existing=await w.snapshot();
 const dispatch=async({workflow,ref})=>{
  require(workflow==='deploy-pages.yml'&&ref==='main'&&typeof process.env.GH_TOKEN==='string'&&process.env.GH_TOKEN.length>=20,'scoped same-repo dispatch unavailable');
  await head();const r=await fetch('https://api.github.com/repos/'+repo+'/actions/workflows/deploy-pages.yml/dispatches',{method:'POST',redirect:'error',headers:{Accept:'application/vnd.github+json','Content-Type':'application/json',Authorization:'Bearer '+process.env.GH_TOKEN},body:JSON.stringify({ref:'main'}),signal:AbortSignal.timeout(15000)});
  require(r.status===204,'fresh ordinary dispatch response ambiguous; reservation remains');
 };
 if(existing.pending){
  const ready=await c.prepareOverlay();if(ready.action!=='overlay')process.exit(0);
  const s=await w.snapshot(),proof=await adapter.pendingProof({snapshot:s,overlay:await w.overlay()});
  if(await w.reservePendingResume({record:ready.record,proof})){await dispatch({workflow:'deploy-pages.yml',ref:'main'});console.log('One pending resume normal dispatch requested; known signature reused');}
  process.exit(0);
 }
 const normal=normalProjection(new Map(NORMAL.map(p=>[p,file(path.join(root,p))])),source);
 for(const [p,b] of normal)await live(p,false,b);
 for(const [p,b] of await readLegacy(source))await live(p,false,b);
 for(const [p,b] of existing.files)if(p.startsWith('feed/'))await live('sur-v2/'+p.slice(5),false,b);
 if(!existing.stable)require(genesisApproved&&(await live('sur-v2/stable.json',true)).status===404,'genesis not approved');
 const changed=!existing.stableManifest||existing.stableManifest.files.some(f=>sha256(file(path.join(root,f.path)))!==f.sha256);
 if(!changed)process.exit(0);
 require((await api('/pages/deployments/'+source)).status==='succeed','exact normal Pages deployment not successful');
 let proof={kind:process.env.PHEME_RECOVERY_KIND,sourceSha:source,mainSha:source,historiesVerified:true,pending:false,reserved:false,elapsedMs:0,normalDeployment:'success',normalLiveExact:true,contentChanged:true};
 if(proof.kind==='timeout'){
  const run=await api('/actions/runs/'+runId+'/attempts/'+attempt);
  require(String(run.id)===runId&&String(run.run_attempt)===attempt&&run.head_sha===source&&run.path==='.github/workflows/deploy-pages.yml'&&['push','workflow_dispatch'].includes(run.event),'timeout source run mismatch');
  const latest=await api('/actions/runs/'+runId);require(String(latest.run_attempt)===attempt&&latest.head_sha===source,'stale timeout attempt');
  const jobs=await api('/actions/runs/'+runId+'/attempts/'+attempt+'/jobs?per_page=100');require(jobs.total_count===jobs.jobs.length&&jobs.jobs.length<=100,'timeout jobs ambiguous');
  const original=jobs.jobs.filter(j=>j.name==='Test and deploy PHEME');require(original.length===1&&original[0].status==='completed'&&original[0].conclusion==='failure','ordinary failed job unavailable');
  const step=original[0].steps.filter(s=>s.name==='Read immutable signed result from protected central pull authority');require(step.length===1&&step[0].status==='completed'&&step[0].conclusion==='failure','not an exact central wait failure');
  const markStep=original[0].steps.find(s=>s.name==='Upload immutable central timeout evidence');require(markStep?.status==='completed'&&markStep.conclusion==='success','timeout evidence upload missing');
  const list=await api('/actions/runs/'+runId+'/artifacts?per_page=100');require(list.total_count===list.artifacts.length&&list.artifacts.length<=100,'timeout artifacts ambiguous');
  const a=list.artifacts.filter(a=>a.name==='pheme-sur-timeout-'+runId+'-'+attempt&&!a.expired);require(a.length===1,'timeout artifact not unique');
  const item=await artifact(String(a[0].id),a[0].name);require(item.digest===a[0].digest&&Date.parse(item.created_at)>=Date.parse(markStep.started_at)&&Date.parse(item.created_at)<=Date.parse(markStep.completed_at),'timeout artifact provenance mismatch');
  let response=await fetch('https://api.github.com/repos/'+repo+'/actions/artifacts/'+String(item.id)+'/zip',{method:'GET',redirect:'manual',headers:{Accept:'application/vnd.github+json',Authorization:'Bearer '+process.env.GH_TOKEN},signal:AbortSignal.timeout(15000)});
  if([301,302,303,307,308].includes(response.status)){const u=new URL(response.headers.get('location'));require(u.protocol==='https:'&&!u.username&&!u.password&&!u.port&&(/^[a-z0-9-]+\.blob\.core\.windows\.net$/.test(u.hostname)||/^[a-z0-9-]+\.actions\.githubusercontent\.com$/.test(u.hostname)||/^[a-z0-9-]+\.actions\.github\.com$/.test(u.hostname)),'timeout artifact redirect invalid');await response.body?.cancel();response=await fetch(u.href,{method:'GET',redirect:'error',signal:AbortSignal.timeout(15000)});}
  require(response.status===200,'timeout archive unavailable');let size=0,parts=[];for await(const p of response.body){size+=p.length;require(size<=32768,'timeout archive size');parts.push(Buffer.from(p))}const bytes=Buffer.concat(parts);require('sha256:'+sha256(bytes)===item.digest,'timeout digest mismatch');
  const marker=strictJson(singleZipMember(bytes,'timeout.json'));require(marker.sourceSha===source&&marker.runId===runId&&marker.runAttempt===attempt&&marker.reason==='CENTRAL_RESULT_TIMEOUT'&&/^[a-f0-9]{64}$/.test(marker.descriptorSha256),'timeout marker mismatch');
  proof={...proof,elapsedMs:Date.now()-Date.parse(run.run_started_at),workflowPath:run.path,failedStep:step[0].name,failedReason:marker.reason,runHead:run.head_sha};
 }else{
  require(proof.kind==='news','unknown recovery kind');
  const n=await api('/actions/runs/'+runId+'/attempts/'+attempt),latest=await api('/actions/runs/'+runId);
  for(const r of [n,latest])require(String(r.id)===runId&&String(r.run_attempt)===attempt&&String(r.repository?.id)==='1439118369'&&String(r.head_repository?.id)==='1439118369'&&r.head_branch==='main'&&r.path==='.github/workflows/news-refresh.yml'&&['schedule','push','workflow_dispatch'].includes(r.event),'wrong current news dispatch provenance');
  const jobs=await api('/actions/runs/'+runId+'/attempts/'+attempt+'/jobs?per_page=100');require(jobs.total_count===jobs.jobs.length&&jobs.jobs.length<=100,'news jobs ambiguous');
  const intake=jobs.jobs.filter(j=>j.name==='intake');require(intake.length===1&&intake[0].status==='completed'&&intake[0].conclusion==='success'&&intake[0].steps.some(s=>s.name==='Publish the refreshed edition directly'&&s.status==='completed'&&s.conclusion==='success'),'news actual normal deployment not complete');
  // The scheduler may have committed/rebased news. Its event head is never
  // signing evidence. Only actual current post-rebase main and live bytes
  // already verified above authorize a fresh ordinary workflow dispatch.
  proof={...proof,elapsedMs:Date.now()-Date.parse(n.run_started_at)};
 }
 const result=await reserveAndDispatch(proof,{store:w,currentHead:async()=>{const b=await api('/branches/main');require(b.protected===true,'main unprotected');return b.commit.sha},dispatch});console.log('PHEME recovery decision '+result);
}else throw Error('unknown held publisher mode');
