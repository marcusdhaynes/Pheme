// PHEME v2 isolated app-specific channel. No signer in app repository.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {PINNED_B64,sha256,canonical,buildManifest,verify,validate,payload} from './pheme-sur-protocol.mjs';
import {readPrior} from './pheme-legacy-feed.mjs';
export const KEY_ID='pheme-sur-2026-1';
export const BASE='https://marcusdhaynes.github.io/Pheme/sur-v2/objects/';
export const MANIFEST_URL='https://marcusdhaynes.github.io/Pheme/sur-v2/stable.json';
export const NAMESPACE='sur-v2',HISTORY='sur-content-history-v2';
const APP='pheme',REPO='marcusdhaynes/Pheme',SIGNER='marcusdhaynes/Somniel-SUR-Signer';
const HEX=/^[a-f0-9]{64}$/,SHA=/^[a-f0-9]{40}$/;
export const FILES=['app.js','data/countries.json','data/outlets.json','data/political-groups.json','data/sections.json','icon.svg','index.html','manifest.webmanifest','news-engine.js','styles.css','updates/updates.css','updates/updates.js'];
const require=(v,m)=>{if(!v)throw Error(m)};
const regular=p=>{require(fs.lstatSync(p).isFile(),'Not regular file '+p);return fs.readFileSync(p)};
const directory=p=>require(fs.lstatSync(p).isDirectory(),'Not regular directory '+p);
const METABOLIC_PIN='MFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAEXV8TJ1SgOPkgouYQIo69wVa5W88suuSOtl/JAbCqVMMJ3yrAzGnSF+K/ZuZAk4fWzHRdHD63zQ/jhatnwZpb+Q==';
function canonicalPin(pub){
 require(typeof pub==='string','public SPKI required');
 const b=Buffer.from(pub,'base64');require(b.length===91&&b.toString('base64')===pub,'noncanonical public SPKI');
 const k=crypto.createPublicKey({key:b,type:'spki',format:'der'});
 require(k.asymmetricKeyType==='ec'&&k.asymmetricKeyDetails?.namedCurve==='prime256v1','P-256 SPKI required');
 return sha256(b);
}
export function appPin(pub,reviewedOtherPins=[]){
 require(Array.isArray(reviewedOtherPins)&&reviewedOtherPins.length<=128,'reviewed public other-app pins invalid');
 const fingerprint=canonicalPin(pub);
 require(![PINNED_B64,METABOLIC_PIN,...reviewedOtherPins].map(canonicalPin).includes(fingerprint),'legacy or registered other-app pin forbidden for PHEME v2');
 return pub;
}
function manifestCheck(m,raw,pub){
 const v=validate(m,{rawBytes:raw.length});require(v.ok,'invalid manifest '+v.errors.join('; '));
 require(m.appId===APP&&m.channel==='stable'&&m.version==='1.0.0'&&m.minNativeVersion==='1.0.0'&&m.minSurVersion==='0.1.0'&&m.entrypoint==='index.html'&&m.blobBaseUrl===BASE&&m.buildNumber>=1000000&&m.buildNumber<=2147483647&&m.bridge.min===1&&m.bridge.max===1&&m.rollout.percent===100&&m.expiresAt===null&&canonical(m.health)===canonical({timeoutMs:8000,requiredChecks:['booted','pheme-news-object']}),'wrong PHEME v2 policy');
 require(canonical(m.files.map(f=>f.path))===canonical(FILES),'unexpected content paths');
 require(m.files.every(f=>f.kind===(f.path.startsWith('data/')?'content':'interface')),'wrong file kind');
 require(m.signature?.keyId===KEY_ID&&verify(m,{[KEY_ID]:appPin(pub)}),'PHEME v2 signature invalid');
}
function loadHistory(history,pub,{liveStatus,liveRaw}={}){
 if(!fs.existsSync(history)){
  require(liveStatus===404&&!liveRaw,'missing V2 history is allowed only after actual v2 404');
  return {manifest:null,raw:null,files:new Map()};
 }
 directory(history);directory(path.join(history,'objects'));directory(path.join(history,'releases'));
 const raw=regular(path.join(history,'stable.json')),m=JSON.parse(raw);manifestCheck(m,raw,pub);
 require(liveStatus===200&&Buffer.isBuffer(liveRaw)&&raw.equals(liveRaw),'v2 live/history mismatch');
 const files=new Map(),objects=new Map();
 for(const h of fs.readdirSync(path.join(history,'objects'))){
  require(HEX.test(h),'invalid object name');const b=regular(path.join(history,'objects',h));require(sha256(b)===h,'corrupt v2 object');objects.set(h,b);files.set('objects/'+h,b);
 }
 for(const n of fs.readdirSync(path.join(history,'releases'))){
  require(/^[A-Za-z0-9][A-Za-z0-9._-]{0,127}\.json$/.test(n),'invalid archived release');
  const b=regular(path.join(history,'releases',n)),x=JSON.parse(b);manifestCheck(x,b,pub);require(n===x.releaseId+'.json','archive ID mismatch');
  for(const f of x.files)require(objects.get(f.sha256)?.length===f.sizeBytes,'missing archived object');
  files.set('releases/'+n,b);
 }
 require(files.get('releases/'+m.releaseId+'.json')?.equals(raw),'stable pointer must match immutable archive');
 return {manifest:m,raw,files};
}
function sources(root){
 directory(root);directory(path.join(root,'data'));directory(path.join(root,'updates'));
 const data=fs.readdirSync(path.join(root,'data')).filter(f=>f.endsWith('.json')).sort();
 require(canonical(data.map(f=>'data/'+f))===canonical(FILES.filter(f=>f.startsWith('data/'))),'review changed data allowlist');
 const r=fs.readdirSync(root).filter(n=>/\.(html|css|js|mjs|json|svg|png|webp|ico|webmanifest|woff2)$/.test(n)&&!FILES.includes(n)&&!['sw.js','database-contract.json'].includes(n));
 require(!r.length,'review new interface files: '+r.join(','));
 const u=fs.readdirSync(path.join(root,'updates')).filter(n=>/\.(html|css|js|mjs|json|svg|png|webp|ico|webmanifest|woff2)$/.test(n)&&!FILES.includes('updates/'+n));
 require(!u.length,'review new updater file: '+u.join(','));
 return FILES.map(p=>({path:p,kind:p.startsWith('data/')?'content':'interface',data:regular(path.join(root,p))}));
}
export function planV2({root,legacy,history,pub,proof,buildNumber,createdAt}){
 // Legacy baseline always verified and kept read-only; V2 never receives its key.
 const old=readPrior(legacy,PINNED_B64);appPin(pub,proof.reviewedOtherPins??[]);
 require(SHA.test(proof.sourceSha)&&proof.sourceSha===proof.headSha&&proof.sourceSha===proof.liveSha,'exact qualified current live source required');
 require(proof.legacyLiveStatus===200&&Buffer.isBuffer(proof.legacyLiveRaw)&&old.raw.equals(proof.legacyLiveRaw),'legacy live mismatch');
 const prior=loadHistory(history,pub,{liveStatus:proof.v2LiveStatus,liveRaw:proof.v2LiveRaw});
 require(prior.manifest||proof.genesisApproved===true,'PHEME v2 genesis requires explicit held policy approval');
 const m=buildManifest({appId:APP,files:sources(root),version:'1.0.0',buildNumber,createdAt,blobBaseUrl:BASE,entrypoint:'index.html',health:{timeoutMs:8000,requiredChecks:['booted','pheme-news-object']}});
 if(prior.manifest&&canonical(m.manifest.files)===canonical(prior.manifest.files))return {changed:false,manifest:prior.manifest,prior,old};
 require(Number.isSafeInteger(buildNumber)&&buildNumber>=1000000&&buildNumber>old.manifest.buildNumber&&buildNumber>(prior.manifest?.buildNumber??0)&&buildNumber<=2147483647,'nonmonotonic PHEME v2 floor');
 m.manifest.releaseId+='-'+buildNumber;
 require(validate(m.manifest).ok,'invalid descriptor');
 return {changed:true,manifest:m.manifest,objects:m.objects,prior,old,sourceSha:proof.sourceSha,pub};
}
export function requestFor(plan,provenance){
 require(plan.changed&&plan.sourceSha===provenance.sourceSha,'request requires changed exact source');
 const r={request_id:crypto.randomUUID(),repository:provenance.repository,app_id:APP,source_sha:provenance.sourceSha,run_id:provenance.runId,run_attempt:provenance.runAttempt,artifact_id:provenance.artifactId,artifact_digest:provenance.artifactDigest,created_at:plan.manifest.createdAt,descriptor_sha256:sha256(payload(plan.manifest))};
 validateRequest(r);return r;
}
function validateRequest(r){
 require(r.repository===REPO&&r.app_id===APP&&SHA.test(r.source_sha)&&/^[1-9]\d*$/.test(r.run_id)&&/^[1-9]\d*$/.test(r.run_attempt)&&/^[1-9]\d*$/.test(r.artifact_id)&&/^sha256:[a-f0-9]{64}$/.test(r.artifact_digest)&&HEX.test(r.descriptor_sha256)&&/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(r.request_id)&&/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/.test(r.created_at),'invalid qualified request');
}
export function resultPath(r){validateRequest(r);return 'https://raw.githubusercontent.com/'+SIGNER+'/sur-signer-state-pheme/results/pheme/'+r.source_sha+'-'+r.run_id+'-'+r.run_attempt+'-'+r.descriptor_sha256+'.json'}
export async function awaitCentral(plan,r,reader){
 validateRequest(r);require(plan.changed&&r.source_sha===plan.sourceSha&&r.created_at===plan.manifest.createdAt&&r.descriptor_sha256===sha256(payload(plan.manifest)),'request/descriptor mismatch');
 // Reader is injected for isolated fixtures. Production polling is held until owner-approved signer.
 return await reader(resultPath(r),r);
}
function writeImmutable(root,name,b){const f=path.join(root,name);fs.mkdirSync(path.dirname(f),{recursive:true});if(fs.existsSync(f))require(regular(f).equals(b),'immutable collision '+name);else fs.writeFileSync(f,b,{flag:'wx'});}
export function materialize(plan,raw,out){
 require(plan.changed&&!fs.existsSync(out),'fresh changed candidate output required');
 require(Buffer.isBuffer(raw),'signed raw bytes required');
 const m=JSON.parse(raw);manifestCheck(m,raw,plan.pub);
 require(payload(m).equals(payload(plan.manifest)),'signed result differs from descriptor');
 const stage=fs.mkdtempSync(path.join(path.dirname(path.resolve(out)),'.pheme-v2-'));
 try{
  // Preserve exact legacy stable pointer and immutable blobs, byte for byte.
  for(const [h,b] of plan.old.objects)writeImmutable(stage,'sur/objects/'+h,b);
  writeImmutable(stage,'sur/stable.json',plan.old.raw);
  for(const [n,b] of plan.prior.files)writeImmutable(stage,NAMESPACE+'/'+n,b);
  for(const [h,b] of plan.objects)writeImmutable(stage,NAMESPACE+'/objects/'+h,b);
  writeImmutable(stage,NAMESPACE+'/releases/'+m.releaseId+'.json',raw);
  writeImmutable(stage,NAMESPACE+'/stable.json',raw); // pointer last
  loadHistory(path.join(stage,NAMESPACE),plan.pub,{liveStatus:200,liveRaw:raw});
  const old=readPrior(path.join(stage,'sur'));require(old.raw.equals(plan.old.raw),'legacy changed');
  fs.renameSync(stage,out);
 }catch(e){fs.rmSync(stage,{recursive:true,force:true});throw e}
 return m;
}


/** Stage only the independently verified existing v2 history; never sign,
 * select a new pointer, or drop a previously published feed. */
export function stagePriorV2({history,pub,proof,dist}){
 appPin(pub,proof.reviewedOtherPins??[]);
 const prior=loadHistory(history,pub,{liveStatus:proof.v2LiveStatus,liveRaw:proof.v2LiveRaw});
 if(!prior.manifest){require(proof.genesisApproved===true,'explicit genesis approval required');return null;}
 const target=path.join(dist,NAMESPACE);require(!fs.existsSync(target),'existing v2 overlay collision');
 directory(dist);
 const staging=fs.mkdtempSync(path.join(dist,'.pheme-prior-v2-'));
 try{
  for(const [n,b] of prior.files)writeImmutable(staging,n,b);
  writeImmutable(staging,'stable.json',prior.raw);
  loadHistory(staging,pub,{liveStatus:200,liveRaw:prior.raw});fs.renameSync(staging,target);
 }catch(e){fs.rmSync(staging,{recursive:true,force:true});throw e;}
 return prior.manifest;
}
