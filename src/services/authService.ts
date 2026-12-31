import { createClient } from '@supabase/supabase-js';
import type { AppointmentTitle,Member,MemberStatus,SystemRole } from '../types';

const env=import.meta.env as Record<string,string|undefined>;
const url=(env.VITE_SUPABASE_URL||'https://gzmpnsrwqjpsbklyflqr.supabase.co').trim();
const anon=(env.VITE_SUPABASE_PUBLISHABLE_KEY||'sb_publishable_Y4hMhXROZ-aVgWoaQ5fFKQ_ZAcXuIzG').trim();
export const SUPABASE_URL=url;
export const SUPABASE_PUBLISHABLE_KEY=anon;
export const supabase=createClient(url,anon,{auth:{persistSession:true,autoRefreshToken:true,detectSessionInUrl:true}});

const ECOSYSTEM_HOME_URL='https://hiutmc.com/';
const ECOSYSTEM_SSO_FLAG='ecosystem_sso';

export async function consumeEcosystemSsoBridge():Promise<boolean>{
  if(typeof window==='undefined'||!window.location.hash)return false;
  const params=new URLSearchParams(window.location.hash.slice(1));
  if(params.get(ECOSYSTEM_SSO_FLAG)!=='1')return false;
  const accessToken=String(params.get('access_token')||''),refreshToken=String(params.get('refresh_token')||'');
  window.history.replaceState(null,'',window.location.pathname+window.location.search);
  if(accessToken.length<40||refreshToken.length<20)throw new Error('Phiên đồng bộ từ HIU YHCT Ecosystem không hợp lệ.');
  const {error}=await supabase.auth.setSession({access_token:accessToken,refresh_token:refreshToken});
  if(error)throw error;
  return true;
}

export async function openEcosystemHomeWithSession():Promise<void>{
  const target=new URL(ECOSYSTEM_HOME_URL);
  let timeout:number|undefined;
  try{
    // Returning home must still work when session refresh stalls.
    const session=await Promise.race([
      supabase.auth.getSession().then(({data})=>data.session),
      new Promise<null>(resolve=>{timeout=window.setTimeout(()=>resolve(null),1800)}),
    ]);
    if(session?.access_token&&session?.refresh_token){
      const fragment=new URLSearchParams({
        [ECOSYSTEM_SSO_FLAG]:'1',
        access_token:session.access_token,
        refresh_token:session.refresh_token,
      });
      target.hash=fragment.toString();
    }
  }catch{}finally{window.clearTimeout(timeout)}
  window.location.assign(target.toString());
}

export async function openGameHubWithSession(hubUrl:string):Promise<void>{
  const target=new URL(hubUrl);
  try{
    const {data:{session}}=await supabase.auth.getSession();
    if(session?.access_token&&session?.refresh_token){
      target.hash=new URLSearchParams({[ECOSYSTEM_SSO_FLAG]:'1',access_token:session.access_token,refresh_token:session.refresh_token}).toString();
    }
  }catch{}
  window.location.assign(target.toString());
}

const ref=(()=>{try{return new URL(url).hostname.split('.')[0]}catch{return ''}})();
const authKey=`sb-${ref}-auth-token`;
const memberCacheKey='yhct-member-session-cache-v2';
const timeout=<T>(p:PromiseLike<T>,ms:number)=>new Promise<T>((resolve,reject)=>{const t=setTimeout(()=>reject(new Error('timeout')),ms);Promise.resolve(p).then(v=>{clearTimeout(t);resolve(v)},e=>{clearTimeout(t);reject(e)})});
const sleep=(ms:number)=>new Promise(resolve=>setTimeout(resolve,ms));
const normalizeStudentCode=(value:unknown)=>String(value??'').trim().replace(/\s+/g,'').toUpperCase();

export function mapMember(row:Record<string,unknown>):Member{
  const title=(String(row.position_title||row.title||'Hội viên')) as AppointmentTitle;
  const role=(String(row.role||'member')) as SystemRole;
  const status=(String(row.status||'approved')) as MemberStatus;
  return {
    id:String(row.id||''),studentCode:String(row.student_code||row.studentCode||'')||undefined,
    fullName:String(row.full_name||row.fullName||'Thành viên'),email:String(row.email||'')||undefined,
    phone:String(row.phone||'')||undefined,role,title,status,
    reputation:Number(row.academic_reputation_multiplier||row.reputation||1)*20,
    totalPoints:Number(row.total_points||row.totalPoints||0),avatarUrl:String(row.avatar_url||row.avatarUrl||'')||undefined,
    herbalAlias:String(row.herbal_alias||row.herbalAlias||'')||undefined,wallTheme:String(row.wall_theme||row.wallTheme||'')||undefined,
    wallMotto:String(row.wall_motto||row.wallMotto||'')||undefined,departmentSlug:String(row.department_slug||'')||undefined,
    elementRank:String(row.element_rank||'')||undefined,loginEnabled:row.login_enabled===undefined?true:Boolean(row.login_enabled),
    dataConflict:Boolean(row.data_conflict)
  };
}

export async function loginFast(studentCode:string,password:string):Promise<Member>{
  const c=new AbortController();
  const t=setTimeout(()=>c.abort(),3500);
  try{
    const r=await fetch(`${url}/functions/v1/member-login`,{method:'POST',headers:{apikey:anon,'Content-Type':'application/json'},body:JSON.stringify({studentCode:studentCode.trim(),password}),signal:c.signal});
    const body=await r.json().catch(()=>({}));
    if(!r.ok)throw new Error(body.error||'Đăng nhập không thành công');
    const set=await timeout(supabase.auth.setSession({access_token:body.access_token,refresh_token:body.refresh_token}),1800) as {error?:Error|null};
    if(set.error)throw set.error;
    const member=mapMember(body.member||{});
    persistMemberSession(member);
    return member;
  }catch(e){
    if((e as Error).name==='AbortError'||(e as Error).message==='timeout')throw new Error('Máy chủ phản hồi chậm. Hãy thử lại ngay.');
    throw e;
  }finally{clearTimeout(t)}
}

function readCachedSession(){
  try{
    const raw=localStorage.getItem(authKey);
    const cached=raw?JSON.parse(raw):null;
    return cached?.access_token&&cached?.user?cached:null;
  }catch{return null}
}

export function hasCachedAuthSession(){return Boolean(readCachedSession())}

export function readCachedMember():Member|null{
  try{
    const raw=localStorage.getItem(memberCacheKey);
    if(!raw)return null;
    const parsed=JSON.parse(raw) as Member;
    if(!parsed?.id||!parsed?.fullName)return null;
    return parsed;
  }catch{return null}
}

export function persistMemberSession(member:Member|null){
  try{
    if(member)localStorage.setItem(memberCacheKey,JSON.stringify(member));
    else localStorage.removeItem(memberCacheKey);
  }catch{}
}

function cachedMemberMatchesSession(member:Member|null,session:any){
  if(!member||!session?.user)return false;
  const memberId=String(session.user.app_metadata?.member_id||'').trim();
  const studentCode=normalizeStudentCode(session.user.user_metadata?.student_code);
  if(memberId&&member.id!==memberId)return false;
  if(studentCode&&normalizeStudentCode(member.studentCode)!==studentCode)return false;
  return Boolean(memberId||studentCode);
}

async function readSessionResilient(){
  let lastError:unknown=null;
  for(const [attempt,ms] of [3500,7000].entries()){
    try{
      const result=await timeout(supabase.auth.getSession(),ms) as any;
      if(result.error)throw result.error;
      if(result.data.session)return result.data.session;
      const cached=readCachedSession();
      if(!cached)return null;
      try{
        const refreshed=await timeout(supabase.auth.refreshSession(),7000) as any;
        if(refreshed.error)throw refreshed.error;
        if(refreshed.data.session)return refreshed.data.session;
      }catch(error){lastError=error}
      return cached;
    }catch(error){
      lastError=error;
      if(attempt===0)await sleep(300);
    }
  }
  const cached=readCachedSession();
  if(cached)return cached;
  if(lastError)throw lastError;
  return null;
}

async function fetchMemberRow(accessToken:string,field:'id'|'auth_user_id',value:string){
  const select='id,auth_user_id,full_name,avatar_url,herbal_alias,wall_theme,wall_motto,department_slug,role,status,element_rank,position_title,login_enabled,data_conflict,academic_reputation_multiplier';
  const endpoint=new URL(`${url}/rest/v1/club_members`);
  endpoint.searchParams.set('select',select);
  endpoint.searchParams.set(field,`eq.${value}`);
  endpoint.searchParams.set('limit','1');
  const response=await timeout(fetch(endpoint.toString(),{headers:{apikey:anon,Authorization:`Bearer ${accessToken}`}}),6000);
  if(!response.ok)throw new Error(`member restore HTTP ${response.status}`);
  const rows=await response.json() as Record<string,unknown>[];
  return rows[0]||null;
}

async function loadMemberRowFromSession(session:any){
  const memberId=String(session.user?.app_metadata?.member_id||'');
  const authUserId=String(session.user?.id||'');
  const accessToken=String(session.access_token||'');
  if(!accessToken||!authUserId)return null;
  let row=memberId?await fetchMemberRow(accessToken,'id',memberId):await fetchMemberRow(accessToken,'auth_user_id',authUserId);
  if(!row&&memberId)row=await fetchMemberRow(accessToken,'auth_user_id',authUserId);
  if(!row)return null;
  return mapMember({...row,student_code:session.user?.user_metadata?.student_code});
}

async function loadMemberFromSession(session:any){
  try{return await loadMemberRowFromSession(session)}
  catch(error){
    if(!String((error as Error)?.message||error).includes('member restore HTTP 401'))throw error;
    const refreshed=await timeout(supabase.auth.refreshSession(),7000) as any;
    if(refreshed.error)throw refreshed.error;
    if(!refreshed.data.session)throw error;
    return loadMemberRowFromSession(refreshed.data.session);
  }
}

export async function restoreMember():Promise<Member|null>{
  const cachedMember=readCachedMember();
  try{
    const session=await readSessionResilient();
    if(!session){persistMemberSession(null);return null}
    try{
      const member=await loadMemberFromSession(session);
      if(member){persistMemberSession(member);return member}
      persistMemberSession(null);
      return null;
    }catch(error){
      if(cachedMember&&cachedMemberMatchesSession(cachedMember,session)){
        console.warn('restoreMember using identity-matched cached member while session refresh is transient',error);
        return cachedMember;
      }
      persistMemberSession(null);
      console.warn('restoreMember rejected mismatched cached member',error);
      return null;
    }
  }catch(error){
    persistMemberSession(null);
    console.warn('restoreMember failed after bounded retries; cached identity not trusted without an active session',error);
    return null;
  }
}

export function watchAuthSession(onMember:(member:Member|null,event:string)=>void){
  const {data:{subscription}}=supabase.auth.onAuthStateChange((event,session)=>{
    window.setTimeout(()=>{
      if(event==='SIGNED_OUT'){
        persistMemberSession(null);
        onMember(null,event);
        return;
      }
      if(!session||!['INITIAL_SESSION','SIGNED_IN','TOKEN_REFRESHED','USER_UPDATED'].includes(event))return;
      void loadMemberFromSession(session).then(member=>{
        if(!member)return;
        persistMemberSession(member);
        onMember(member,event);
      }).catch(error=>{
        const cached=readCachedMember();
        if(cachedMemberMatchesSession(cached,session))onMember(cached,`${event}_CACHE_FALLBACK`);
        else{
          persistMemberSession(null);
          onMember(null,`${event}_CACHE_REJECTED`);
        }
        console.warn('auth state member sync deferred after transient failure',error);
      });
    },0);
  });
  return ()=>subscription.unsubscribe();
}

export function logoutFast(){
  let token='';
  try{const raw=localStorage.getItem(authKey);token=raw?JSON.parse(raw)?.access_token||'':''}catch{}
  try{localStorage.removeItem(authKey);sessionStorage.removeItem(authKey);localStorage.removeItem(memberCacheKey)}catch{}
  if(token)void fetch(`${url}/auth/v1/logout?scope=local`,{method:'POST',headers:{apikey:anon,Authorization:`Bearer ${token}`},keepalive:true}).catch(()=>{});
}
