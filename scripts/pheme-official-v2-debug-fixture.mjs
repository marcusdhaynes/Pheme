// Disposable Android runtime fixture, no production signing key or network.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {buildManifest,sign,verify,validate,sha256} from './pheme-official-v2-debug-protocol.mjs';
const [mode,root,assets]=process.argv.slice(2);
assert(process.env.RUNNER_ENVIRONMENT==='github-hosted','hosted synthetic runner only');
const BASE='http://127.0.0.1:18765/sur-v2/objects/',KEY='pheme-sur-2026-1';
if(mode==='prepare'){
 assert(root&&assets&&!fs.existsSync(root),'fresh fixture directory required');
 fs.mkdirSync(root,{recursive:true});
 const {privateKey,publicKey}=crypto.generateKeyPairSync('ec',{namedCurve:'prime256v1'});
 const wrong=crypto.generateKeyPairSync('ec',{namedCurve:'prime256v1'});
 fs.writeFileSync(path.join(root,'pin.txt'),publicKey.export({type:'spki',format:'der'}).toString('base64'));
 const files=['app.js','data/countries.json','data/outlets.json','data/political-groups.json','data/sections.json','icon.svg','index.html','manifest.webmanifest','news-engine.js','styles.css','updates/updates.css','updates/updates.js'];
 const releases={},objects=new Map();
 for(const [name,buildNumber,marker] of [['first',1000000,'PHEME SUR fixture ONE'],['delta',1000001,'PHEME SUR fixture TWO'],['corrupt',1000002,'PHEME SUR fixture CORRUPT'],['wrong',1000003,'PHEME SUR fixture WRONG']]){
  const input=files.map(p=>{
   let b=fs.readFileSync(path.join(assets,p));
   if(p==='index.html'){
    let html=b.toString('utf8');assert(html.includes('</body>'));
    html=html.replace('</body>','<div role="status" aria-label="'+marker+'" style="position:fixed;bottom:8px;left:8px;z-index:2147483646;background:#fff;color:#000;padding:4px;pointer-events:none">'+marker+'</div></body>');
    b=Buffer.from(html);
   }
   return {path:p,kind:p.startsWith('data/')?'content':'interface',data:b};
  });
  const built=buildManifest({appId:'pheme',files:input,version:'1.0.0',buildNumber,createdAt:new Date().toISOString().replace(/\.\d{3}Z$/,'Z'),blobBaseUrl:BASE,entrypoint:'index.html',health:{timeoutMs:8000,requiredChecks:['booted','pheme-news-object']}});
  built.manifest.releaseId+='-'+buildNumber;
  const manifest=sign(built.manifest,name==='wrong'?wrong.privateKey:privateKey,KEY);
  assert(validate(manifest,{allowLoopback:true}).ok);
  assert.equal(verify(manifest,{[KEY]:publicKey}),name!=='wrong');
  for(const [hash,b] of built.objects){assert.equal(sha256(b),hash);objects.set(hash,b);}
  releases[name]={manifest,marker,indexHash:manifest.files.find(f=>f.path==='index.html').sha256,objectCount:manifest.files.length};
 }
 fs.mkdirSync(path.join(root,'objects'));
 for(const [hash,bytes] of objects)fs.writeFileSync(path.join(root,'objects',hash),bytes);
 fs.writeFileSync(path.join(root,'releases.json'),JSON.stringify(releases));
 fs.writeFileSync(path.join(root,'mode'),'first');
 console.log('Prepared disposable signed manifests and public fixture pin; private keys discarded');
}else if(mode==='serve'){
 assert(root);
 const releases=JSON.parse(fs.readFileSync(path.join(root,'releases.json')));
 const log=entry=>fs.appendFileSync(path.join(root,'requests.jsonl'),JSON.stringify(entry)+'\n');
 const server=createServer((req,res)=>{
  const mode=fs.readFileSync(path.join(root,'mode'),'utf8').trim(),r=releases[mode==='rollback'?'first':mode];assert(r);
  const record=(status)=>log({mode,path:req.url,status,ifNoneMatch:req.headers['if-none-match']||null});
  if(req.method!=='GET'){record(405);res.writeHead(405);res.end();return}
  if(req.url==='/sur-v2/stable.json'){
    const b=Buffer.from(JSON.stringify(r.manifest)),etag='"'+sha256(b)+'"';
    if(req.headers['if-none-match']===etag){record(304);res.writeHead(304,{ETag:etag});res.end();return;}
    record(200);res.writeHead(200,{'Content-Type':'application/json','Content-Length':b.length,ETag:etag});res.end(b);return;
  }
  const obj=req.url?.match(/^\/sur-v2\/objects\/([a-f0-9]{64})$/);
  if(obj){
   let b;
   try{b=fs.readFileSync(path.join(root,'objects',obj[1]));}catch{record(404);res.writeHead(404);res.end();return}
   if(mode==='corrupt'&&obj[1]===r.indexHash){b=Buffer.from(b);b[0]^=1;}
   record(200);res.writeHead(200,{'Content-Length':b.length,'Content-Type':'application/octet-stream'});res.end(b);return;
  }
  if(req.url==='/news/stories.json'){
    const b=Buffer.from(JSON.stringify({events:[],diagnostics:{searchedCountries:194},generatedAt:'2026-12-23T00:00:00Z'}));
    record(200);res.writeHead(200,{'Content-Type':'application/json','Content-Length':b.length});res.end(b);return;
  }
  record(404);res.writeHead(404);res.end();
 });
 server.listen(18765,'127.0.0.1',()=>{fs.writeFileSync(path.join(root,'ready'),'yes');console.log('Disposable fixture listening only on localhost')});
}else throw Error('prepare or serve expected');
