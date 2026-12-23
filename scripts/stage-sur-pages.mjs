// Additive Pages staging. Never signs, rewrites, deletes or reads user web content.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
const PIN='MFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAEA0fCB3qZud+CflzAu+VH17+TOp1UrrFOyNGmkoZ/ItM9VtG+VlQ0r2mcIgtsjUJslwfSAM+UXjkCVZmDCjR/wA==';
const KEY_ID='somniel-sur-2026-1';
const sha=b=>crypto.createHash('sha256').update(b).digest('hex');
const file=filename=>{if(!fs.lstatSync(filename).isFile())throw Error('Not a regular SUR file: '+filename);return fs.readFileSync(filename);};
function canonical(v){
 if(v===null||typeof v==='boolean'||typeof v==='string')return JSON.stringify(v);
 if(typeof v==='number'){if(!Number.isSafeInteger(v))throw Error('Unsafe number');return JSON.stringify(v);}
 if(Array.isArray(v))return '['+v.map(canonical).join(',')+']';
 if(!v||typeof v!=='object')throw Error('Unsupported manifest value');
 return '{'+Object.keys(v).sort().map(k=>JSON.stringify(k)+':'+canonical(v[k])).join(',')+'}';
}
const source=path.resolve(process.argv[2]||'sur'),dist=path.resolve(process.argv[3]||'dist');
const raw=file(path.join(source,'stable.json')),manifest=JSON.parse(raw);
const {signature,...signed}=manifest;
if(manifest.schemaVersion!==2||manifest.appId!=='pheme'||manifest.channel!=='stable'||signature?.keyId!==KEY_ID||signature?.algorithm!=='ecdsa-p256-sha256')throw Error('Wrong Pheme signed channel');
const publicKey=crypto.createPublicKey({key:Buffer.from(PIN,'base64'),type:'spki',format:'der'});
if(!crypto.verify('sha256',Buffer.from(canonical(signed)),publicKey,Buffer.from(signature.value,'base64')))throw Error('Invalid Pheme manifest signature');
const objects=new Map();
for(const hash of fs.readdirSync(path.join(source,'objects'))){
 if(!/^[0-9a-f]{64}$/.test(hash))throw Error('Unexpected object name');
 const bytes=file(path.join(source,'objects',hash));if(sha(bytes)!==hash)throw Error('Corrupt object '+hash);
 objects.set(hash,bytes);
}
if(!Array.isArray(manifest.files)||!manifest.files.length)throw Error('No manifest files');
let total=0;for(const f of manifest.files){
 if(!Number.isSafeInteger(f.sizeBytes)||f.sizeBytes<0||!objects.has(f.sha256)||objects.get(f.sha256).length!==f.sizeBytes)throw Error('Missing or mismatched object '+f.sha256);
 total+=f.sizeBytes;
}
if(total!==manifest.totalSizeBytes)throw Error('Manifest byte count mismatch');
fs.mkdirSync(dist,{recursive:true});
if(fs.existsSync(path.join(dist,'sur')))throw Error('Unexpected existing dist/sur; refuse overwrite');
const staging=fs.mkdtempSync(path.join(dist,'.sur-stage-'));
try {
 fs.mkdirSync(path.join(staging,'objects'));
 for(const [hash,bytes] of objects)fs.writeFileSync(path.join(staging,'objects',hash),bytes);
 fs.writeFileSync(path.join(staging,'stable.json'),raw);
 fs.renameSync(staging,path.join(dist,'sur'));
}catch(e){fs.rmSync(staging,{recursive:true,force:true});throw e;}
console.log('Preserved verified PHEME signed SUR release '+manifest.releaseId+'; '+objects.size+' content-addressed objects.');