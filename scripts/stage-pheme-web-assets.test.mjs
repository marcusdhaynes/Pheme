import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import assert from 'node:assert/strict';
import test from 'node:test';
import {stageWebAssets,WEB_ASSETS} from './stage-pheme-web-assets.mjs';
const source=path.resolve('.');
function fixture(t){
 const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'pheme-assets-'));t.after(()=>fs.rmSync(tmp,{recursive:true,force:true}));
 const dist=path.join(tmp,'dist');fs.mkdirSync(dist);
 return {tmp,dist};
}
test('all six exact web assets staged without overwriting legacy pointer/objects or normal web/news files',t=>{
 const {dist}=fixture(t);
 for(const p of ['index.html','sw.js','news/stories.json','sur/stable.json','sur/objects/original']){
  fs.mkdirSync(path.dirname(path.join(dist,p)),{recursive:true});fs.writeFileSync(path.join(dist,p),p);
 }
 const html=fs.readFileSync(path.join(source,'index.html'),'utf8');
 for(const p of WEB_ASSETS.filter(p=>p.startsWith('updates/')))assert(html.includes('./'+p));
 stageWebAssets(source,dist);
 for(const p of WEB_ASSETS)assert.deepEqual(fs.readFileSync(path.join(dist,p)),fs.readFileSync(path.join(source,p)));
 for(const p of ['index.html','sw.js','news/stories.json','sur/stable.json','sur/objects/original'])assert.equal(fs.readFileSync(path.join(dist,p),'utf8'),p);
 assert.throws(()=>stageWebAssets(source,dist),/collision/);
});
test('reject symlinked source and output paths before staging',t=>{
 const {tmp,dist}=fixture(t);const src=path.join(tmp,'src');fs.mkdirSync(src);
 fs.symlinkSync(path.join(source,'data'),path.join(src,'data'));fs.mkdirSync(path.join(src,'updates'));
 assert.throws(()=>stageWebAssets(src,dist),/source directory/);
 fs.symlinkSync(tmp,path.join(dist,'data'));assert.throws(()=>stageWebAssets(source,dist),/unsafe output/);
 assert(!fs.existsSync(path.join(dist,'updates')));
});
test('both normal and news workflows stage asset helper prior to legacy SUR staging',()=>{
 for(const p of ['.github/workflows/deploy-pages.yml','.github/workflows/news-refresh.yml']){
  const s=fs.readFileSync(p,'utf8');
  assert.equal(s.split('node scripts/stage-pheme-web-assets.mjs . dist').length,2);
  assert(s.indexOf('node scripts/stage-pheme-web-assets.mjs . dist')<s.indexOf('node scripts/stage-sur-pages.mjs sur dist'));
 }
});
