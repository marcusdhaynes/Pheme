import {inflateRawSync} from 'node:zlib';
// Metadata-only timeout marker path; content archives use pheme-stream-evidence.
const ARCHIVE_MAX=2*1024*1024;
const utf8=new TextDecoder('utf-8',{fatal:true});
export function assert(ok,msg){if(!ok)throw Error(msg)}
function bounds(b,start,n){assert(Number.isSafeInteger(start)&&Number.isSafeInteger(n)&&start>=0&&n>=0&&start+n<=b.length,'archive bounds')}
function b16(b,p){bounds(b,p,2);return b.readUInt16LE(p)}
function b32(b,p){bounds(b,p,4);return b.readUInt32LE(p)}
function str(b,start,n){bounds(b,start,n);return utf8.decode(b.subarray(start,start+n))}
const CRC_TABLE=Uint32Array.from({length:256},(_,v)=>{for(let i=0;i<8;i++)v=(v>>>1)^((v&1)?0xedb88320:0);return v>>>0});
function crc32(bytes){let crc=0xffffffff;for(const value of bytes)crc=(crc>>>8)^CRC_TABLE[(crc^value)&255];return (crc^0xffffffff)>>>0}
export {crc32};
// Intentionally conservative classic ZIP reader: one expected file, no zip64,
// encryption, multi-volume, symlink, unexpected extra records or filesystem extraction.
export function singleZipMember(b,expected){
 assert(Buffer.isBuffer(b)&&b.length<=ARCHIVE_MAX&&b.length>=22,'ZIP size');
 const e=b.length-22;
 assert(b32(b,e)===0x06054b50&&b16(b,e+4)===0&&b16(b,e+6)===0&&b16(b,e+8)===1&&b16(b,e+10)===1&&b16(b,e+20)===0,'ZIP EOCD');
 const c=b32(b,e+16), len=b32(b,e+12);assert(c+len===e,'ZIP central length');
 assert(b32(b,c)===0x02014b50,'ZIP central signature');
 const flags=b16(b,c+8), method=b16(b,c+10), crc=b32(b,c+16), packed=b32(b,c+20), size=b32(b,c+24);
 const names=b16(b,c+28), extra=b16(b,c+30), comment=b16(b,c+32), disk=b16(b,c+34), off=b32(b,c+42);
 assert(off===0&&disk===0&&c+46+names+extra+comment===e,'ZIP single member');
 assert((flags&~0x808)===0&&(method===0||method===8)&&size<=ARCHIVE_MAX&&packed<=ARCHIVE_MAX,'ZIP unsupported');
 assert(str(b,c+46,names)===expected,'ZIP member name');
 assert(b32(b,0)===0x04034b50&&b16(b,6)===flags&&b16(b,8)===method,'ZIP local record');
 const nl=b16(b,26), xl=b16(b,28);assert(str(b,30,nl)===expected,'ZIP local name');
 const start=30+nl+xl;bounds(b,start,packed);let end=start+packed;
 if(flags&8){
   if(b32(b,end)===0x08074b50)end+=4;
   assert(b32(b,end)===crc&&b32(b,end+4)===packed&&b32(b,end+8)===size,'ZIP descriptor');
   assert(end+12===c,'ZIP descriptor bounds');
 }else{
   assert(end===c&&b32(b,14)===crc&&b32(b,18)===packed&&b32(b,22)===size,'ZIP local size');
 }
 const data=b.subarray(start,start+packed);
 const out=method===0?data:inflateRawSync(data,{maxOutputLength:ARCHIVE_MAX});
 assert(out.length===size&&crc32(out)===crc,'ZIP integrity');
 return out;
}
