// PHEME-only disk-backed evidence; no signing/network credentials.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import {Readable,Transform} from 'node:stream';
import {pipeline} from 'node:stream/promises';
import {createInflateRaw} from 'node:zlib';
const require=(v,m)=>{if(!v)throw Error(m)};
const safeSize=n=>Number.isSafeInteger(n)&&n>=0;
const add=(a,b)=>{const n=a+b;require(safeSize(a)&&safeSize(b)&&safeSize(n),'evidence size overflow');return n};
export const digest=data=>crypto.createHash('sha256').update(data).digest('hex');
const RESERVE=16*1024*1024;
export function diskSpace(dir,size){
 require(safeSize(size),'invalid declared content size');
 const s=fs.statfsSync(dir,{bigint:true}),free=s.bavail*s.bsize;
 require(free>=BigInt(size)+BigInt(RESERVE),'insufficient temporary disk; retry on available storage');
}
export async function withEvidenceDirectory(fn,base=os.tmpdir()){
 const dir=fs.mkdtempSync(path.join(base,'pheme-evidence-'));
 try{return await fn(dir)}finally{fs.rmSync(dir,{recursive:true,force:true})}
}
// Bound stalls, not the duration or byte count of healthy progressing transfers.
export async function fetchHeaders(fetchImpl,url,options={},timeout=20000){
 const control=new AbortController(),timer=setTimeout(()=>control.abort(Error('evidence headers timeout')),timeout);
 try{return await fetchImpl(url,{...options,signal:control.signal})}finally{clearTimeout(timer)}
}
export async function* idleChunks(body,timeout=30000){
 require(body&&typeof body[Symbol.asyncIterator]==='function','missing evidence stream');
 const it=body[Symbol.asyncIterator]();let done=false;
 try{while(true){let timer,item;try{item=await Promise.race([it.next(),new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('evidence stream stalled')),timeout)})])}finally{clearTimeout(timer)}
  if(item.done){done=true;return}yield item.value;
 }}finally{if(!done&&it.return)Promise.resolve(it.return()).catch(()=>{})}
}
export async function verifyStream(body,size,sha=null){
 require(safeSize(size)&&body,'missing declared evidence size/body');
 let n=0;const hash=crypto.createHash('sha256');
 for await(const b of idleChunks(body)){n=add(n,b.length);require(n<=size,'evidence exceeds verified declared size');hash.update(b)}
 const actual=hash.digest('hex');require(n===size,'evidence length mismatch');if(sha)require(actual===sha,'evidence digest mismatch');
 return {size:n,sha256:actual};
}
export async function spoolVerified(body,file,size,sha){
 require(safeSize(size)&&/^[0-9a-f]{64}$/.test(sha),'invalid immutable artifact size/digest');
 diskSpace(path.dirname(file),size);
 let n=0;const h=crypto.createHash('sha256');
 const guard=new Transform({transform(chunk,encoding,cb){try{n=add(n,chunk.length);require(n<=size,'archive exceeds immutable declared length');h.update(chunk);cb(null,chunk)}catch(e){cb(e)}}});
 try{
  await pipeline(Readable.from(idleChunks(body)),guard,fs.createWriteStream(file,{flags:'wx',mode:0o600}));
  require(n===size&&h.digest('hex')===sha,'immutable artifact length/digest mismatch');
 }catch(e){fs.rmSync(file,{force:true});throw e}
}
const read=(fd,off,n,total)=>{require(safeSize(off)&&safeSize(n)&&off+n<=total,'archive bounds');const b=Buffer.alloc(n);require(fs.readSync(fd,b,0,n,off)===n,'short archive read');return b};
const utf8=new TextDecoder('utf-8',{fatal:true});
const b16=(b,p)=>b.readUInt16LE(p),b32=(b,p)=>b.readUInt32LE(p);
const CRC_TABLE=Uint32Array.from({length:256},(_,v)=>{for(let i=0;i<8;i++)v=(v>>>1)^((v&1)?0xedb88320:0);return v>>>0});
export function tarBudget(expected){
 let n=0;
 for(const [p,b] of expected){require(typeof p==='string'&&safeSize(b.length),'bad exact expected inventory');n=add(n,Math.ceil(b.length/512)*512)}
 // Structural metadata budget is independent of content size. Classic USTAR
 // logical member count is bounded and exact path allowlisting follows.
 return add(n,(8192+2+20)*512);
}
export async function unzipVerifiedMember(zip,out,wanted,maxDeclaredMember){
 const total=fs.statSync(zip).size;require(total>=22&&safeSize(total),'ZIP size');
 const fd=fs.openSync(zip,'r');let meta;
 try{
  const e=read(fd,total-22,22,total);require(b32(e,0)===0x06054b50&&b16(e,4)===0&&b16(e,6)===0&&b16(e,8)===1&&b16(e,10)===1&&b16(e,20)===0,'ZIP EOCD');
  const c=b32(e,16),len=b32(e,12);require(c+len===total-22,'ZIP central length');
  const h=read(fd,c,46,total);require(b32(h,0)===0x02014b50,'ZIP central signature');
  const flags=b16(h,8),method=b16(h,10),crc=b32(h,16),packed=b32(h,20),size=b32(h,24);
  const names=b16(h,28),extra=b16(h,30),comment=b16(h,32),disk=b16(h,34),off=b32(h,42);
  const unixType=(b32(h,38)>>>16)&0xf000;
  require(off===0&&disk===0&&c+46+names+extra+comment===total-22&&(unixType===0||unixType===0x8000),'ZIP single regular member');
  require((flags&~0x808)===0&&(method===0||method===8)&&size<=maxDeclaredMember,'ZIP unsupported or exceeds exact inventory-derived budget');
  require(utf8.decode(read(fd,c+46,names,total))===wanted,'ZIP member name');
  const l=read(fd,0,30,total);require(b32(l,0)===0x04034b50&&b16(l,6)===flags&&b16(l,8)===method,'ZIP local record');
  const nl=b16(l,26),xl=b16(l,28);require(utf8.decode(read(fd,30,nl,total))===wanted,'ZIP local name');
  const start=30+nl+xl;let end=start+packed;require(end<=c,'ZIP packed size');
  if(flags&8){const d=read(fd,end,c-end,total),skip=d.length===16&&b32(d,0)===0x08074b50?4:0;require(d.length===skip+12&&b32(d,skip)===crc&&b32(d,skip+4)===packed&&b32(d,skip+8)===size,'ZIP descriptor')}
  else require(end===c&&b32(l,14)===crc&&b32(l,18)===packed&&b32(l,22)===size,'ZIP local size');
  require(packed>0||size===0,'ZIP empty packed member');meta={start,packed,size,method,crc};
 }finally{fs.closeSync(fd)}
 diskSpace(path.dirname(out),meta.size);
 let n=0,crc=0xffffffff;
 const guard=new Transform({transform(chunk,encoding,cb){try{n=add(n,chunk.length);require(n<=meta.size,'ZIP inflation exceeds declared member size');for(const b of chunk)crc=(crc>>>8)^CRC_TABLE[(crc^b)&255];cb(null,chunk)}catch(e){cb(e)}}});
 try{
  if(meta.packed===0)fs.writeFileSync(out,Buffer.alloc(0),{flag:'wx',mode:0o600});
  else await pipeline(fs.createReadStream(zip,{start:meta.start,end:meta.start+meta.packed-1}),...(meta.method===8?[createInflateRaw()]:[]),guard,fs.createWriteStream(out,{flags:'wx',mode:0o600}));
  require(n===meta.size&&((crc^0xffffffff)>>>0)===meta.crc,'ZIP declared member integrity');
 }catch(e){fs.rmSync(out,{force:true});throw e}
}
function field(h,p,n){const f=h.subarray(p,p+n),z=f.indexOf(0);return utf8.decode(z<0?f:f.subarray(0,z))}
function oct(h,p,n){const s=field(h,p,n).trim();require(/^[0-7]+$/.test(s),'TAR non-octal field');const v=parseInt(s,8);require(safeSize(v),'TAR numeric range');return v}
function safePath(name){return typeof name==='string'&&name.length<=512&&!name.startsWith('/')&&!name.includes('\\')&&!/[\x00-\x1f\x7f]/.test(name)&&name.split('/').every(s=>s&&!s.startsWith('.'))}
export function verifyTarInventory(file,expected){
 const total=fs.statSync(file).size;require(total%512===0&&total<=tarBudget(expected),'TAR exceeds exact inventory-derived bound');
 const fd=fs.openSync(file,'r'),seen=new Set(),found=new Set(),parents=new Set();
 for(const p of expected.keys()){let q=p;while(q.includes('/')){q=q.slice(0,q.lastIndexOf('/'));parents.add(q)}}
 let at=0,ended=false;
 try{
  while(at+512<=total){
   const h=read(fd,at,512,total);at+=512;
   if(h.every(v=>v===0)){require(at+512<=total,'TAR missing end block');while(at<total){const b=read(fd,at,Math.min(65536,total-at),total);require(b.every(v=>v===0),'TAR trailing bytes');at+=b.length}ended=true;break}
   require(h.subarray(257,262).toString('ascii')==='ustar','TAR unsupported format');
   let sum=0;for(let i=0;i<512;i++)sum+=i>=148&&i<156?32:h[i];require(sum===oct(h,148,8),'TAR checksum');
   const type=h[156];require(type===0||type===48||type===53,'TAR non-regular member');
   let name=field(h,0,100),prefix=field(h,345,155);if(prefix&&h[262]===0)name=prefix+'/'+name;
   if(name.startsWith('./'))name=name.slice(2);if(type===53&&name.endsWith('/'))name=name.slice(0,-1);
   const size=oct(h,124,12);
   if(type===53&&(!name||name==='.')){require(size===0,'TAR directory content');continue}
   require(safePath(name),'TAR unsafe path');const folded=name.toLowerCase();require(!seen.has(folded)&&seen.size<8192,'TAR duplicate/member limit');seen.add(folded);
   if(type===53){require(size===0&&parents.has(name),'TAR unexpected directory');continue}
   const b=expected.get(name);require(b&&b.length===size,'TAR unexpected path or exact declared size mismatch');
   const hash=crypto.createHash('sha256');let left=size;
   while(left){const n=Math.min(left,65536);const d=read(fd,at,n,total);hash.update(d);at+=n;left-=n}
   require(hash.digest('hex')===digest(b),'TAR exact source digest mismatch');found.add(name);
   const padding=(512-size%512)%512;if(padding){require(read(fd,at,padding,total).every(v=>v===0),'TAR nonzero padding');at+=padding}
  }
  require(ended&&found.size===expected.size&&found.size>0,'TAR incomplete exact inventory');return true;
 }finally{fs.closeSync(fd)}
}
