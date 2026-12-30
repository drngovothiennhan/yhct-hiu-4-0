import assert from 'node:assert/strict';
import {mock} from 'node:test';
import {retryStudyRead} from '../src/services/retryStudyRead.ts';
const limited=()=>new Response(null,{status:429,headers:{'Retry-After':'15'}});
const flush=()=>new Promise(resolve=>setImmediate(resolve));
mock.timers.enable({apis:['setTimeout']});
try{
  for(const status of [429,502,503,504]){
    let calls=0;
    const pending=retryStudyRead(async()=>++calls===1?(status===429?limited():new Response(null,{status})):new Response('ok'),new AbortController().signal);
    await flush();
    mock.timers.tick(2900);
    assert.equal(calls,1);
    mock.timers.tick(15000);
    assert.equal((await pending).status,200);
    assert.equal(calls,2);
  }
  for(const r of [new Response(null,{status:403}),new Response(null,{status:429}),new Response(null,{status:429,headers:{'Retry-After':'90'}})]){
    let calls=0;
    assert.equal(await retryStudyRead(async()=>{calls++;return r},new AbortController().signal),r);
    assert.equal(calls,1);
  }
  let calls=0;
  const controller=new AbortController();
  const aborted=retryStudyRead(async()=>{calls++;return limited()},controller.signal);
  await flush();
  controller.abort();
  await assert.rejects(aborted,{name:'AbortError'});
  mock.timers.tick(60000);
  assert.equal(calls,1);
  console.log('Study retry: bounded, honors backpressure and cancellation');
}finally{mock.timers.reset()}
