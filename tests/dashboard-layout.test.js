import test from 'node:test';
import assert from 'node:assert/strict';
import {LayoutStore,emptyLayout,ordered,validateOrder} from '../dashboard-layout.js';
function fixture(){let rows=null;const calls=[];const api={async request(path,options){calls.push({path,options});if(path.startsWith('?'))return {sheets:rows?[{properties:{title:'DataIndeling',sheetId:872000}}]:[]};if(!options)return {values:rows};const body=JSON.parse(options.body);if(path===':batchUpdate'){assert.equal(body.requests.length,2);assert.equal(body.requests[0].addSheet.properties.sheetId,body.requests[1].updateCells.range.sheetId);rows=body.requests[1].updateCells.rows.map(r=>r.values.map(v=>v.userEnteredValue.stringValue));}else {const row=Number(decodeURIComponent(path).match(/!B(\d+)/)[1])-1;rows[row][1]=body.values[0][0];}return {};}};return {store:new LayoutStore(api),api,calls,get rows(){return rows;}};}
test('ordering uses stable IDs, tolerates removed IDs and appends new cards without mutating input',()=>{const items=[{id:'new'},{id:'b'},{id:'a'}];assert.deepEqual(ordered(items,['a','removed','b']).map(x=>x.id),['a','b','new']);assert.deepEqual(items.map(x=>x.id),['new','b','a']);});
test('missing layout is a read-only default; first reorder creates a complete sheet atomically',async()=>{const f=fixture();assert.deepEqual(await f.store.read(),emptyLayout());assert.equal(f.calls.filter(c=>c.options).length,0);const saved=await f.store.save('sections',['charts','goals','jlpt-hours']);assert.deepEqual(saved.sections,['charts','goals','jlpt-hours']);assert.equal(f.rows.length,4);assert.equal(f.calls.filter(c=>c.options).length,1);});
test('reordering one collection preserves the others and survives reload and repeated saves',async()=>{const f=fixture();await f.store.save('charts',['b','a']);await f.store.save('goals',['g2','g1']);await f.store.save('sections',['charts','goals','jlpt-hours']);await f.store.save('charts',['a','b']);await f.store.save('charts',['a','b']);const saved=await new LayoutStore(f.api).read();assert.deepEqual(saved,{sections:['charts','goals','jlpt-hours'],goals:['g2','g1'],charts:['a','b']});const writes=f.calls.filter(c=>c.options&&c.path!==':batchUpdate');assert.ok(writes.every(c=>c.options.method==='PUT'&&decodeURIComponent(c.path).includes('!B')));});
test('temporarily absent archived IDs are retained without changing visible order',async()=>{const f=fixture();await f.store.save('goals',['a','archived','b']);await f.store.save('goals',['b','a']);assert.deepEqual((await f.store.read()).goals,['b','a','archived']);});
test('invalid or duplicate IDs and corrupt layout prevent writes',async()=>{const f=fixture();for(const [kind,ids] of [['other',[]],['charts',['a','a']],['goals',[null]],['sections',['goals']],['sections',['goals','unknown']]])await assert.rejects(()=>f.store.save(kind,ids),/Ongeldige/);assert.equal(f.calls.length,0);await f.store.save('charts',['a']);f.rows[2][1]='invalid';const previous=f.calls.filter(c=>c.options).length;await assert.rejects(()=>f.store.save('charts',['b']),/Ongeldige/);assert.equal(f.calls.filter(c=>c.options).length,previous);});

test('legacy section order inserts JLPT hours just after goals until a new order is saved',async()=>{
 const f=fixture();
 await f.store.save('charts',['a']);
 for(const old of [['goals','charts'],['charts','goals']]){
  f.rows[1][1]=JSON.stringify(old);
  const expected=[...old];
  expected.splice(expected.indexOf('goals')+1,0,'jlpt-hours');
  assert.deepEqual((await f.store.read()).sections,expected);
  assert.deepEqual(JSON.parse(f.rows[1][1]),old);
 }
 const moved=['jlpt-hours','charts','goals'];
 await f.store.save('sections',moved);
 assert.deepEqual((await f.store.read()).sections,moved);
});
