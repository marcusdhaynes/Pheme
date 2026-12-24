// Hard-disabled PHEME publisher draft; only reviewed root code changes can release.
import fs from 'node:fs';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {canonical,sha256,payload} from './pheme-sur-protocol.mjs';
import {FILES,planV2,requestFor,resultPath,materialize,stagePriorV2,appPin} from './pheme-content-v2.mjs';
import {NORMAL,normalProjection,assertNormalParity} from './pheme-v2-exact-evidence.mjs';
import {pendingRecord} from './pheme-activation-journal.mjs';
const PHEME_APP_ACTIVATION_RELEASED=false;
const PHEME_HISTORY_WRITER_RELEASED=false;
const mode=process.argv[2],preserveMode=['stage-prior','stage-prior-news','recover-pending'].includes(mode);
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
if(mode==='stage-prior-news')source=git(['rev-parse','HEAD']);
else if(['prepare-source','freeze-request','wait-result'].includes(mode))require(['push','workflow_dispatch'].includes(process.env.GITHUB_EVENT_NAME),'ordinary main event required; never sign from scheduled news');
async function get(url,{api=false,allow404=false,max=25*1024*1024}={}){
 const u=new URL(url);require(u.protocol==='https:'&&!u.username&&!u.password&&!u.port,'invalid fixed HTTPS evidence URL');
 const headers={'User-Agent':'somniel-pheme-held','Cache-Control':'no-cache'};
 if(api){require(u.origin==='https://api.github.com'&&u.pathname.startsWith('/repos/'+repo+'/'),'API scope');headers.Accept='application/vnd.github+json';if(process.env.GH_TOKEN)headers.Authorization='Bearer '+process.env.GH_TOKEN}
 else require(u.origin==='https://marcusdhaynes.github.io'&&u.pathname.startsWith('/Pheme/')||u.origin==='https://raw.githubusercontent.com'&&u.pathname.startsWith('/marcusdhaynes/Somniel-SUR-Signer/sur-signer-state-pheme/results/pheme/'),'public proof URL scope');
 const r=await fetch(u.href,{method:'GET',redirect:'error',headers,signal:AbortSignal.timeout(30000)});
 if(allow404&&r.status===404){await r.body?.cancel();return {status:404,raw:null}}
 require(r.status===200,'public evidence HTTP '+r.status+' '+u.pathname);
 let length=0,parts=[];for await(const chunk of r.body){length+=chunk.length;require(length<=max,'evidence exceeds bound');parts.push(Buffer.from(chunk))}
 return {status:200,raw:Buffer.concat(parts)};
}
const api=async p=>JSON.parse((await get('https://api.github.com/repos/'+repo+p,{api:true,max:2*1024*1024})).raw);
async function artifact(id,name){
 require(/^[1-9][0-9]*$/.test(id),'artifact ID');const a=await api('/actions/artifacts/'+id);
 require(String(a.id)===id&&a.name===name&&a.expired===false&&/^sha256:[a-f0-9]{64}$/.test(a.digest)&&String(a.workflow_run?.id)===runId&&a.workflow_run?.head_sha===source,'exact artifact metadata mismatch');return a;
}
const live=async(p,allow404=false)=>get('https://marcusdhaynes.github.io/Pheme/'+p.split('/').map(encodeURIComponent).join('/')+'?sur-verify='+source,{allow404});
async function head(){
 const b=await api('/branches/main');require(b.protected===true&&b.commit?.sha===source&&git(['rev-parse','HEAD'])===source&&git(['ls-remote','--exit-code','origin','refs/heads/main']).split(/\s+/)[0]===source,'protected exact main moved');
}
async function history(){
 const b=await api('/branches/sur-content-history-v2');require(b.protected===true&&/^[a-f0-9]{40}$/.test(b.commit?.sha),'protected history missing');
 const sha=b.commit.sha;git(['fetch','--no-tags','origin','refs/heads/sur-content-history-v2']);require(git(['rev-parse','FETCH_HEAD'])===sha,'history changed');
 const top=path.join(work,'history-'+sha);if(!fs.existsSync(top))fs.mkdirSync(top,{mode:0o700});
 const list=git(['ls-tree','-r',sha]).split('\n').filter(Boolean);
 require(list.length<=4096,'history inventory bound');
 for(const row of list){
  const match=row.match(/^100644 blob ([a-f0-9]{40})\t(.*)$/);require(match,'nonregular history entry');
  const [_,oid,name]=match;require(/^(?:README\.md|state\.json|pending\.json|journal\/[A-Za-z0-9._-]+\.json|feed\/(?:stable\.json|objects\/[a-f0-9]{64}|releases\/[A-Za-z0-9._-]+\.json))$/.test(name),'unexpected history path');
  const bytes=git(['cat-file','blob',oid],{binary:true,limit:25*1024*1024}),dest=path.join(top,name);
  fs.mkdirSync(path.dirname(dest),{recursive:true});if(fs.existsSync(dest))require(file(dest).equals(bytes),'history cache mismatch');else fs.writeFileSync(dest,bytes,{flag:'wx'});
 }
 require(!fs.existsSync(path.join(top,'pending.json')),'pending history requires separately verified recovery');
 return {sha,feed:path.join(top,'feed'),top};
}
async function evidence({normal=false}={}){
 await head();const h=await history(),old=await live('sur/stable.json'),v2=await live('sur-v2/stable.json',true);
 const proof={sourceSha:source,headSha:source,liveSha:source,legacyLiveStatus:old.status,legacyLiveRaw:old.raw,v2LiveStatus:v2.status,v2LiveRaw:v2.raw,genesisApproved,reviewedOtherPins};
 const tree=new Map(NORMAL.map(p=>[p,file(path.join(root,p))]));
 let normalInventoryDigest=null;
 if(normal){
  const staged=new Map(NORMAL.map(p=>[p,file(path.join(dist,p))])),actual=new Map();
  for(const p of NORMAL)actual.set(p,(await live(p)).raw);
  assertNormalParity(tree,source,staged,actual);
  normalInventoryDigest=sha256(Buffer.from(canonical([...actual].map(([p,b])=>({path:p,sha256:sha256(b)})))));
  // Compare all old immutable objects, not only stable pointer.
  for(const n of fs.readdirSync(path.join(root,'sur/objects'))){require(/^[a-f0-9]{64}$/.test(n),'legacy name');require((await live('sur/objects/'+n)).raw.equals(file(path.join(root,'sur/objects',n))),'legacy live object mismatch')}
 }
 return {h,proof,normalInventoryDigest};
}
async function prepare(createdAt){
 const e=await evidence({normal:true});
 const plan=planV2({root,legacy:path.join(root,'sur'),history:e.h.feed,pub:pin,proof:e.proof,buildNumber:build,createdAt});
 return {plan,e};
}
function output(k,v){require(typeof v==='string'&&!/[\r\n]/.test(v)&&['changed','manifest_sha256','descriptor_sha256'].includes(k),'bad output');fs.appendFileSync(process.env.GITHUB_OUTPUT,k+'='+v+'\n')}
const requestFile=path.join(work,'request.json'),intentFile=path.join(work,'intent.json');
if(mode==='stage-prior'||mode==='stage-prior-news'){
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
 require(raw,'CENTRAL_RESULT_TIMEOUT');
 await head();const h=await history();require(h.sha===e.h.sha,'history moved during signing wait');
 const candidate=path.join(work,'candidate-overlay');materialize(plan,raw,candidate);
 const pagesId=process.env.PHEME_NORMAL_PAGES_ARTIFACT_ID,requestId=process.env.PHEME_REQUEST_ARTIFACT_ID;
 const pages=await artifact(pagesId,'github-pages-'+runId+'-'+attempt),req=await artifact(requestId,'pheme-sur-request-'+runId+'-'+attempt);
 const workflowDigest='sha256:'+sha256(file(path.join(root,'.github/workflows/deploy-pages.yml')));require(workflowDigest===process.env.PHEME_SUR_APPROVED_WORKFLOW_SHA256,'independently approved app workflow digest mismatch');
 fs.writeFileSync(path.join(work,'signed-result.json'),raw,{flag:'wx'});
 fs.writeFileSync(path.join(work,'pending-preview.json'),canonical(pendingRecord({request:q,raw,pin,priorRaw:e.proof.v2LiveRaw,legacyRaw:e.proof.legacyLiveRaw,historySha:e.h.sha,normalInventoryDigest:e.normalInventoryDigest,pagesArtifactId:pagesId,pagesArtifactDigest:pages.digest,requestArtifactId:requestId,requestArtifactDigest:req.digest,workflowDigest})),{flag:'wx'});
 output('manifest_sha256',sha256(raw));output('descriptor_sha256',q.descriptor_sha256);
}else if(['persist-pending-and-stage-overlay','verify-live-and-promote','recover-pending','reserve-fresh-normal-recovery'].includes(mode)){
 // The exact protected Git CAS writer and recovery dispatch remain deliberately
 // unreleased. Review journal decisions + real branch controls before wiring.
 require(PHEME_HISTORY_WRITER_RELEASED,'PHEME history/overlay writer hard held; no publication');
 throw Error('PHEME protected writer integration requires separate reviewed implementation');
}else throw Error('unknown held publisher mode');
