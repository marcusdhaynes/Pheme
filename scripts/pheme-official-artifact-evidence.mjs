// App-side independent exact official GitHub evidence. No credential writes
// or deploy calls. All public/API destinations are fixed; injected fetch is
// only for disposable fixtures.
import {assert,readTar,singleZipMember} from './pheme-official-archive.mjs';
import {strictJson} from './pheme-strict-json.mjs';
import {canonical,sha256,payload,verify,PINNED_B64,KEY_ID as LEGACY_KEY} from './pheme-sur-protocol.mjs';
import {FILES} from './pheme-content-v2.mjs';
import {NORMAL,normalProjection} from './pheme-v2-exact-evidence.mjs';
import {signedCandidate} from './pheme-activation-journal.mjs';
const API='https://api.github.com/repos/marcusdhaynes/Pheme',WEB='https://marcusdhaynes.github.io/Pheme/',RID='1439118369',OID='16930129',REPO='marcusdhaynes/Pheme';
const MAX=136*1024*1024,FILE_MAX=25*1024*1024,JSON_MAX=2*1024*1024;
const SHA=/^[a-f0-9]{40}$/,ID=/^[1-9][0-9]{0,19}$/,DIGEST=/^sha256:[a-f0-9]{64}$/;
const time=t=>{const v=Date.parse(t);assert(Number.isFinite(v),'invalid timestamp');return v};
const exact=(a,b)=>a.size===b.size&&[...a].every(([p,v])=>b.get(p)?.equals(v));
const safe=p=>typeof p==='string'&&p.length<=512&&!p.startsWith('/')&&!p.includes('\\')&&!/[\x00-\x1f]/.test(p)&&p.split('/').every(v=>v&&!v.startsWith('.'));
async function bytes(r,max){let n=0,parts=[];for await(const b of r.body){n+=b.length;assert(n<=max,'official evidence size exceeds bound');parts.push(Buffer.from(b))}return Buffer.concat(parts)}
export function createOfficialPhemeEvidence({fetchImpl=fetch,readToken=null,readSource,readLegacy,writer,pin,genesisApproved=false,approvedWorkflowDigest}){
 assert(typeof readSource==='function'&&typeof readLegacy==='function'&&writer&&DIGEST.test(approvedWorkflowDigest),'independent source/history/workflow policy required');
 const headers={Accept:'application/vnd.github+json','X-GitHub-Api-Version':'2022-11-28','User-Agent':'pheme-official-proof'};
 async function api(route){
  assert(route===''||typeof route==='string'&&route.startsWith('/')&&!route.startsWith('//'),'fixed API route');
  const request=token=>fetchImpl(API+route,{method:'GET',redirect:'manual',headers:{...headers,...(token?{Authorization:'Bearer '+token}:{})},signal:AbortSignal.timeout(20000)});
  let r=await request(null);
  if([401,403,404].includes(r.status)&&readToken){await r.body?.cancel();const token=await readToken();assert(typeof token==='string'&&token.length>=20&&!/[\r\n]/.test(token),'invalid repository read token');r=await request(token)}
  return r;
 }
 async function json(route){const r=await api(route);assert(r.status===200,'official API unavailable '+route);return strictJson(await bytes(r,JSON_MAX))}
 async function archive(item){
  let r=await api('/actions/artifacts/'+String(item.id)+'/zip');
  if([301,302,303,307,308].includes(r.status)){
   const loc=r.headers.get('location');assert(typeof loc==='string'&&loc.length<=8192,'artifact redirect missing');const u=new URL(loc);
   assert(u.protocol==='https:'&&!u.username&&!u.password&&!u.port&&(/^[a-z0-9-]+\.blob\.core\.windows\.net$/.test(u.hostname)||/^[a-z0-9-]+\.actions\.githubusercontent\.com$/.test(u.hostname)||/^[a-z0-9-]+\.actions\.github\.com$/.test(u.hostname)),'artifact redirect scope');
   await r.body?.cancel();r=await fetchImpl(u.href,{method:'GET',redirect:'error',headers:{'User-Agent':'pheme-official-proof'},signal:AbortSignal.timeout(60000)});
  }
  assert(r.status===200,'artifact unavailable');const raw=await bytes(r,MAX);assert('sha256:'+sha256(raw)===item.digest,'artifact archive bytes mismatch');return raw;
 }
 async function publicFile(p,source){
  assert(safe(p)&&SHA.test(source),'public proof path');
  const u=new URL(p.split('/').map(encodeURIComponent).join('/'),WEB);assert(u.origin==='https://marcusdhaynes.github.io'&&u.pathname.startsWith('/Pheme/'),'public origin scope');
  u.searchParams.set('sur-verify',source);
  const r=await fetchImpl(u.href,{method:'GET',redirect:'error',headers:{'User-Agent':'pheme-official-proof','Cache-Control':'no-cache'},signal:AbortSignal.timeout(30000)});
  if(r.status===404){await r.body?.cancel();return {status:404,raw:null}}
  assert(r.status===200,'public file unavailable '+p);return {status:200,raw:await bytes(r,FILE_MAX)};
 }
 async function liveMap(expected,source){
  for(const [p,b] of expected){const r=await publicFile(p,source);if(r.status!==200||!r.raw.equals(b))return false;}return true;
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
 async function officialArchives(record,request){
  const {run,job}=await runMetadata(record),list=await json('/actions/runs/'+record.runId+'/artifacts?per_page=100');
  assert(Array.isArray(list.artifacts)&&list.total_count===list.artifacts.length&&list.artifacts.length<=100,'artifacts ambiguous');
  async function select(name,id,digest,stepName,member){
   assert(ID.test(id)&&DIGEST.test(digest),'artifact identity format');
   const rows=list.artifacts.filter(a=>a.name===name&&!a.expired);
   assert(rows.length===1&&String(rows[0].id)===id&&rows[0].digest===digest,'exact listed artifact mismatch');
   const a=await json('/actions/artifacts/'+id),s=job.steps.find(s=>s.name===stepName);
   assert(String(a.id)===id&&a.name===name&&a.expired===false&&a.digest===digest&&a.size_in_bytes>0&&a.size_in_bytes<=MAX&&String(a.workflow_run?.id)===record.runId&&a.workflow_run?.head_sha===record.sourceSha&&String(a.workflow_run?.repository_id)===RID&&String(a.workflow_run?.head_repository_id)===RID,'artifact origin/digest mismatch');
   assert(time(a.created_at)>=time(run.run_started_at)&&time(a.created_at)>=time(s.started_at)&&time(a.created_at)<=time(s.completed_at),'artifact outside exact step window');
   return singleZipMember(await archive(a),member);
  }
  const suffix=record.runId+'-'+record.runAttempt;
  assert(new Set([record.requestArtifactId,record.qualifiedArtifactId,record.pagesArtifactId]).size===3,'artifact IDs not independent');
  const normal=readTar(await select('github-pages-'+suffix,record.pagesArtifactId,record.pagesArtifactDigest,'Upload PHEME site','artifact.tar'));
  const source=readTar(await select('pheme-sur-qualified-'+suffix,record.qualifiedArtifactId,record.qualifiedArtifactDigest,'Upload qualified PHEME static source','pheme-web.tar'));
  const q=strictJson(await select('pheme-sur-request-'+suffix,record.requestArtifactId,record.requestArtifactDigest,'Publish immutable SUR signing request','request.json'));
  assert(canonical(q)===canonical(request),'immutable request bytes differ');
  return {normal,source,event:run.event};
 }
 return {
  async qualifiedProof({record:r,request,raw,objects}){
   const identity=await json('');assert(String(identity.id)===RID&&String(identity.owner?.id)===OID&&identity.full_name===REPO&&identity.private===false,'PHEME repo identity');
   assert(await main()===r.sourceSha,'current main changed');const tree=await workflowSource(r.sourceSha);assert(r.workflowDigest===approvedWorkflowDigest,'record workflow digest mismatch');
   const h=await writer.snapshot();assert(h.head===r.baseHistorySha&&!h.pending,'history changed or pending');
   const old=await legacyMap(r.sourceSha),prior=priorMap(h),normal=normalProjection(tree,r.sourceSha),expected=new Map([...normal,...old,...prior]);
   const a=await officialArchives(r,request);assert(exact(a.normal,expected)&&exact(a.source,new Map(FILES.map(p=>[p,tree.get(p)]))),'official archive bytes differ from exact source/prior');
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
