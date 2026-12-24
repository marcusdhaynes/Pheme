// PHEME-only protected-history Git CAS writer. Production gate remains hard false.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {canonical,sha256,payload} from './pheme-sur-protocol.mjs';
import {appPin} from './pheme-content-v2.mjs';
import {pendingRecord,signedCandidate,decidePending} from './pheme-activation-journal.mjs';
const HISTORY_RELEASED=false,REPO='marcusdhaynes/Pheme',REF='refs/heads/sur-content-history-v2';
const SHA=/^[a-f0-9]{40}$/,HEX=/^[a-f0-9]{64}$/,ID=/^[1-9][0-9]{0,19}$/;
const TUPLE='[a-f0-9]{40}-[1-9][0-9]{0,19}-[1-9][0-9]{0,19}-[a-f0-9]{64}';
const STAGED=new RegExp('^staged/('+TUPLE+')/(record\\.json|request\\.json|release\\.json|objects/[a-f0-9]{64})$');
const JOURNAL=new RegExp('^journal/('+TUPLE+')-(promoted|abandoned)\\.json$');
const FEED=/^feed\/(stable\.json|objects\/[a-f0-9]{64}|releases\/[A-Za-z0-9][A-Za-z0-9._-]{0,127}\.json)$/;
const RESERVE=/^reservations\/sur-recovery-reserved-[a-f0-9]{40}\.json$/;
const RESUME_RESERVE=new RegExp('^reservations/sur-resume-reserved-'+TUPLE+'\\.json
const require=(v,m)=>{if(!v)throw Error(m)};
const raw=v=>Buffer.from(canonical(v));
const equal=(a,b)=>Buffer.isBuffer(a)&&Buffer.isBuffer(b)&&a.equals(b);
const json=b=>{require(Buffer.isBuffer(b),'missing history JSON');const x=JSON.parse(b);require(equal(raw(x),b)||equal(Buffer.concat([raw(x),Buffer.from('\n')]),b),'noncanonical history JSON');return x};
const tuple=r=>{require(SHA.test(r.sourceSha)&&ID.test(r.runId)&&ID.test(r.runAttempt)&&HEX.test(r.descriptorSha256),'invalid PHEME history tuple');return [r.sourceSha,r.runId,r.runAttempt,r.descriptorSha256].join('-')};
function allowed(name){return ['README.md','state.json','pending.json'].includes(name)||FEED.test(name)||STAGED.test(name)||JOURNAL.test(name)||RESERVE.test(name)||RESUME_RESERVE.test(name)}
function verifyObjects(manifest,objects,{exact=false}={}){
 const expected=new Set();
 for(const f of manifest.files){const b=objects.get(f.sha256);require(Buffer.isBuffer(b)&&b.length===f.sizeBytes&&sha256(b)===f.sha256,'signed content object mismatch');expected.add(f.sha256)}
 if(exact)require(objects.size===expected.size,'candidate object inventory mismatch');
}
function mapped(files,prefix){return new Map([...files].filter(([p])=>p.startsWith(prefix)).map(([p,b])=>[p.slice(prefix.length),b]))}
export class PhemeHistoryLedger{
 constructor({directory,publicPin,reviewedOtherPins=[],legacyRaw,protection,fixtureOnly=true,productionEnabled=false}){
  this.directory=directory;this.publicPin=appPin(publicPin,reviewedOtherPins);this.legacyRaw=legacyRaw;this.protection=protection;
  require(path.isAbsolute(directory)&&typeof protection==='function','exact checkout and protection reader required');
  const origin=this.#git(['remote','get-url','origin']).trim();
  if(fixtureOnly)require(productionEnabled===false&&path.isAbsolute(origin),'fixture-only local remote required');
  else require(HISTORY_RELEASED&&productionEnabled===true&&process.env.RUNNER_ENVIRONMENT==='github-hosted'&&process.env.GITHUB_REPOSITORY===REPO&&process.env.GITHUB_REF==='refs/heads/main'&&process.env.GITHUB_REF_PROTECTED==='true'&&['https://github.com/'+REPO,'https://github.com/'+REPO+'.git'].includes(origin),'PHEME production writer held or wrong repo/ref');
  require(Buffer.isBuffer(legacyRaw)&&sha256(legacyRaw)==='107a851043e8bfc5c3958ea0cb957476f57eabc67a29d00827fffcb3a9422532','exact legacy baseline required');
 }
 #git(args,{input,env={},binary=false,allowFailure=false,max=32*1024*1024}={}){
  const child={...process.env,...env,GIT_TERMINAL_PROMPT:'0'};
  for(const key of Object.keys(child))if(/PRIVATE_KEY|KEYSTORE_PASSWORD|KEY_PASSWORD|SUR_PHEME_READ_TOKEN/.test(key))delete child[key];
  const r=spawnSync('git',['-C',this.directory,...args],{input,encoding:binary?null:'utf8',env:child,timeout:60000,maxBuffer:max});
  if(allowFailure)return {ok:r.status===0,stdout:r.stdout};
  require(r.status===0,'PHEME history Git operation failed: '+args[0]);return r.stdout;
 }
 async snapshot(){
  const before=await this.protection();require(before?.protected===true&&SHA.test(before.sha),'PHEME history branch not protected');
  this.#git(['fetch','--no-tags','origin',REF]);const head=this.#git(['rev-parse','FETCH_HEAD']).trim();require(head===before.sha,'PHEME history moved before exact read');
  const entries=this.#git(['ls-tree','-r',head]).trim().split('\n').filter(Boolean);require(entries.length<=8192,'history member limit');
  const files=new Map();let total=0;
  for(const row of entries){
   const m=row.match(/^100644 blob ([a-f0-9]{40})\t(.*)$/);require(m&&allowed(m[2])&&!files.has(m[2]),'unexpected history path or nonregular entry');
   const bytes=this.#git(['cat-file','blob',m[1]],{binary:true,max:25*1024*1024});total+=bytes.length;require(total<=128*1024*1024,'history aggregate bound');files.set(m[2],bytes);
  }
  const after=await this.protection();require(after?.protected===true&&after.sha===head,'PHEME history moved during read');
  return this.#validate({head,files});
 }
 #validate(s){
  const state=json(s.files.get('state.json'));require(canonical(state)===canonical({schemaVersion:1,appId:'pheme'}),'wrong app history genesis');
  const objects=mapped(s.files,'feed/objects/'),releases=mapped(s.files,'feed/releases/');
  for(const [h,b] of objects)require(HEX.test(h)&&sha256(b)===h,'corrupt published history object');
  const releasesByHash=new Map(),releaseBuilds=new Set();let floor=0;
  for(const [name,b] of releases){const m=signedCandidate(b,this.publicPin);require(name===m.releaseId+'.json'&&!releaseBuilds.has(m.buildNumber),'published release collision');releaseBuilds.add(m.buildNumber);verifyObjects(m,objects);floor=Math.max(floor,m.buildNumber);releasesByHash.set(sha256(b),b)}
  const stable=s.files.get('feed/stable.json')||null,stableManifest=stable?signedCandidate(stable,this.publicPin):null;
  require(stable?equal(releases.get(stableManifest.releaseId+'.json'),stable)&&stableManifest.buildNumber===floor:releases.size===0&&objects.size===0,'published stable/archive floor mismatch');
  const pending=s.files.has('pending.json')?json(s.files.get('pending.json')):null,stagedIds=new Set(),staged=new Map(),journal=new Map(),builds=new Map();
  for(const [name,b] of s.files){const a=name.match(STAGED),j=name.match(JOURNAL);if(a)stagedIds.add(a[1]);if(j){const value=json(b);require(value.schemaVersion===1&&Object.keys(value).sort().join(',')==='evidenceSha256,record,schemaVersion,status'&&value.status===j[2]&&!journal.has(j[1])&&HEX.test(value.evidenceSha256),'journal collision');journal.set(j[1],value);}}
  for(const id of stagedIds){
   const prefix='staged/'+id+'/',record=json(s.files.get(prefix+'record.json')),request=json(s.files.get(prefix+'request.json')),candidate=s.files.get(prefix+'release.json');
   require(tuple(record)===id,'staged tuple name mismatch');
   const prior=record.priorStableSha256===null?null:releasesByHash.get(record.priorStableSha256);
   require(record.priorStableSha256===null||prior,'prior published archive unavailable');
   const proven=pendingRecord({request,raw:candidate,pin:this.publicPin,priorRaw:prior,legacyRaw:this.legacyRaw,historySha:record.baseHistorySha,normalInventoryDigest:record.normalInventoryDigest,pagesArtifactId:record.pagesArtifactId,pagesArtifactDigest:record.pagesArtifactDigest,requestArtifactId:record.requestArtifactId,requestArtifactDigest:record.requestArtifactDigest,workflowDigest:record.workflowDigest});
   require(canonical(proven)===canonical(record),'staged record/immutable request mismatch');
   const manifest=signedCandidate(candidate,this.publicPin),candidateObjects=mapped(s.files,prefix+'objects/');verifyObjects(manifest,candidateObjects,{exact:true});
   require(!builds.has(manifest.buildNumber)||builds.get(manifest.buildNumber)===id,'conflicting staged build');builds.set(manifest.buildNumber,id);
   floor=Math.max(floor,manifest.buildNumber);staged.set(id,{record,request,raw:candidate,manifest,objects:candidateObjects});
   const pendingThis=pending&&tuple(pending)===id,j=journal.get(id);
   require(pendingThis?!j&&canonical(pending)===canonical(record):!!j&&canonical(j.record)===canonical(record),'unaccounted/altered staged result');
   if(j?.status==='promoted')require(equal(releases.get(manifest.releaseId+'.json'),candidate),'promoted result absent from published archive');
  }
  require(!pending||staged.has(tuple(pending)),'pending journal missing immutable staged result');
  for(const id of journal.keys())require(staged.has(id),'journal missing immutable staged result');
  return {...s,state,stable,stableManifest,objects,releases,staged,journal,pending,floor};
 }
 async #mutate(op){
  for(let attempt=0;attempt<3;attempt++){
   const before=await this.snapshot(),change=op(before);
   if(!change.writes?.size&&!change.removePending)return change.result;
   const files=new Map(before.files);
   for(const [name,bytes] of change.writes){
    require(allowed(name)&&Buffer.isBuffer(bytes)&&!['README.md','state.json'].includes(name),'history writer scope violation');
    if(files.has(name)&&name!=='feed/stable.json'&&name!=='pending.json')require(equal(files.get(name),bytes),'immutable history collision');
    if(name==='pending.json'&&files.has(name))require(equal(files.get(name),bytes),'pending cannot be replaced');
    files.set(name,bytes);
   }
   if(change.removePending){require(files.has('pending.json'),'pending unavailable');files.delete('pending.json')}
   this.#validate({head:before.head,files});
   const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'pheme-history-index-'));fs.chmodSync(tmp,0o700);
   const env={GIT_INDEX_FILE:path.join(tmp,'index'),GIT_AUTHOR_NAME:'PHEME SUR history',GIT_AUTHOR_EMAIL:'pheme-history@users.noreply.github.com',GIT_COMMITTER_NAME:'PHEME SUR history',GIT_COMMITTER_EMAIL:'pheme-history@users.noreply.github.com'};
   try{
    this.#git(['read-tree',before.head],{env});
    for(const [name,bytes] of change.writes){const oid=this.#git(['hash-object','-w','--stdin'],{input:bytes,env}).trim();require(SHA.test(oid),'invalid blob');this.#git(['update-index','--add','--cacheinfo','100644,'+oid+','+name],{env})}
    if(change.removePending)this.#git(['update-index','--force-remove','pending.json'],{env});
    const tree=this.#git(['write-tree'],{env}).trim(),commit=this.#git(['commit-tree',tree,'-p',before.head],{env,input:'PHEME durable history transition\n'}).trim();require(SHA.test(commit),'invalid history commit');
    const protectedNow=await this.protection();require(protectedNow?.protected===true,'history protection lost');if(protectedNow.sha!==before.head)continue;
    // Ordinary fast-forward only. Independent writer race cannot overwrite.
    if(this.#git(['push','--porcelain','origin',commit+':'+REF],{allowFailure:true}).ok)return change.result;
    const observed=await this.protection();require(observed.protected===true&&observed.sha!==before.head,'history write denied');
   }finally{fs.rmSync(tmp,{recursive:true,force:true})}
  }
  throw Error('PHEME history CAS contention exceeded bound');
 }
 async begin({record,request,raw:manifestRaw,objects}){
  const id=tuple(record),manifest=signedCandidate(manifestRaw,this.publicPin);verifyObjects(manifest,objects,{exact:true});
  return this.#mutate(s=>{
   const existing=s.staged.get(id);
   if(existing){require(equal(existing.raw,manifestRaw)&&canonical(existing.record)===canonical(record)&&canonical(existing.request)===canonical(request),'staged replay conflict');verifyObjects(manifest,existing.objects,{exact:true});return {result:s.journal.get(id)?.status||'pending'}}
   require(!s.pending,'another protected pending release unresolved');
   require(s.head===record.baseHistorySha&&manifest.buildNumber>s.floor,'history changed or pending build replay');
   const proven=pendingRecord({request,raw:manifestRaw,pin:this.publicPin,priorRaw:s.stable,legacyRaw:this.legacyRaw,historySha:s.head,normalInventoryDigest:record.normalInventoryDigest,pagesArtifactId:record.pagesArtifactId,pagesArtifactDigest:record.pagesArtifactDigest,requestArtifactId:record.requestArtifactId,requestArtifactDigest:record.requestArtifactDigest,workflowDigest:record.workflowDigest});
   require(canonical(proven)===canonical(record),'pending provenance mismatch');
   const p='staged/'+id+'/',writes=new Map([[p+'record.json',raw(record)],[p+'request.json',raw(request)],[p+'release.json',manifestRaw],['pending.json',raw(record)]]);
   for(const [h,b] of objects)writes.set(p+'objects/'+h,b);
   return {writes,result:'pending'};
  });
 }
 async overlay(){
  const s=await this.snapshot();require(s.pending,'pending release unavailable');const c=s.staged.get(tuple(s.pending)),feed=mapped(s.files,'feed/');
  for(const [h,b] of c.objects){const existing=feed.get('objects/'+h);if(existing)require(equal(existing,b),'immutable published object collision');feed.set('objects/'+h,b)}
  const release='releases/'+c.manifest.releaseId+'.json';require(!feed.has(release)||equal(feed.get(release),c.raw),'release archive collision');
  feed.set(release,c.raw);feed.set('stable.json',c.raw);return {record:c.record,files:feed};
 }
 async resolve({record,proof}){
  const id=tuple(record);
  return this.#mutate(s=>{
   if(s.journal.has(id)){require(canonical(s.journal.get(id).record)===canonical(record),'journal replay conflict');return {result:s.journal.get(id).status}}
   require(s.pending&&canonical(s.pending)===canonical(record),'pending journal unavailable');
   const c=s.staged.get(id),decision=decidePending({record,raw:c.raw,pin:this.publicPin,proof});
   require(proof.historySha===s.head,'stale independent history proof');
   if(decision==='resume')return {result:'resume'};
   const status=decision==='promote'?'promoted':'abandoned',writes=new Map([['journal/'+id+'-'+status+'.json',raw({schemaVersion:1,status,record,evidenceSha256:sha256(raw(proof))})]]);
   if(status==='promoted'){
    for(const [h,b] of c.objects)writes.set('feed/objects/'+h,b);
    writes.set('feed/releases/'+c.manifest.releaseId+'.json',c.raw);writes.set('feed/stable.json',c.raw);
   }
   return {writes,removePending:true,result:status};
  });
 }
 async reservePendingResume({record,proof}){
  const id=tuple(record);
  return this.#mutate(s=>{
   require(s.pending&&canonical(s.pending)===canonical(record)&&proof.historySha===s.head,'pending resume evidence moved');
   const c=s.staged.get(id);require(decidePending({record,raw:c.raw,pin:this.publicPin,proof})==='resume','pending resume not eligible');
   const p='reservations/sur-resume-reserved-'+id+'.json';if(s.files.has(p))return {result:false};
   return {writes:new Map([[p,raw({schemaVersion:1,record,evidenceSha256:sha256(raw(proof))})]]),result:true};
  });
 }
 async reserve(name,record){
  require(Object.keys(record).sort().join(',')==='kind,sourceSha,workflow'&&RESERVE.test('reservations/'+name+'.json')&&name==='sur-recovery-reserved-'+record.sourceSha&&['news','timeout'].includes(record.kind)&&record.workflow==='deploy-pages.yml','wrong recovery reservation');
  return this.#mutate(s=>{require(!s.pending,'pending history blocks fresh request');const p='reservations/'+name+'.json';if(s.files.has(p))return {result:false};return {writes:new Map([[p,raw(record)]]),result:true}});
 }
}
);
const require=(v,m)=>{if(!v)throw Error(m)};
const raw=v=>Buffer.from(canonical(v));
const equal=(a,b)=>Buffer.isBuffer(a)&&Buffer.isBuffer(b)&&a.equals(b);
const json=b=>{require(Buffer.isBuffer(b),'missing history JSON');const x=JSON.parse(b);require(equal(raw(x),b)||equal(Buffer.concat([raw(x),Buffer.from('\n')]),b),'noncanonical history JSON');return x};
const tuple=r=>{require(SHA.test(r.sourceSha)&&ID.test(r.runId)&&ID.test(r.runAttempt)&&HEX.test(r.descriptorSha256),'invalid PHEME history tuple');return [r.sourceSha,r.runId,r.runAttempt,r.descriptorSha256].join('-')};
function allowed(name){return ['README.md','state.json','pending.json'].includes(name)||FEED.test(name)||STAGED.test(name)||JOURNAL.test(name)||RESERVE.test(name)}
function verifyObjects(manifest,objects,{exact=false}={}){
 const expected=new Set();
 for(const f of manifest.files){const b=objects.get(f.sha256);require(Buffer.isBuffer(b)&&b.length===f.sizeBytes&&sha256(b)===f.sha256,'signed content object mismatch');expected.add(f.sha256)}
 if(exact)require(objects.size===expected.size,'candidate object inventory mismatch');
}
function mapped(files,prefix){return new Map([...files].filter(([p])=>p.startsWith(prefix)).map(([p,b])=>[p.slice(prefix.length),b]))}
export class PhemeHistoryLedger{
 constructor({directory,publicPin,reviewedOtherPins=[],legacyRaw,protection,fixtureOnly=true,productionEnabled=false}){
  this.directory=directory;this.publicPin=appPin(publicPin,reviewedOtherPins);this.legacyRaw=legacyRaw;this.protection=protection;
  require(path.isAbsolute(directory)&&typeof protection==='function','exact checkout and protection reader required');
  const origin=this.#git(['remote','get-url','origin']).trim();
  if(fixtureOnly)require(productionEnabled===false&&path.isAbsolute(origin),'fixture-only local remote required');
  else require(HISTORY_RELEASED&&productionEnabled===true&&process.env.RUNNER_ENVIRONMENT==='github-hosted'&&process.env.GITHUB_REPOSITORY===REPO&&process.env.GITHUB_REF==='refs/heads/main'&&process.env.GITHUB_REF_PROTECTED==='true'&&['https://github.com/'+REPO,'https://github.com/'+REPO+'.git'].includes(origin),'PHEME production writer held or wrong repo/ref');
  require(Buffer.isBuffer(legacyRaw)&&sha256(legacyRaw)==='107a851043e8bfc5c3958ea0cb957476f57eabc67a29d00827fffcb3a9422532','exact legacy baseline required');
 }
 #git(args,{input,env={},binary=false,allowFailure=false,max=32*1024*1024}={}){
  const child={...process.env,...env,GIT_TERMINAL_PROMPT:'0'};
  for(const key of Object.keys(child))if(/PRIVATE_KEY|KEYSTORE_PASSWORD|KEY_PASSWORD|SUR_PHEME_READ_TOKEN/.test(key))delete child[key];
  const r=spawnSync('git',['-C',this.directory,...args],{input,encoding:binary?null:'utf8',env:child,timeout:60000,maxBuffer:max});
  if(allowFailure)return {ok:r.status===0,stdout:r.stdout};
  require(r.status===0,'PHEME history Git operation failed: '+args[0]);return r.stdout;
 }
 async snapshot(){
  const before=await this.protection();require(before?.protected===true&&SHA.test(before.sha),'PHEME history branch not protected');
  this.#git(['fetch','--no-tags','origin',REF]);const head=this.#git(['rev-parse','FETCH_HEAD']).trim();require(head===before.sha,'PHEME history moved before exact read');
  const entries=this.#git(['ls-tree','-r',head]).trim().split('\n').filter(Boolean);require(entries.length<=8192,'history member limit');
  const files=new Map();let total=0;
  for(const row of entries){
   const m=row.match(/^100644 blob ([a-f0-9]{40})\t(.*)$/);require(m&&allowed(m[2])&&!files.has(m[2]),'unexpected history path or nonregular entry');
   const bytes=this.#git(['cat-file','blob',m[1]],{binary:true,max:25*1024*1024});total+=bytes.length;require(total<=128*1024*1024,'history aggregate bound');files.set(m[2],bytes);
  }
  const after=await this.protection();require(after?.protected===true&&after.sha===head,'PHEME history moved during read');
  return this.#validate({head,files});
 }
 #validate(s){
  const state=json(s.files.get('state.json'));require(canonical(state)===canonical({schemaVersion:1,appId:'pheme'}),'wrong app history genesis');
  const objects=mapped(s.files,'feed/objects/'),releases=mapped(s.files,'feed/releases/');
  for(const [h,b] of objects)require(HEX.test(h)&&sha256(b)===h,'corrupt published history object');
  const releasesByHash=new Map(),releaseBuilds=new Set();let floor=0;
  for(const [name,b] of releases){const m=signedCandidate(b,this.publicPin);require(name===m.releaseId+'.json'&&!releaseBuilds.has(m.buildNumber),'published release collision');releaseBuilds.add(m.buildNumber);verifyObjects(m,objects);floor=Math.max(floor,m.buildNumber);releasesByHash.set(sha256(b),b)}
  const stable=s.files.get('feed/stable.json')||null,stableManifest=stable?signedCandidate(stable,this.publicPin):null;
  require(stable?equal(releases.get(stableManifest.releaseId+'.json'),stable)&&stableManifest.buildNumber===floor:releases.size===0&&objects.size===0,'published stable/archive floor mismatch');
  const pending=s.files.has('pending.json')?json(s.files.get('pending.json')):null,stagedIds=new Set(),staged=new Map(),journal=new Map(),builds=new Map();
  for(const [name,b] of s.files){const a=name.match(STAGED),j=name.match(JOURNAL);if(a)stagedIds.add(a[1]);if(j){const value=json(b);require(value.schemaVersion===1&&Object.keys(value).sort().join(',')==='evidenceSha256,record,schemaVersion,status'&&value.status===j[2]&&!journal.has(j[1])&&HEX.test(value.evidenceSha256),'journal collision');journal.set(j[1],value);}}
  for(const id of stagedIds){
   const prefix='staged/'+id+'/',record=json(s.files.get(prefix+'record.json')),request=json(s.files.get(prefix+'request.json')),candidate=s.files.get(prefix+'release.json');
   require(tuple(record)===id,'staged tuple name mismatch');
   const prior=record.priorStableSha256===null?null:releasesByHash.get(record.priorStableSha256);
   require(record.priorStableSha256===null||prior,'prior published archive unavailable');
   const proven=pendingRecord({request,raw:candidate,pin:this.publicPin,priorRaw:prior,legacyRaw:this.legacyRaw,historySha:record.baseHistorySha,normalInventoryDigest:record.normalInventoryDigest,pagesArtifactId:record.pagesArtifactId,pagesArtifactDigest:record.pagesArtifactDigest,requestArtifactId:record.requestArtifactId,requestArtifactDigest:record.requestArtifactDigest,workflowDigest:record.workflowDigest});
   require(canonical(proven)===canonical(record),'staged record/immutable request mismatch');
   const manifest=signedCandidate(candidate,this.publicPin),candidateObjects=mapped(s.files,prefix+'objects/');verifyObjects(manifest,candidateObjects,{exact:true});
   require(!builds.has(manifest.buildNumber)||builds.get(manifest.buildNumber)===id,'conflicting staged build');builds.set(manifest.buildNumber,id);
   floor=Math.max(floor,manifest.buildNumber);staged.set(id,{record,request,raw:candidate,manifest,objects:candidateObjects});
   const pendingThis=pending&&tuple(pending)===id,j=journal.get(id);
   require(pendingThis?!j&&canonical(pending)===canonical(record):!!j&&canonical(j.record)===canonical(record),'unaccounted/altered staged result');
   if(j?.status==='promoted')require(equal(releases.get(manifest.releaseId+'.json'),candidate),'promoted result absent from published archive');
  }
  require(!pending||staged.has(tuple(pending)),'pending journal missing immutable staged result');
  for(const id of journal.keys())require(staged.has(id),'journal missing immutable staged result');
  return {...s,state,stable,stableManifest,objects,releases,staged,journal,pending,floor};
 }
 async #mutate(op){
  for(let attempt=0;attempt<3;attempt++){
   const before=await this.snapshot(),change=op(before);
   if(!change.writes?.size&&!change.removePending)return change.result;
   const files=new Map(before.files);
   for(const [name,bytes] of change.writes){
    require(allowed(name)&&Buffer.isBuffer(bytes)&&!['README.md','state.json'].includes(name),'history writer scope violation');
    if(files.has(name)&&name!=='feed/stable.json'&&name!=='pending.json')require(equal(files.get(name),bytes),'immutable history collision');
    if(name==='pending.json'&&files.has(name))require(equal(files.get(name),bytes),'pending cannot be replaced');
    files.set(name,bytes);
   }
   if(change.removePending){require(files.has('pending.json'),'pending unavailable');files.delete('pending.json')}
   this.#validate({head:before.head,files});
   const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'pheme-history-index-'));fs.chmodSync(tmp,0o700);
   const env={GIT_INDEX_FILE:path.join(tmp,'index'),GIT_AUTHOR_NAME:'PHEME SUR history',GIT_AUTHOR_EMAIL:'pheme-history@users.noreply.github.com',GIT_COMMITTER_NAME:'PHEME SUR history',GIT_COMMITTER_EMAIL:'pheme-history@users.noreply.github.com'};
   try{
    this.#git(['read-tree',before.head],{env});
    for(const [name,bytes] of change.writes){const oid=this.#git(['hash-object','-w','--stdin'],{input:bytes,env}).trim();require(SHA.test(oid),'invalid blob');this.#git(['update-index','--add','--cacheinfo','100644,'+oid+','+name],{env})}
    if(change.removePending)this.#git(['update-index','--force-remove','pending.json'],{env});
    const tree=this.#git(['write-tree'],{env}).trim(),commit=this.#git(['commit-tree',tree,'-p',before.head],{env,input:'PHEME durable history transition\n'}).trim();require(SHA.test(commit),'invalid history commit');
    const protectedNow=await this.protection();require(protectedNow?.protected===true,'history protection lost');if(protectedNow.sha!==before.head)continue;
    // Ordinary fast-forward only. Independent writer race cannot overwrite.
    if(this.#git(['push','--porcelain','origin',commit+':'+REF],{allowFailure:true}).ok)return change.result;
    const observed=await this.protection();require(observed.protected===true&&observed.sha!==before.head,'history write denied');
   }finally{fs.rmSync(tmp,{recursive:true,force:true})}
  }
  throw Error('PHEME history CAS contention exceeded bound');
 }
 async begin({record,request,raw:manifestRaw,objects}){
  const id=tuple(record),manifest=signedCandidate(manifestRaw,this.publicPin);verifyObjects(manifest,objects,{exact:true});
  return this.#mutate(s=>{
   const existing=s.staged.get(id);
   if(existing){require(equal(existing.raw,manifestRaw)&&canonical(existing.record)===canonical(record)&&canonical(existing.request)===canonical(request),'staged replay conflict');verifyObjects(manifest,existing.objects,{exact:true});return {result:s.journal.get(id)?.status||'pending'}}
   require(!s.pending,'another protected pending release unresolved');
   require(s.head===record.baseHistorySha&&manifest.buildNumber>s.floor,'history changed or pending build replay');
   const proven=pendingRecord({request,raw:manifestRaw,pin:this.publicPin,priorRaw:s.stable,legacyRaw:this.legacyRaw,historySha:s.head,normalInventoryDigest:record.normalInventoryDigest,pagesArtifactId:record.pagesArtifactId,pagesArtifactDigest:record.pagesArtifactDigest,requestArtifactId:record.requestArtifactId,requestArtifactDigest:record.requestArtifactDigest,workflowDigest:record.workflowDigest});
   require(canonical(proven)===canonical(record),'pending provenance mismatch');
   const p='staged/'+id+'/',writes=new Map([[p+'record.json',raw(record)],[p+'request.json',raw(request)],[p+'release.json',manifestRaw],['pending.json',raw(record)]]);
   for(const [h,b] of objects)writes.set(p+'objects/'+h,b);
   return {writes,result:'pending'};
  });
 }
 async overlay(){
  const s=await this.snapshot();require(s.pending,'pending release unavailable');const c=s.staged.get(tuple(s.pending)),feed=mapped(s.files,'feed/');
  for(const [h,b] of c.objects){const existing=feed.get('objects/'+h);if(existing)require(equal(existing,b),'immutable published object collision');feed.set('objects/'+h,b)}
  const release='releases/'+c.manifest.releaseId+'.json';require(!feed.has(release)||equal(feed.get(release),c.raw),'release archive collision');
  feed.set(release,c.raw);feed.set('stable.json',c.raw);return {record:c.record,files:feed};
 }
 async resolve({record,proof}){
  const id=tuple(record);
  return this.#mutate(s=>{
   if(s.journal.has(id)){require(canonical(s.journal.get(id).record)===canonical(record),'journal replay conflict');return {result:s.journal.get(id).status}}
   require(s.pending&&canonical(s.pending)===canonical(record),'pending journal unavailable');
   const c=s.staged.get(id),decision=decidePending({record,raw:c.raw,pin:this.publicPin,proof});
   require(proof.historySha===s.head,'stale independent history proof');
   if(decision==='resume')return {result:'resume'};
   const status=decision==='promote'?'promoted':'abandoned',writes=new Map([['journal/'+id+'-'+status+'.json',raw({schemaVersion:1,status,record,evidenceSha256:sha256(raw(proof))})]]);
   if(status==='promoted'){
    for(const [h,b] of c.objects)writes.set('feed/objects/'+h,b);
    writes.set('feed/releases/'+c.manifest.releaseId+'.json',c.raw);writes.set('feed/stable.json',c.raw);
   }
   return {writes,removePending:true,result:status};
  });
 }
 async reserve(name,record){
  require(Object.keys(record).sort().join(',')==='kind,sourceSha,workflow'&&RESERVE.test('reservations/'+name+'.json')&&name==='sur-recovery-reserved-'+record.sourceSha&&['news','timeout'].includes(record.kind)&&record.workflow==='deploy-pages.yml','wrong recovery reservation');
  return this.#mutate(s=>{require(!s.pending,'pending history blocks fresh request');const p='reservations/'+name+'.json';if(s.files.has(p))return {result:false};return {writes:new Map([[p,raw(record)]]),result:true}});
 }
}
