// Held exact PHEME publication/recovery orchestration. Evidence and actual
// deployment are injected; production CLI/ledger remain independently disabled.
import {canonical,sha256} from './pheme-sur-protocol.mjs';
import {decidePending} from './pheme-activation-journal.mjs';
const require=(v,m)=>{if(!v)throw Error(m)};
const exact=(a,b)=>canonical(a)===canonical(b);
const LEGACY='107a851043e8bfc5c3958ea0cb957476f57eabc67a29d00827fffcb3a9422532';
export function assertQualifiedProof(record,p){
 require(p?.repository==='marcusdhaynes/Pheme'&&p.repositoryId==='1439118369'&&p.ownerId==='16930129'&&p.appId==='pheme'&&p.protectedMain===true&&p.protectedHistory===true&&p.sourceSha===record.sourceSha&&p.mainSha===record.sourceSha&&p.historySha===record.baseHistorySha,'wrong protected PHEME source/history');
 require(p.workflowPath==='.github/workflows/deploy-pages.yml'&&p.workflowDigest===record.workflowDigest&&['push','workflow_dispatch'].includes(p.event)&&p.runId===record.runId&&p.runAttempt===record.runAttempt&&p.latestAttempt===record.runAttempt&&p.ordinaryQualified===true,'wrong exact ordinary workflow/attempt');
 require(p.requestArtifactId===record.requestArtifactId&&p.requestArtifactDigest===record.requestArtifactDigest&&p.qualifiedArtifactId===record.qualifiedArtifactId&&p.qualifiedArtifactDigest===record.qualifiedArtifactDigest&&p.pagesArtifactId===record.pagesArtifactId&&p.pagesArtifactDigest===record.pagesArtifactDigest&&p.requestDescriptorSha256===record.descriptorSha256&&p.signedResultSha256===record.manifestSha256,'immutable official artifacts/result mismatch');
 require(p.normalLiveSourceSha===record.sourceSha&&p.normalInventoryDigest===record.normalInventoryDigest&&p.fullNormalParity===true&&p.legacyLiveSha256===LEGACY&&p.legacyLiveObjectsVerified===true,'actual normal/legacy public parity failed');
 require(record.priorStableSha256===null?p.priorLiveStatus===404&&p.priorStableSha256===null&&p.genesisApproved===true:p.priorLiveStatus===200&&p.priorStableSha256===record.priorStableSha256&&p.priorLiveObjectsVerified===true,'prior live v2/history mismatch');
}
export function createPhemePublicationCoordinator({writer,evidence,pin,publishEnabled=false}){
 require(writer&&evidence&&typeof evidence.qualifiedProof==='function'&&typeof evidence.pendingProof==='function','independent evidence adapter required');
 async function pendingProof(s,overlay){
  require(s.pending&&exact(s.pending,overlay.record),'pending overlay record changed');
  const observed=await evidence.pendingProof({snapshot:s,overlay});
  require(observed?.historySha===s.head,'stale independent pending evidence');
  return {...observed,publishingDisabled:publishEnabled!==true};
 }
 async function prepareOverlay(){
  const s=await writer.snapshot();if(!s.pending)return {action:'preserve',stable:s.stable};
  const overlay=await writer.overlay(),candidate=s.staged.get([s.pending.sourceSha,s.pending.runId,s.pending.runAttempt,s.pending.descriptorSha256].join('-'));
  const proof=await pendingProof(s,overlay);
  const d=decidePending({record:s.pending,raw:candidate.raw,pin,proof});
  if(d!=='resume'){
   const state=await writer.resolve({record:s.pending,proof});return {action:state,stable:(await writer.snapshot()).stable};
  }
  require(publishEnabled===true,'new publication disabled');
  // Re-read exact protected history and actual public evidence immediately
  // before returning the complete, already-durable overlay to the deployer.
  const fresh=await writer.snapshot();require(fresh.head===s.head,'pending history moved before overlay');
  const checked=await pendingProof(fresh,overlay);
  require(decidePending({record:fresh.pending,raw:candidate.raw,pin,proof:checked})==='resume','overlay no longer eligible');
  return {action:'overlay',record:s.pending,files:overlay.files,historySha:s.head};
 }
 return {
  async begin({record,request,raw,objects}){
   require(publishEnabled===true,'new PHEME signing/publication disabled');
   const p=await evidence.qualifiedProof({record,request,raw,objects});assertQualifiedProof(record,p);
   const state=await writer.begin({record,request,raw,objects});
   if(state!=='pending')return {action:state};
   return prepareOverlay();
  },
  prepareOverlay,
  async finish(){
   const s=await writer.snapshot();if(!s.pending)return {action:'preserve',stable:s.stable};
   const overlay=await writer.overlay(),proof=await pendingProof(s,overlay);
   const candidate=s.staged.get([s.pending.sourceSha,s.pending.runId,s.pending.runAttempt,s.pending.descriptorSha256].join('-'));
   const d=decidePending({record:s.pending,raw:candidate.raw,pin,proof});
   if(d==='resume')return {action:'pending'}; // never pretend deployment succeeded
   return {action:await writer.resolve({record:s.pending,proof}),stable:(await writer.snapshot()).stable};
  },
  async recover({publish}={}){
   const ready=await prepareOverlay();
   if(ready.action!=='overlay')return ready;
   require(typeof publish==='function','deployer required for pending resume');
   // Ambiguous failure leaves the pending journal intact; a later recovery
   // reads actual live bytes and never creates another signing request.
   await publish(ready);return this.finish();
  }
 };
}
