// Draft pure pending-publication state machine. No credentials, Git or network operations.
import {sha256,payload,validate,verify,PINNED_B64,KEY_ID as LEGACY_KEY,canonical} from './pheme-sur-protocol.mjs';
import {KEY_ID,BASE,FILES,appPin} from './pheme-content-v2.mjs';
const SHA=/^[a-f0-9]{40}$/,HEX=/^[a-f0-9]{64}$/,ID=/^[1-9][0-9]{0,19}$/,DIGEST=/^sha256:[a-f0-9]{64}$/,UUID=/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
const LEGACY_SHA='107a851043e8bfc5c3958ea0cb957476f57eabc67a29d00827fffcb3a9422532';
const require=(v,m)=>{if(!v)throw Error(m)};
export function signedCandidate(raw,pin){
 require(Buffer.isBuffer(raw),'signed candidate bytes required');
 const m=JSON.parse(raw);
 require(validate(m,{rawBytes:raw.length}).ok&&m.appId==='pheme'&&m.channel==='stable'&&m.blobBaseUrl===BASE&&m.signature?.keyId===KEY_ID&&verify(m,{[KEY_ID]:appPin(pin)})&&canonical(m.files.map(f=>f.path))===canonical(FILES),'invalid app-specific signed result');
 return m;
}
export function pendingRecord({request,raw,pin,priorRaw,legacyRaw,historySha,normalInventoryDigest,pagesArtifactId,pagesArtifactDigest,requestArtifactId,requestArtifactDigest,workflowDigest}){
 const m=signedCandidate(raw,pin);
 require(request.repository==='marcusdhaynes/Pheme'&&request.app_id==='pheme'&&SHA.test(request.source_sha)&&ID.test(request.run_id)&&ID.test(request.run_attempt)&&UUID.test(request.request_id)&&ID.test(request.artifact_id)&&DIGEST.test(request.artifact_digest)&&request.descriptor_sha256===sha256(payload(m))&&request.created_at===m.createdAt,'request/result mismatch');
 require(SHA.test(historySha)&&HEX.test(normalInventoryDigest)&&ID.test(pagesArtifactId)&&DIGEST.test(pagesArtifactDigest)&&ID.test(requestArtifactId)&&DIGEST.test(requestArtifactDigest)&&DIGEST.test(workflowDigest),'normal history/evidence missing');
 require(Buffer.isBuffer(legacyRaw)&&sha256(legacyRaw)===LEGACY_SHA&&verify(JSON.parse(legacyRaw),{[LEGACY_KEY]:PINNED_B64}),'legacy pointer changed');
 let oldHash=null;
 if(priorRaw){const prior=signedCandidate(priorRaw,pin);require(m.buildNumber>prior.buildNumber,'nonmonotonic pending build');oldHash=sha256(priorRaw);}
 return Object.freeze({schemaVersion:2,appId:'pheme',sourceSha:request.source_sha,runId:request.run_id,runAttempt:request.run_attempt,descriptorSha256:request.descriptor_sha256,manifestSha256:sha256(raw),releaseId:m.releaseId,buildNumber:m.buildNumber,priorStableSha256:oldHash,legacyStableSha256:LEGACY_SHA,baseHistorySha:historySha,normalInventoryDigest,pagesArtifactId,pagesArtifactDigest,requestArtifactId,requestArtifactDigest,qualifiedArtifactId:request.artifact_id,qualifiedArtifactDigest:request.artifact_digest,requestId:request.request_id,workflowDigest});
}
/**
 * Inputs must be obtained by a protected writer from actual Git and live bytes,
 * not self-reported by app/central artifacts. The operation is a decision only.
 * No pointer may move until immutable candidate archive/objects are durable.
 */
export function decidePending({record,raw,pin,proof}){
 const m=signedCandidate(raw,pin);
 require(record?.schemaVersion===2&&record.appId==='pheme'&&record.manifestSha256===sha256(raw)&&record.descriptorSha256===sha256(payload(m))&&record.buildNumber===m.buildNumber&&record.releaseId===m.releaseId&&record.legacyStableSha256===LEGACY_SHA,'pending journal/result mismatch');
 require(proof.historyProtected===true&&proof.exactJournal===true&&proof.immutableCandidateVerified===true&&proof.legacyLiveSha256===LEGACY_SHA,'pending protected history/legacy proof failed');
 const candidateLive=proof.liveStatus===200&&proof.liveStableSha256===record.manifestSha256;
 if(candidateLive){
  require(proof.candidateLiveObjectsVerified===true&&proof.normalLiveSourceSha===record.sourceSha&&proof.normalInventoryDigest===record.normalInventoryDigest,'candidate pointer live without full archived bytes proof');
  return 'promote';
 }
 const previousLive=record.priorStableSha256===null?proof.liveStatus===404&&proof.liveStableSha256===null:proof.liveStatus===200&&proof.liveStableSha256===record.priorStableSha256&&proof.priorLiveObjectsVerified===true;
 require(previousLive,'uncertain live pointer; do not overwrite or roll back');
 require(SHA.test(proof.mainSha),'current main unknown');
 if(proof.publishingDisabled===true)return 'abandon';
 if(proof.mainSha===record.sourceSha){
  require(proof.normalLiveSourceSha===record.sourceSha&&proof.normalInventoryDigest===record.normalInventoryDigest,'source same but public bytes changed');
  return 'resume';
 }
 // Main moved before candidate overlay; keep prior live pointer / all immutable
 // bytes and append abandonment record. New descriptor uses higher build floor.
 return 'abandon';
}
