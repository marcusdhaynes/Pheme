// Standalone fail-closed evidence policy fixture; no API calls, signing or production activation.
import {buildManifest,sha256,payload,canonical,verify,validate} from './pheme-sur-protocol.mjs';
import {FILES,BASE,KEY_ID,appPin} from './pheme-content-v2.mjs';
// Current live workflow omits data and updates, which is intentionally not sufficient.
export const NORMAL=[...FILES,'news/stories.json','sw.js'].sort();
const ok=(v,m)=>{if(!v)throw Error(m)};
const hex=/^[a-f0-9]{40}$/, digest=/^sha256:[a-f0-9]{64}$/;
const exact=(a,b)=>a instanceof Map&&b instanceof Map&&a.size===b.size&&[...a].every(([p,v])=>Buffer.isBuffer(v)&&Buffer.isBuffer(b.get(p))&&v.equals(b.get(p)));
const pick=(tree,paths)=>new Map(paths.map(p=>{const b=tree.get(p);ok(Buffer.isBuffer(b),'missing regular source '+p);return [p,b]}));
export function normalProjection(tree,sha){
 ok(hex.test(sha),'invalid source SHA');
 const m=pick(tree,NORMAL),sw=m.get('sw.js').toString('utf8');
 ok(sw.split('SOMNIEL_SHELL_BUILD').length===2,'worker stamp must be unique');
 m.set('sw.js',Buffer.from(sw.replace('SOMNIEL_SHELL_BUILD',sha)));
 return m;
}
export function assertNormalParity(tree,sha,artifact,live){
 const expected=normalProjection(tree,sha);
 ok(exact(expected,artifact),'normal deployed artifact mismatch');
 ok(exact(expected,live),'normal live mismatch');
}
export function qualified(e,r,policy){
 const {repo,run,artifact,tree,normalArtifact,live,prior,pub,legacy}=e;
 ok(repo.id===1439118369&&repo.ownerId===16930129&&repo.fullName==='marcusdhaynes/Pheme'&&repo.mainProtected===true,'repository identity/protection');
 ok(r.repository===repo.fullName&&r.app_id==='pheme'&&hex.test(r.source_sha)&&r.source_sha===repo.mainSha,'not exact current source');
 ok(run.id===r.run_id&&run.attempt===r.run_attempt&&run.latestAttempt===run.attempt&&run.branch==='main'&&run.headSha===r.source_sha&&run.checkoutSha===r.source_sha&&['push','workflow_dispatch'].includes(run.event),'run provenance');
 ok(run.workflowPath==='.github/workflows/deploy-pages.yml'&&run.workflowSha256===policy.workflowSha256&&run.status==='in_progress'&&run.normalDeploy==='success'&&run.qualifiedTests==='success'&&run.readResult==='in_progress','not qualified ordinary deployment');
 ok(artifact.id===r.artifact_id&&artifact.digest===r.artifact_digest&&digest.test(artifact.digest)&&artifact.runId===run.id&&artifact.attempt===run.attempt&&artifact.name===`pheme-sur-qualified-${run.id}-${run.attempt}`&&artifact.created>=run.started&&artifact.created<=run.observed&&!artifact.expired,'artifact provenance');
 ok(exact(pick(tree,FILES),artifact.files),'artifact source mismatch');
 assertNormalParity(tree,r.source_sha,normalArtifact,live);
 ok(legacy?.verified===true&&legacy.liveExact===true&&legacy.buildNumber>0,'legacy verification required');
 appPin(pub);
 if(prior){
  ok(prior.liveExact===true&&prior.archiveExact===true&&validate(prior.manifest).ok&&prior.manifest.appId==='pheme'&&prior.manifest.blobBaseUrl===BASE&&prior.manifest.signature.keyId===KEY_ID&&verify(prior.manifest,{[KEY_ID]:pub}),'prior invalid');
 }else ok(policy.genesisApproved===true&&e.v2LiveStatus===404,'genesis not approved');
 const b=policy.buildNumber;
 ok(Number.isInteger(b)&&b>=1000000&&b<=2147483647&&b>legacy.buildNumber&&b>(prior?.manifest.buildNumber??0),'build floor');
 const {manifest:m}=buildManifest({appId:'pheme',files:FILES.map(path=>({path,kind:path.startsWith('data/')?'content':'interface',data:tree.get(path)})),version:'1.0.0',buildNumber:b,createdAt:r.created_at,blobBaseUrl:BASE,entrypoint:'index.html',health:{timeoutMs:8000,requiredChecks:['booted','pheme-news-object']}});
 m.releaseId+='-'+b;
 ok(!prior||canonical(m.files)!==canonical(prior.manifest.files),'unchanged signed content');
 ok(sha256(payload(m))===r.descriptor_sha256,'descriptor mismatch');
 return m;
}
// The recovery reservation must be durably persisted by an independent protected writer before dispatch.
export function recoverDecision(e){
 if(!hex.test(e.sourceSha)||e.sourceSha!==e.mainSha||!e.historiesVerified||e.pending||e.reserved||e.elapsedMs<0||e.elapsedMs>12*3600000)return null;
 if(e.kind==='news'){
  if(e.normalDeployment!=='success'||!e.normalLiveExact||!e.contentChanged)return null;
 }else if(e.kind==='timeout'){
  if(e.workflowPath!=='.github/workflows/deploy-pages.yml'||e.failedStep!=='Read immutable signed result from protected central pull authority'||e.failedReason!=='CENTRAL_RESULT_TIMEOUT'||e.runHead!==e.sourceSha||!e.normalLiveExact)return null;
 }else return null;
 return {reserve:`sur-recovery-reserved-${e.sourceSha}`,dispatch:{workflow:'deploy-pages.yml',ref:'main'},beforeDispatch:'persist reservation and recheck exact main'};
}

/** Injected durable store.reserve(key, record) must be a conditional immutable
 * create by a protected writer, atomic across independent workflow runs.
 * Never release reservation: network failures are ambiguous; no second
 * dispatch is permitted for this source without separately reviewed recovery.
 */
export async function reserveAndDispatch(e,{store,currentHead,dispatch}){
 const d=recoverDecision(e);
 if(!d)return 'ineligible';
 if(await currentHead()!==e.sourceSha)return 'head-changed';
 const reserved=await store.reserve(d.reserve,{sourceSha:e.sourceSha,kind:e.kind,workflow:d.dispatch.workflow});
 if(reserved!==true)return 'already-reserved';
 if(await currentHead()!==e.sourceSha)return 'head-changed-after-reservation';
 await dispatch(d.dispatch);
 return 'dispatched';
}
