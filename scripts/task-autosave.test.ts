import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createSerialAutosave} from '../apps/web/src/lib/serial-autosave';

test('rapid edits during a save are drained in order without parallel requests',async()=>{
  let draft='first',saved='',active=0,max=0;
  let release!:()=>void;
  const gate=new Promise<void>(resolve=>{release=resolve;});
  const writes:string[]=[];
  const flush=createSerialAutosave({read:()=>draft,dirty:()=>draft!==saved,valid:()=>true,persist:async value=>{
    active++;max=Math.max(max,active);writes.push(value);
    if(value==='first')await gate;
    saved=value;active--;
  }});
  const first=flush();draft='latest';const close=flush();
  assert.equal(first,close);release();assert.equal(await close,true);
  assert.deepEqual(writes,['first','latest']);assert.equal(saved,'latest');assert.equal(max,1);
  await flush();assert.equal(writes.length,2);
});

test('failed request retains the dirty draft for explicit retry',async()=>{
  let saved='',fail=true;const draft='keep this text';
  const flush=createSerialAutosave({read:()=>draft,dirty:()=>draft!==saved,valid:()=>true,persist:async value=>{
    if(fail)throw Error('offline');saved=value;
  }});
  await assert.rejects(flush(),/offline/);assert.equal(saved,'');
  fail=false;assert.equal(await flush(),true);assert.equal(saved,draft);
});

test('empty titles remain editable without persisting an invalid snapshot',async()=>{
  let draft='';let saved='original';
  const flush=createSerialAutosave({read:()=>draft,dirty:()=>draft!==saved,valid:value=>!!value.trim(),persist:async value=>{saved=value;}});
  assert.equal(await flush(),false);assert.equal(saved,'original');
  draft='renamed';assert.equal(await flush(),true);assert.equal(saved,'renamed');
});
