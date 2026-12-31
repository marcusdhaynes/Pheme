// App-side independent exact official GitHub evidence. No credential writes
// or deploy calls. All public/API destinations are fixed; injected fetch is
// only for disposable fixtures.
import {assert} from './pheme-official-archive.mjs';
import fs from 'node:fs';
import path from 'node:path';
import {spoolVerified,verifyStream,unzipVerifiedMember,verifyTarInventory,tarBudget,withEvidenceDirectory,fetchHeaders,idleChunks} from './pheme-stream-evidence.mjs';
import {strictJson} from './pheme-strict-json.mjs';
import {canonical,sha256,payload,verify,PINNED_B64,KEY_ID as LEGACY_KEY} from './pheme-sur-protocol.mjs';
import {FILES} from './pheme-content-v2.mjs';
import {NORMAL,normalProjection} from './pheme-v2-exact-evidence.mjs';
import {signedCandidate} from './pheme-activation-journal.mjs';
const API='https://api.github.com/repos/marcusdhaynes/Pheme',WEB='https://marcusdhaynes.github.io/Pheme/',RID='1439118369',OID='16930129',REPO='marcusdhaynes/Pheme';
const JSON_MAX=2*1024*1024;
const SHA=/^[a-f0-9]{40}$/,ID=/^[1-9][0-9]{0,19}$/,DIGEST=/^sha256:[a-f0-9]{64}$/;
const time=t=>{const v=Date.parse(t);assert(Number.isFinite(v),'invalid timestamp');return v};
const safe=p=>typeof p==='string'&&p.length<=512&&!p.startsWith('/')&&!p.includes('\\')&&!/[\x00-\x1f]/.test(p)&&p.split('/').every(v=>v&&!v.startsWith('.'));
async function bytes(r,max){let n=0,parts=[];for await(const b of idleChunks(r.body)){n+=b.length;assert(n<=max,'official evidence size exceeds bound');parts.push(Buffer.from(b))}return Buffer.concat(parts)}
export function createOfficialPhemeEvidence({fetchImpl=fetch,readToken=null,readSource,readLegacy,writer,pin,genesisApproved=false,approvedWorkflowDigest}){
 assert(typeof readSource==='function'&&typeof readLegacy==='function'&&writer&&DIGEST.test(approvedWorkflowDigest),'independent source/history/workflow policy required');
 const headers={Accept:'application/vnd.github+json','X-GitHub-Api-Version':'2022-11-28','User-Agent':'pheme-official-proof'};
 async function api(route){
  assert(route===''||typeof route==='string'&&route.startsWith('/')&&!route.startsWith('//'),'fixed API route');
  const request=token=>fetchHeaders(fetchImpl,API+route,{method:'GET',redirect:'manual',headers:{...headers,...(token?{Authorization:'Bearer '+token}:{})}},20000);
  let r=await request(null);
  if([401,403,404].includes(r.status)&&readToken){await r.body?.cancel();const token=await readToken();assert(typeof token==='string'&&token.length>=20&&!/[\r\n]/.test(token),'invalid repository read token');r=await request(token)}
  return r;
 }
 async function json(route){const r=await api(route);assert(r.status===200,'official API unavailable '+route);return strictJson(await bytes(r,JSON_MAX))}
 async function archive(item,destination){
  let r=await api('/actions/artifacts/'+String(item.id)+'/zip');
  if([301,302,303,307,308].includes(r.status)){
   const loc=r.headers.get('location');assert(typeof loc==='string'&&loc.length<=8192,'artifact redirect missing');const u=new URL(loc);
   assert(u.protocol==='https:'&&!u.username&&!u.password&&!u.port&&(/^[a-z0-9-]+\.blob\.core\.windows\.net$/.test(u.hostname)||/^[a-z0-9-]+\.actions\.githubusercontent\.com$/.test(u.hostname)||/^[a-z0-9-]+\.actions\.github\.com$/.test(u.hostname)),'artifact redirect scope');
   await r.body?.cancel();r=await fetchHeaders(fetchImpl,u.href,{method:'GET',redirect:'error',headers:{'User-Agent':'pheme-official-proof'}},20000);
  }
  assert(r.status===200,'artifact unavailable');await spoolVerified(r.body,destination,item.size_in_bytes,item.digest.slice(7));return destination;
 }
 async function publicResponse(p,source){
  assert(safe(p)&&SHA.test(source),'public proof path');
  const u=new URL(p.split('/').map(encodeURIComponent).join('/'),WEB);assert(u.origin==='https://marcusdhaynes.github.io'&&u.pathname.startsWith('/Pheme/'),'public origin scope');
  u.searchParams.set('sur-verify',source);
  const r=await fetchHeaders(fetchImpl,u.href,{method:'GET',redirect:'error',headers:{'User-Agent':'pheme-official-proof','Cache-Control':'no-cache'}},20000);
  if(r.status===404){await r.body?.cancel();return r}
  assert(r.status===200,'public file unavailable '+p);return r;
 }
 async function publicFile(p,source){const r=await publicResponse(p,source);return {status:r.status,raw:r.status===200?await bytes(r,JSON_MAX):null}}
 async function liveMap(expected,source){
  for(const [p,b] of expected){const r=await publicResponse(p,source);if(r.status!==200)return false;try{await verifyStream(r.body,b.length,sha256(b))}catch{return false}}return true;
 }
 async function main(){const q=await json('/branches/main');assert(q.protected===true&&SHA.test(q.commit?.sha),'PHEME main unprotected');return q.commit.sha}
 async function workflowSource(source,expectedDigest=approvedWorkflowDigest){
  const b=await readSource('.github/workflows/deploy-pages.yml',source);assert(Buffer.isBuffer(b)&&'sha256:'+sha256(b)===expectedDigest,'unapproved ordinary workflow source');
  const tree=new Map();for(const p of NORMAL){const bytes=await readSource(p,source);assert(Buffer.isBuffer(bytes),'missing source '+p);tree.set(p,bytes)}
  return tree;
 }
 async function legacyMap(source){
  const map=await readLegacy(source),raw=map.get('sur/stable.json');
  assert(raw&&sha256(raw)==='107a851043e8bfc5c3958ea0cb957476f57eabc67a29d00827fffcb3a9422532'&&verify(strictJson(raw),{[LEGACY_KEY]:PINNED_B64}),'legacy pointer changed');
  const m=strictJson(raw);for(const f of m.files){const b=map.get('sur/objects/'+f.sha256);assert(b?.length===f.sizeBytes&&sha256(b)===f.sha256,'legacy missing object')}
  for(const [p,b] of map)if(p!=='sur/stable.json')assert(/^sur\/objects\/[a-f0-9]{64}$/.test(p)&&sha256(b)===p.slice(12),'legacy scope');
  return map;
 }
 const priorMap=s=>new Map([...s.files].filter(([p])=>p.startsWith('feed/')).map(([p,b])=>['sur-v2/'+p.slice(5),b]));
 const digestNormal=m=>sha256(Buffer.from(canonical([...m].map(([p,b])=>({path:p,sha256:sha256(b)})))));
 async function runMetadata(record){
  const a=await json('/actions/runs/'+record.runId),b=await json('/actions/runs/'+record.runId+'/attempts/'+record.runAttempt);
  for(const r of [a,b])assert(String(r.id)===record.runId&&String(r.run_attempt)===record.runAttempt&&String(r.repository?.id)===RID&&String(r.head_repository?.id)===RID&&r.head_sha===record.sourceSha&&r.head_branch==='main'&&['push','workflow_dispatch'].includes(r.event)&&r.path==='.github/workflows/deploy-pages.yml'&&r.status==='in_progress','exact ordinary publication run/attempt mismatch');
  const result=await json('/actions/runs/'+record.runId+'/attempts/'+record.runAttempt+'/jobs?per_page=100');
  assert(Array.isArray(result.jobs)&&result.total_count===result.jobs.length&&result.jobs.length<=100,'jobs ambiguous');
  const jobs=result.jobs.filter(j=>j.name==='Test and deploy PHEME');assert(jobs.length===1,'ordinary job mismatch');const job=jobs[0];
  assert(job.status==='completed'&&job.conclusion==='success'&&job.head_sha===record.sourceSha&&String(job.run_id)===record.runId,'ordinary job not successfully complete');
  const names=['Check out PHEME','Confirm exact event checkout','Validate JavaScript','Stage static app','Upload PHEME site','Check that this edition is still current','Publish live edition','Confirm exact normal public bytes','Upload qualified PHEME static source','Publish immutable SUR signing request','Read immutable signed result from protected central pull authority'];
  let last=-1;
  for(const name of names){const found=job.steps.filter(s=>s.name===name);assert(found.length===1&&found[0].status==='completed'&&found[0].conclusion==='success'&&job.steps.indexOf(found[0])>last,'ordinary step failed/out of order '+name);last=job.steps.indexOf(found[0])}
  return {run:b,job};
 }
 async function officialArchives(record,request,expectedNormal,expectedSource){
  const {run,job}=await runMetadata(record),list=await json('/actions/runs/'+record.runId+'/artifacts?per_page=100');
  assert(Array.isArray(list.artifacts)&&list.total_count===list.artifacts.length&&list.artifacts.length<=100,'artifacts ambiguous');
  async function select(name,id,digest,stepName,member,expected=null){
   assert(ID.test(id)&&DIGEST.test(digest),'artifact identity format');
   const rows=list.artifacts.filter(a=>a.name===name&&!a.expired);
   assert(rows.length===1&&String(rows[0].id)===id&&rows[0].digest===digest,'exact listed artifact mismatch');
   const a=await json('/actions/artifacts/'+id),s=job.steps.find(s=>s.name===stepName);
   assert(String(a.id)===id&&a.name===name&&a.expired===false&&a.digest===digest&&Number.isSafeInteger(a.size_in_bytes)&&a.size_in_bytes>0&&String(a.workflow_run?.id)===record.runId&&a.workflow_run?.head_sha===record.sourceSha&&String(a.workflow_run?.repository_id)===RID&&String(a.workflow_run?.head_repository_id)===RID,'artifact origin/digest mismatch');
   assert(time(a.created_at)>=time(run.run_started_at)&&time(a.created_at)>=time(s.started_at)&&time(a.created_at)<=time(s.completed_at),'artifact outside exact step window');
   return withEvidenceDirectory(async dir=>{
    const zip=path.join(dir,"artifact.zip"),out=path.join(dir,"member");
    await archive(a,zip);await unzipVerifiedMember(zip,out,member,expected?tarBudget(expected):JSON_MAX);
    if(expected){verifyTarInventory(out,expected);return true}
    return fs.readFileSync(out);
   });
  }
  const suffix=record.runId+'-'+record.runAttempt;
  assert(new Set([record.requestArtifactId,record.qualifiedArtifactId,record.pagesArtifactId]).size===3,'artifact IDs not independent');
  await select('github-pages-'+suffix,record.pagesArtifactId,record.pagesArtifactDigest,'Upload PHEME site','artifact.tar',expectedNormal);
  await select('pheme-sur-qualified-'+suffix,record.qualifiedArtifactId,record.qualifiedArtifactDigest,'Upload qualified PHEME static source','pheme-web.tar',expectedSource);
  const q=strictJson(await select('pheme-sur-request-'+suffix,record.requestArtifactId,record.requestArtifactDigest,'Publish immutable SUR signing request','request.json'));
  assert(canonical(q)===canonical(request),'immutable request bytes differ');
  return {event:run.event};
 }
 return {
  async qualifiedProof({record:r,request,raw,objects}){
   const identity=await json('');assert(String(identity.id)===RID&&String(identity.owner?.id)===OID&&identity.full_name===REPO&&identity.private===false,'PHEME repo identity');
   assert(await main()===r.sourceSha,'current main changed');const tree=await workflowSource(r.sourceSha);assert(r.workflowDigest===approvedWorkflowDigest,'record workflow digest mismatch');
   const h=await writer.snapshot();assert(h.head===r.baseHistorySha&&!h.pending,'history changed or pending');
   const old=await legacyMap(r.sourceSha),prior=priorMap(h),normal=normalProjection(tree,r.sourceSha),expected=new Map([...normal,...old,...prior]);
   const a=await officialArchives(r,request,expected,new Map(FILES.map(p=>[p,tree.get(p)])));
   assert((await json('/pages/deployments/'+r.sourceSha)).status==='succeed','normal Pages deployment not successful');
   assert(await liveMap(expected,r.sourceSha),'normal/legacy/prior live bytes differ');
   if(!h.stable)assert(genesisApproved&&(await publicFile('sur-v2/stable.json',r.sourceSha)).status===404,'unauthorized genesis/nonempty public v2');
   const m=signedCandidate(raw,pin);assert(sha256(raw)===r.manifestSha256&&sha256(payload(m))===r.descriptorSha256,'signed result bytes mismatch');
   for(const f of m.files){const b=objects.get(f.sha256);assert(b?.length===f.sizeBytes&&sha256(b)===f.sha256,'candidate object mismatch')}
   assert(await main()===r.sourceSha&&(await writer.snapshot()).head===h.head,'source/history moved during live proof');
   return {repository:REPO,repositoryId:RID,ownerId:OID,appId:'pheme',protectedMain:true,protectedHistory:true,sourceSha:r.sourceSha,mainSha:r.sourceSha,historySha:h.head,workflowPath:'.github/workflows/deploy-pages.yml',workflowDigest:approvedWorkflowDigest,event:a.event,runId:r.runId,runAttempt:r.runAttempt,latestAttempt:r.runAttempt,ordinaryQualified:true,requestArtifactId:r.requestArtifactId,requestArtifactDigest:r.requestArtifactDigest,qualifiedArtifactId:r.qualifiedArtifactId,qualifiedArtifactDigest:r.qualifiedArtifactDigest,pagesArtifactId:r.pagesArtifactId,pagesArtifactDigest:r.pagesArtifactDigest,requestDescriptorSha256:r.descriptorSha256,signedResultSha256:r.manifestSha256,normalLiveSourceSha:r.sourceSha,normalInventoryDigest:digestNormal(normal),fullNormalParity:true,legacyLiveSha256:sha256(old.get('sur/stable.json')),legacyLiveObjectsVerified:true,priorLiveStatus:h.stable?200:404,priorStableSha256:h.stable?sha256(h.stable):null,priorLiveObjectsVerified:!!h.stable,genesisApproved};
  },
  async pendingProof({snapshot,overlay}){
   const r=overlay.record;assert(snapshot.pending&&canonical(snapshot.pending)===canonical(r),'pending record changed');
   assert((await writer.snapshot()).head===snapshot.head,'pending history moved');
   await main();const tree=await workflowSource(r.sourceSha,r.workflowDigest),normal=normalProjection(tree,r.sourceSha),old=await legacyMap(r.sourceSha),prior=priorMap(snapshot),candidate=new Map([...overlay.files].map(([p,b])=>['sur-v2/'+p,b]));
   assert(await liveMap(old,r.sourceSha),'legacy public bytes mismatch');
   const normalOK=await liveMap(normal,r.sourceSha),live=await publicFile('sur-v2/stable.json',r.sourceSha),hash=live.raw?sha256(live.raw):null;
   const candidateOK=hash===r.manifestSha256&&await liveMap(candidate,r.sourceSha),priorOK=hash===r.priorStableSha256&&hash!==null&&await liveMap(prior,r.sourceSha);
   assert((await writer.snapshot()).head===snapshot.head,'pending history moved during read');
   return {historyProtected:true,historySha:snapshot.head,exactJournal:true,immutableCandidateVerified:true,legacyLiveSha256:sha256(old.get('sur/stable.json')),liveStatus:live.status,liveStableSha256:hash,priorLiveObjectsVerified:priorOK,candidateLiveObjectsVerified:candidateOK,normalLiveSourceSha:normalOK?r.sourceSha:null,normalInventoryDigest:normalOK?digestNormal(normal):null,mainSha:await main()};
  }
 };
}
