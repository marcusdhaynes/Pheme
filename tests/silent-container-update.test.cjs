const test=require('node:test'), assert=require('node:assert/strict'), fs=require('node:fs'),vm=require('node:vm');
test('signed-content native shell does not poll or display binary update ribbons',()=>{
 let network=0;
 const called=[];
 const ctx={window:{location:{hostname:'appassets.androidplatform.net'},PhemeContentUpdater:{enabled:()=>true}},document:{readyState:'complete',getElementById:()=>null},fetch(){network++;throw Error('Unexpected binary check');}};
 vm.runInNewContext(fs.readFileSync('updates/updates.js','utf8'),ctx);
 ctx.window.AppUpdates.check(()=>called.push('legacy UI'));
 assert.equal(network,0);assert.deepEqual(called,[]);
});
