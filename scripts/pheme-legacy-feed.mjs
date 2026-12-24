#!/usr/bin/env node
// PHEME-only content publisher, never signs or bundles news/stories.json / sw.js.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {KEY_ID,PINNED_B64,sha256,canonical,verify,validate} from './pheme-sur-protocol.mjs';

export const BLOB_BASE='https://marcusdhaynes.github.io/Pheme/sur/objects/';
export const FIXED_FILES=['app.js','icon.svg','index.html','manifest.webmanifest','news-engine.js','styles.css','updates/updates.css','updates/updates.js'];
const regular=p=>{if(!fs.lstatSync(p).isFile())throw Error('Not a regular file: '+p);return fs.readFileSync(p);};
const directory=p=>{if(!fs.lstatSync(p).isDirectory())throw Error('Not a directory: '+p);};
const trusted=pin=>({[KEY_ID]:crypto.createPublicKey({key:Buffer.from(pin,'base64'),format:'der',type:'spki'})});
function assertChannel(m,raw,pin){
 const v=validate(m,{rawBytes:raw.length});
 if(!v.ok)throw Error('Invalid signed manifest: '+v.errors.join('; '));
 if(m.appId!=='pheme'||m.channel!=='stable'||m.blobBaseUrl!==BLOB_BASE||m.entrypoint!=='index.html'||m.signature?.keyId!==KEY_ID||m.buildNumber>2147483647||m.bridge.min!==1||m.bridge.max!==1||m.minNativeVersion!=='1.0.0'||m.minSurVersion!=='0.1.0'||m.expiresAt!==null||m.rollout.percent!==100||canonical(m.health)!==canonical({timeoutMs:8000,requiredChecks:['booted','pheme-news-object']}))throw Error('Unexpected PHEME channel policy');
 if(m.files.some(f=>f.path==='sw.js'||f.path.startsWith('news/')||f.path.startsWith('sur/')||!FIXED_FILES.includes(f.path)&&!/^data\/[a-zA-Z0-9._-]+\.json$/.test(f.path)))throw Error('Unexpected PHEME payload file');
 if(!verify(m,trusted(pin)))throw Error('Invalid PHEME signature');
}
export function readPrior(dir,pin=PINNED_B64){
 directory(dir);directory(path.join(dir,'objects'));
 const raw=regular(path.join(dir,'stable.json')),manifest=JSON.parse(raw);
 assertChannel(manifest,raw,pin);
 const objects=new Map();
 for(const hash of fs.readdirSync(path.join(dir,'objects'))){
  if(!/^[0-9a-f]{64}$/.test(hash))throw Error('Unexpected object name');
  const data=regular(path.join(dir,'objects',hash));
  if(sha256(data)!==hash)throw Error('Corrupt prior object '+hash);
  objects.set(hash,data);
 }
 for(const f of manifest.files)if(objects.get(f.sha256)?.length!==f.sizeBytes)throw Error('Missing prior object '+f.sha256);
 return {manifest,raw,objects};
}

