import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {spawnSync} from 'node:child_process';
test('draft activation contains immutable official artifact names and literal false gates; no hidden publisher invocation',()=>{
 const ordinary=fs.readFileSync('.github/workflows/deploy-pages.yml','utf8'),news=fs.readFileSync('.github/workflows/news-refresh.yml','utf8');
 for(const name of ['Confirm exact event checkout','Stage prior verified PHEME v2 feed','Confirm exact normal public bytes','Upload qualified PHEME static source','Freeze exact PHEME signing request','Publish immutable SUR signing request','Read immutable signed result from protected central pull authority']){
  const item=ordinary.split('- name: '+name+'\n')[1];assert(item,name+' missing');assert(item.split('\n').slice(0,3).some(l=>l.includes('if: ${{ false }}')),name+' activation not hard-held');
 }
 assert(ordinary.includes('name: pheme-sur-qualified-${{ github.run_id }}-${{ github.run_attempt }}'));
 assert(ordinary.includes('name: pheme-sur-request-${{ github.run_id }}-${{ github.run_attempt }}'));
 assert(ordinary.includes('name: github-pages-pheme-v2-${{ github.run_id }}-${{ github.run_attempt }}'));
 assert.match(ordinary,/publish-pheme-v2-held:\n\s+name:.*\n\s+if: \$\{\{ false \}\}/);
 assert.match(news,/Stage prior verified PHEME v2 feed without signing \(HELD\)\n\s+if: \$\{\{ false \}\}/);
 assert.match(news,/fresh-normal-recovery-held:\n\s+if: \$\{\{ false \}\}/);
 assert(!news.includes('Publish immutable SUR signing request'));
});
test('held CLI exits before network/history/state operations regardless of external enable variable',()=>{
 const r=spawnSync(process.execPath,['scripts/pheme-app-publisher-held.mjs','persist-pending-and-stage-overlay'],{encoding:'utf8',env:{...process.env,PHEME_SUR_V2_ENABLED:'true',PHEME_SUR_V2_PUBLIC_SPKI_B64:'synthetic-invalid'}});
 assert.equal(r.status,0,r.stderr);assert.match(r.stdout,/held; no network\/history\/publication access/);
});
