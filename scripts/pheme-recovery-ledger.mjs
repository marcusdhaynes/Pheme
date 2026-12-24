// Local synthetic Git-backed immutable one-shot reservation; production deliberately held.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
const REF='refs/heads/pheme-sur-recovery-fixture';
const require=(v,m)=>{if(!v)throw Error(m)};
export class PhemeRecoveryLedger{
 constructor(directory){
  require(path.isAbsolute(directory),'absolute local checkout required');
  this.directory=directory;
  require(path.isAbsolute(this.git(['remote','get-url','origin']).trim()),'fixture-only local origin');
 }
 git(args,{env={},input,allowFailure=false}={}){
  const r=spawnSync('git',['-C',this.directory,...args],{input,encoding:'utf8',timeout:30000,maxBuffer:2*1024*1024,env:{...process.env,...env,GIT_TERMINAL_PROMPT:'0'}});
  if(allowFailure)return {ok:r.status===0,stdout:r.stdout||''};
  require(r.status===0,'fixture Git operation failed '+args[0]);return r.stdout;
 }
 async reserve(name,record){
  require(/^sur-recovery-reserved-[a-f0-9]{40}$/.test(name)&&name==='sur-recovery-reserved-'+record.sourceSha&&['news','timeout'].includes(record.kind)&&record.workflow==='deploy-pages.yml','invalid exact reservation record');
  const file='reservations/'+name+'.json';
  for(let i=0;i<3;i++){
   this.git(['fetch','--no-tags','origin',REF]);const head=this.git(['rev-parse','FETCH_HEAD']).trim();
   require(/^[a-f0-9]{40}$/.test(head),'invalid history head');
   if(this.git(['cat-file','-e',head+':'+file],{allowFailure:true}).ok)return false;
   const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'pheme-recovery-index-'));fs.chmodSync(tmp,0o700);
   const env={GIT_INDEX_FILE:path.join(tmp,'index'),GIT_AUTHOR_NAME:'PHEME synthetic recovery fixture',GIT_AUTHOR_EMAIL:'fixture@example.invalid',GIT_COMMITTER_NAME:'PHEME synthetic recovery fixture',GIT_COMMITTER_EMAIL:'fixture@example.invalid'};
   try{
    this.git(['read-tree',head],{env});
    const oid=this.git(['hash-object','-w','--stdin'],{env,input:JSON.stringify({sourceSha:record.sourceSha,kind:record.kind,workflow:record.workflow})+'\n'}).trim();
    this.git(['update-index','--add','--cacheinfo','100644,'+oid+','+file],{env});
    const tree=this.git(['write-tree'],{env}).trim();const commit=this.git(['commit-tree',tree,'-p',head],{env,input:'Reserve immutable one-shot PHEME recovery\n'}).trim();
    // No force; an independent writer with the same prior tip cannot overwrite.
    if(this.git(['push','--porcelain','origin',commit+':'+REF],{allowFailure:true}).ok)return true;
    this.git(['fetch','--no-tags','origin',REF]);require(this.git(['rev-parse','FETCH_HEAD']).trim()!==head,'reservation push denied');
   }finally{fs.rmSync(tmp,{recursive:true,force:true})}
  }
  throw Error('reservation contention exceeded bound');
 }
}
