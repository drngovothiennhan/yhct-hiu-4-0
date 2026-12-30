import assert from 'node:assert/strict';
import {handleStudyAssistant} from '../api/_lib/study-assistant-handler.js';
const key='s'.repeat(48),host='isolated.invalid';
Object.assign(process.env,{VERCEL_URL:host,AI_GOLDEN_EPHEMERAL_KEY:key,GEMINI_API_KEY:'test',ENABLE_GEMINI_AI:'true',ENABLE_CLOUD_AI:'false'});
let textCalls=0;
globalThis.fetch=async (url,init)=>{
 const body=JSON.parse(init?.body||'{}');
 if(String(url).includes(':generateContent')&&!body.tools){
   textCalls++;
   return Response.json({candidates:[{content:{parts:[{text:'A plain answer without live evidence.'}]}}]});
 }
 return Response.json({}, {status:503});
};
async function run(query){
 const res={setHeader(){},status(code){this.code=code;return this},json(body){return {code:this.code,body}}};
 return handleStudyAssistant({headers:{host,'x-yhct-golden-eval':key},url:'/api/ai/assistant',method:'POST',body:{query}},res);
}
const missing=await run('Tra Google thông tin cập nhật mới nhất');
assert.equal(missing.code,502);
assert.equal(textCalls,0);
assert.equal((await run('Giải thích khái niệm mô học')).code,200);
assert.equal(textCalls,1);

// Exercise the actual handler with an isolated clock and no external requests.
const {mock}=await import('node:test');
mock.timers.enable({apis:['setTimeout']});
try{
  const query='Giải thích khái niệm mô học';
  const answer=()=>Response.json({candidates:[{content:{parts:[{text:'Nội dung kiểm thử.'}]}}]});
  const slow=(signal,ms)=>new Promise((resolve,reject)=>{
    signal.addEventListener('abort',()=>reject(signal.reason),{once:true});
    setTimeout(()=>resolve(answer()),ms);
  });
  let calls=0;
  process.env.GEMINI_MODEL='primary';
  process.env.GEMINI_FALLBACK_MODEL='secondary';
  globalThis.fetch=async(_,init)=>{calls++;return slow(init.signal,9300)};
  const pending=run(query);
  const flush=()=>new Promise(resolve=>setImmediate(resolve));
  await flush();
  mock.timers.tick(7500);
  await flush();
  assert.equal(calls,1,'do not prematurely cancel a slow primary');
  mock.timers.tick(1800);
  assert.equal((await pending).code,200);
  calls=0;
  globalThis.fetch=async(_,init)=>++calls===1?slow(init.signal,60000):answer();
  const stalled=run(query);
  await flush();
  mock.timers.tick(16000);
  assert.equal((await stalled).code,200);
  assert.equal(calls,2);
  for(const status of [429,502,503]){
    calls=0;
    globalThis.fetch=async()=>++calls===1?Response.json({},{status}):answer();
    assert.equal((await run(query)).code,200);
    assert.equal(calls,2);
  }
  globalThis.fetch=async(url,init)=>String(url).endsWith('/interactions')?slow(init.signal,60000):
    Response.json({candidates:[{content:{parts:[{text:'Nguồn thử nghiệm.'}]},
      groundingMetadata:{groundingChunks:[{web:{uri:'https://example.invalid/test'}}]}}]});
  const search=run('Tra Google thông tin cập nhật mới nhất');
  await flush();
  mock.timers.tick(16000);
  const result=await search;
  assert.equal(result.code,200);
  assert.equal(result.body.sources[0].url,'https://example.invalid/test');
  globalThis.fetch=async(_,init)=>slow(init.signal,60000);
  const outage=run(query);
  await flush();
  for(const ms of [16000,13000,10000]){mock.timers.tick(ms);await flush()}
  const unavailable=await outage;
  assert.equal(unavailable.code,504);
  assert.match(unavailable.body.failureClass,/timeout/);
  assert.equal(unavailable.body.answer,undefined);
}finally{mock.timers.reset()}

process.env.ENABLE_CLOUD_AI='true';
process.env.OPENAI_API_KEY='synthetic';
globalThis.fetch=async()=>Response.json({},{status:429});
const exhausted=await run('Giải thích khái niệm mô học và sinh lý');
assert.equal(exhausted.code,429);
assert.equal(exhausted.body.failureClass,'rate_limit+rate_limit+rate_limit');
assert.equal(exhausted.body.answer,undefined);
