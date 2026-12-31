import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {Readable} from 'node:stream';
import {withEvidenceDirectory,spoolVerified,unzipVerifiedMember,verifyTarInventory,tarBudget,verifyStream,digest,diskSpace,idleChunks} from './pheme-stream-evidence.mjs';
function run(c,args,opts={}){const r=spawnSync(c,args,{...opts,encoding:'utf8'});assert.equal(r.status,0,r.stderr)}
test('140MiB qualified payload, two >25MiB GitHub-compatible objects, streamed compressed ZIP/TAR with no fixed content budget',async()=>withEvidenceDirectory(async dir=>{
 const size=70*1024*1024;
 const pri=path.join(dir,'source');fs.mkdirSync(path.join(pri,'data'),{recursive:true});
 for(const p of ['data/a.bin','b.bin']){const f=path.join(pri,p);fs.writeFileSync(f,'');fs.truncateSync(f,size)}
 const tar=path.join(dir,'artifact.tar'),z=path.join(dir,'fixture.zip');
 run('tar',['--format=ustar','-cf',tar,'-C',pri,'data','b.bin']);
 run('zip',['-q','-j',z,tar]);
 const zipped=fs.readFileSync(z),downloaded=path.join(dir,'downloaded.zip'),out=path.join(dir,'member.tar');
 await spoolVerified(fs.createReadStream(z),downloaded,zipped.length,digest(zipped));
 const zero=Buffer.alloc(size),inventory=new Map([['data/a.bin',zero],['b.bin',zero]]);
 assert.ok(tarBudget(inventory)>128*1024*1024);
 await assert.rejects(unzipVerifiedMember(downloaded,path.join(dir,'bomb.tar'),'artifact.tar',1024),/inventory-derived budget/);
 await unzipVerifiedMember(downloaded,out,'artifact.tar',tarBudget(inventory));
 assert.equal(verifyTarInventory(out,inventory),true);
 assert.throws(()=>verifyTarInventory(out,new Map([['data/a.bin',zero],['unexpected.bin',zero]])),/unexpected path/);
 const bad=Buffer.from(zero);bad[0]=1;
 assert.throws(()=>verifyTarInventory(out,new Map([['data/a.bin',bad],['b.bin',zero]])),/digest mismatch/);
 assert.throws(()=>diskSpace(dir,Number.MAX_SAFE_INTEGER),/insufficient temporary disk/);
}));
test('streamed exact bytes fail closed on short, overrun and wrong digest, partial spool removed',async()=>withEvidenceDirectory(async dir=>{
 const f=path.join(dir,'archive'),b=Buffer.from('real');
 await assert.rejects(spoolVerified(Readable.from([b]),f,b.length+1,digest(b)),/length\/digest mismatch/);
 assert.equal(fs.existsSync(f),false);
 await assert.rejects(spoolVerified(Readable.from([b]),f,b.length-1,digest(b)),/exceeds/);
 assert.equal(fs.existsSync(f),false);
 await assert.rejects(spoolVerified(Readable.from([b]),f,b.length,digest('fake')),/length\/digest mismatch/);
 assert.equal(fs.existsSync(f),false);
 assert.deepEqual(await verifyStream(Readable.from([b.subarray(0,1),b.subarray(1)]),b.length,digest(b)),{size:b.length,sha256:digest(b)});
 await assert.rejects(verifyStream(Readable.from([b]),b.length-1,digest(b)),/exceeds/);
 await assert.rejects(verifyStream(Readable.from([b]),b.length+1,digest(b)),/length mismatch/);
}));
test('TAR traversal, symlink, duplicate and exact inventory rejected before extracting anything',async()=>withEvidenceDirectory(async dir=>{
 const file=path.join(dir,'a'),tar=path.join(dir,'archive.tar');fs.writeFileSync(file,'ok');
 run('tar',['--format=ustar','-cf',tar,'-C',dir,'a']);
 const raw=fs.readFileSync(tar),mutate=(name,mode)=>{const b=Buffer.from(raw);b.fill(0,0,100);b.write(name);if(mode)b[156]=mode;b.fill(32,148,156);let sum=0;for(let i=0;i<512;i++)sum+=b[i];b.write(sum.toString(8).padStart(6,'0')+'\0 ',148);fs.writeFileSync(tar,b)};
 mutate('../bad');assert.throws(()=>verifyTarInventory(tar,new Map([['a',Buffer.from('ok')]])),/unsafe path/);
 mutate('a',50);assert.throws(()=>verifyTarInventory(tar,new Map([['a',Buffer.from('ok')]])),/non-regular member/);
 // Two canonical members with the same name must not pass even if hashes match.
 fs.writeFileSync(tar,Buffer.concat([raw.subarray(0,1024),raw.subarray(0,1024),Buffer.alloc(1024)]));
 assert.throws(()=>verifyTarInventory(tar,new Map([['a',Buffer.from('ok')]])),/duplicate/);
}));

test('progressing streams are not limited by whole-transfer elapsed time, idle reads time out',async()=>{
 const chunks=[];const stream=async function*(){for(let i=0;i<4;i++){await new Promise(r=>setTimeout(r,20));yield Buffer.from("x")}};
 for await(const b of idleChunks(stream(),50))chunks.push(b);assert.equal(Buffer.concat(chunks).toString(),'xxxx');
 const stalled=async function*(){await new Promise(r=>setTimeout(r,150));yield Buffer.from("x")};
 await assert.rejects(async()=>{for await(const _ of idleChunks(stalled(),25)){}},/stalled/);
});
