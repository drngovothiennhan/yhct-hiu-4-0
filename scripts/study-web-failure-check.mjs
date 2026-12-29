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
