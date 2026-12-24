import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
export const WEB_ASSETS=['data/countries.json','data/outlets.json','data/political-groups.json','data/sections.json','updates/updates.css','updates/updates.js'];
export function stageWebAssets(root,dist){
 const paths=WEB_ASSETS.map(rel=>[rel,path.join(root,rel),path.join(dist,rel)]);
 if(!fs.lstatSync(dist).isDirectory())throw Error('dist must be a directory');
 for(const dir of ['data','updates']){
  if(!fs.lstatSync(path.join(root,dir)).isDirectory())throw Error('source directory required');
  const p=path.join(dist,dir);
  if(fs.existsSync(p)&&!fs.lstatSync(p).isDirectory())throw Error('unsafe output directory');
 }
 for(const [rel,src,dst] of paths){
  if(!fs.lstatSync(src).isFile()||fs.existsSync(dst))throw Error('unsafe asset or output collision: '+rel);
 }
 for(const [,src,dst] of paths){
  fs.mkdirSync(path.dirname(dst),{recursive:true});
  fs.copyFileSync(src,dst,fs.constants.COPYFILE_EXCL);
 }
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 if(process.argv.length!==4)throw Error('usage: stage-pheme-web-assets.mjs source dist');
 stageWebAssets(process.argv[2],process.argv[3]);
}
