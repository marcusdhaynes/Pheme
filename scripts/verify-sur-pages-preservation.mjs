import fs from 'node:fs';import os from 'node:os';import path from 'node:path';import {execFileSync} from 'node:child_process';import assert from 'node:assert/strict';import crypto from 'node:crypto';
const src=path.resolve(process.argv[2]||'legacy-source'),helper=path.resolve('scripts/stage-sur-pages.mjs'),dir=fs.mkdtempSync(path.join(os.tmpdir(),'pheme-sur-pages-qualify-'));
const sha=b=>crypto.createHash('sha256').update(b).digest('hex');
const web=['index.html','styles.css','app.js','news-engine.js','sw.js','icon.svg','manifest.webmanifest','news/stories.json','.nojekyll'];
const inventory=d=>Object.fromEntries(web.map(p=>[p,sha(fs.readFileSync(path.join(d,p)))]));
function simulate(name,wf){
 assert.match(fs.readFileSync(wf,'utf8'),/cp news\/stories\.json dist\/news\/stories\.json\s+node scripts\/stage-sur-pages\.mjs sur dist\s+build_id=/,wf+' does not invoke helper directly in staging path');
 const dist=path.join(dir,name);fs.mkdirSync(path.join(dist,'news'),{recursive:true});
 for(const p of web.filter(p=>p!=='.nojekyll'))fs.copyFileSync(path.join(src,p),path.join(dist,p));
 const id=execFileSync('git',['-C',src,'rev-parse','HEAD'],{encoding:'utf8'}).trim();
 fs.writeFileSync(path.join(dist,'sw.js'),fs.readFileSync(path.join(dist,'sw.js'),'utf8').replaceAll('SOMNIEL_SHELL_BUILD',id));
 fs.writeFileSync(path.join(dist,'.nojekyll'),'');
 const before=inventory(dist);
 execFileSync('node',[helper,path.join(src,'sur'),dist],{stdio:'inherit'});
 assert.deepEqual(inventory(dist),before,'Non-SUR website/news bytes changed');
 assert.deepEqual(fs.readFileSync(path.join(dist,'sur','stable.json')),fs.readFileSync(path.join(src,'sur','stable.json')));
 const names=fs.readdirSync(path.join(src,'sur','objects')).sort();
 assert.deepEqual(fs.readdirSync(path.join(dist,'sur','objects')).sort(),names);
 for(const n of names)assert.deepEqual(fs.readFileSync(path.join(dist,'sur','objects',n)),fs.readFileSync(path.join(src,'sur','objects',n)));
 console.log('PASS '+name+': '+web.length+' web/news files byte-identical; existing signed manifest and '+names.length+' content objects byte-identical.');
}
try{
 simulate('ordinary','.github/workflows/deploy-pages.yml');simulate('news-refresh','.github/workflows/news-refresh.yml');
 const tamper=path.join(dir,'tamper');fs.cpSync(path.join(src,'sur'),tamper,{recursive:true});
 const hash=fs.readdirSync(path.join(tamper,'objects'))[0];fs.appendFileSync(path.join(tamper,'objects',hash),'tamper');
 const badDist=path.join(dir,'bad');fs.mkdirSync(badDist);fs.writeFileSync(path.join(badDist,'existing-web.txt'),'untouched');
 assert.throws(()=>execFileSync('node',[helper,tamper,badDist],{stdio:'pipe'}));
 assert.equal(fs.existsSync(path.join(badDist,'sur')),false);assert.equal(fs.readFileSync(path.join(badDist,'existing-web.txt'),'utf8'),'untouched');
 console.log('PASS corrupt signed object rejected without altered web files or public staging.');
}finally{fs.rmSync(dir,{recursive:true,force:true});}
