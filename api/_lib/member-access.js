import {timingSafeEqual} from 'node:crypto';

const SUPABASE_URL=(process.env.VITE_SUPABASE_URL||'https://gzmpnsrwqjpsbklyflqr.supabase.co').trim();
const PUBLISHABLE_KEY=(process.env.VITE_SUPABASE_PUBLISHABLE_KEY||'sb_publishable_Y4hMhXROZ-aVgWoaQ5fFKQ_ZAcXuIzG').trim();
const ROLE_LEVEL={guest:0,member:1,mod:2,super_mod:3,leader:4,admin:5};

export const DEFAULT_OPENAI_MODEL='gpt-5.6-luna';
export const cloudAiEnabled=()=>process.env.ENABLE_CLOUD_AI==='true';
export const cloudAiModel=()=>String(process.env.OPENAI_MODEL||DEFAULT_OPENAI_MODEL).trim();
export const cloudAiConfigured=()=>Boolean(cloudAiEnabled()&&process.env.OPENAI_API_KEY&&cloudAiModel());
export const roleAtLeast=(role,minRole='member')=>(ROLE_LEVEL[String(role||'guest')]??0)>=(ROLE_LEVEL[String(minRole||'member')]??1);

const bearer=req=>String(req.headers?.authorization||'');
const safeRpcName=value=>{const name=String(value||'');if(!/^[a-z0-9_]+$/i.test(name))throw new Error('Invalid RPC name');return name};
const requestHost=req=>String(req.headers?.host||req.headers?.['x-forwarded-host']||'').split(',')[0].trim().toLowerCase();
const requestPath=req=>String(req.url||'').split('?')[0].trim();
const secureEqual=(provided,expected)=>{
  const left=Buffer.from(String(provided||'')),right=Buffer.from(String(expected||''));
  return left.length===right.length&&left.length>0&&timingSafeEqual(left,right);
};
function goldenEvalAccess(req){
  const expected=String(process.env.AI_GOLDEN_EPHEMERAL_KEY||''),provided=String(req.headers?.['x-yhct-golden-eval']||'');
  const deploymentHost=String(process.env.VERCEL_URL||'').trim().toLowerCase(),productionHost=String(process.env.VERCEL_PROJECT_PRODUCTION_URL||'').trim().toLowerCase();
  const run=process.env.AI_GOLDEN_RUN_ID;
  const canonicalHost=productionHost.endsWith('.vercel.app')?productionHost.replace(/\.vercel\.app$/,'-golden.vercel.app'):'';
  const goldenHost=run===undefined?canonicalHost:
    canonicalHost&&/^[1-9][0-9]{0,18}-[1-9][0-9]{0,5}$/.test(run)
      ?canonicalHost.replace('.vercel.app','-'+run+'.vercel.app'):'';
  const host=requestHost(req),allowedHost=Boolean(host&&(host===deploymentHost||(goldenHost&&host===goldenHost)));
  if(requestPath(req)!=='/api/ai/assistant'||expected.length<32||provided.length!==expected.length||!allowedHost||!secureEqual(provided,expected))return null;
  return{approved:true,role:'member',memberId:'golden-medical-eval',positionTitle:'AI Golden Medical Eval'};
}

export async function publicRpc(rpcName,args={},timeoutMs=4500){
  const name=safeRpcName(rpcName);
  if(!SUPABASE_URL||!PUBLISHABLE_KEY)throw new Error('Supabase public configuration missing');
  const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),Math.max(500,Math.min(Number(timeoutMs)||4500,8000)));
  try{
    const r=await fetch(`${SUPABASE_URL}/rest/v1/rpc/${name}`,{method:'POST',headers:{apikey:PUBLISHABLE_KEY,'content-type':'application/json'},body:JSON.stringify(args&&typeof args==='object'?args:{}),signal:controller.signal});
    if(!r.ok){const text=await r.text().catch(()=>String(r.status));throw new Error(`Public RPC ${name} failed ${r.status}: ${text.slice(0,180)}`)}
    return await r.json();
  }finally{clearTimeout(timer)}
}

export async function memberRpc(req,rpcName,args={}){
  const auth=bearer(req),name=safeRpcName(rpcName);
  if(!auth.startsWith('Bearer ')||auth.length<32)throw new Error('Authentication required');
  if(!SUPABASE_URL||!PUBLISHABLE_KEY)throw new Error('Supabase public configuration missing');
  const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),4500);
  try{
    const r=await fetch(`${SUPABASE_URL}/rest/v1/rpc/${name}`,{method:'POST',headers:{apikey:PUBLISHABLE_KEY,authorization:auth,'content-type':'application/json'},body:JSON.stringify(args&&typeof args==='object'?args:{}),signal:controller.signal});
    if(!r.ok){const text=await r.text().catch(()=>String(r.status));throw new Error(`Member RPC ${name} failed ${r.status}: ${text.slice(0,180)}`)}
    return await r.json();
  }finally{clearTimeout(timer)}
}

async function currentAccess(req){
  const golden=goldenEvalAccess(req);if(golden)return{ok:true,status:200,data:golden};
  const auth=bearer(req);
  if(!auth.startsWith('Bearer ')||auth.length<32)return{ok:false,status:401,error:'Authentication required'};
  try{return{ok:true,status:200,data:await memberRpc(req,'current_member_access_v1',{})}}
  catch(error){
    const message=String(error?.message||'');
    if(message.includes('Authentication required'))return{ok:false,status:401,error:'Authentication required'};
    return{ok:false,status:503,error:'Authorization service unavailable'};
  }
}

export async function memberAccess(req,minRole='member'){
  const access=await currentAccess(req);if(!access.ok)return access;
  const data=access.data,approved=Boolean(data?.approved),role=String(data?.role||'guest');
  if(!approved||!roleAtLeast(role,minRole))return{ok:false,status:403,error:'Insufficient role'};
  return{ok:true,status:200,memberId:String(data.memberId||''),role,positionTitle:String(data.positionTitle||'')};
}

export async function learningContentAccess(req){
  const access=await currentAccess(req);if(!access.ok)return access;
  const data=access.data,approved=Boolean(data?.approved),role=String(data?.role||'guest');
  if(!approved||data?.learningContentManager!==true)return{ok:false,status:403,error:'Learning content manager required'};
  return{ok:true,status:200,memberId:String(data.memberId||''),role,positionTitle:String(data.positionTitle||''),learningContentManager:true};
}