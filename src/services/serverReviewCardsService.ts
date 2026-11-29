import {supabase} from './authService';
import {applyServerCardStates,latestReviewAt,readReviewCards,replaceReviewCards,reviewCardsToPush} from './adaptiveReview';

// Máy chủ giữ lịch ôn theo từng thẻ (migration 20261129120000_learning_review_cards_server_v1).
// Snapshot mã hóa (learning-sync) vẫn chạy song song: nó mang nội dung thẻ; RPC này mang lịch ôn.
// Nếu RPC chưa có trên máy chủ (migration chưa áp), client tắt luồng này trong phiên và chỉ dùng snapshot.
const PUSHED_AT_PREFIX='yhct-review-server-pushed-at-v1:';
let unavailable=false;
let inFlight:Promise<ServerReviewSyncResult>|null=null;

export type ServerReviewSyncResult={status:'ok'|'unavailable'|'skipped'|'error';pushed:number;applied:number};
export type ServerLearningProgress={streakDays:number;activeDays:number;reviewEvents:number;verifiedQuestions:number;verifiedCorrect:number;verifiedPoints:number};

function readPushedAt(memberId:string){try{return Number(localStorage.getItem(PUSHED_AT_PREFIX+memberId)||0)||0}catch{return 0}}
function writePushedAt(memberId:string,value:number){try{localStorage.setItem(PUSHED_AT_PREFIX+memberId,String(value))}catch{}}

// PostgREST báo hàm chưa tồn tại bằng PGRST202 (hoặc 42883 từ Postgres).
export function isMissingRpc(error:unknown){
  const e=error as {code?:string;message?:string}|null;
  return Boolean(e&&(e.code==='PGRST202'||e.code==='42883'||/could not find the function|does not exist/i.test(String(e.message||''))));
}

export async function syncReviewCardsWithServer(memberId:string):Promise<ServerReviewSyncResult>{
  if(!memberId)return{status:'skipped',pushed:0,applied:0};
  if(unavailable)return{status:'unavailable',pushed:0,applied:0};
  if(inFlight)return inFlight;
  inFlight=(async():Promise<ServerReviewSyncResult>=>{
    try{
      const local=readReviewCards(memberId);
      const payload=reviewCardsToPush(local,readPushedAt(memberId));
      const {data,error}=payload.length
        ?await supabase.rpc('learning_review_cards_merge_v1',{p_cards:payload})
        :await supabase.rpc('learning_review_cards_list_v1',{p_limit:1000});
      if(error){
        if(isMissingRpc(error)){unavailable=true;return{status:'unavailable',pushed:0,applied:0}}
        console.warn('server review sync deferred',error.message||error);
        return{status:'error',pushed:0,applied:0};
      }
      if(payload.length)writePushedAt(memberId,latestReviewAt(local));
      const current=readReviewCards(memberId);
      const {cards,changed}=applyServerCardStates(current,(data as {cards?:unknown}|null)?.cards);
      if(changed)replaceReviewCards(memberId,cards);
      return{status:'ok',pushed:payload.length,applied:changed};
    }catch(error){
      console.warn('server review sync deferred',error);
      return{status:'error',pushed:0,applied:0};
    }finally{inFlight=null}
  })();
  return inFlight;
}

const num=(value:unknown)=>{const n=Number(value);return Number.isFinite(n)&&n>=0?Math.floor(n):null};
export function parseServerProgress(raw:unknown):ServerLearningProgress|null{
  const r=raw as Record<string,unknown>|null;
  if(!r||typeof r!=='object')return null;
  const out={streakDays:num(r.streakDays),activeDays:num(r.activeDays),reviewEvents:num(r.reviewEvents),verifiedQuestions:num(r.verifiedQuestions),verifiedCorrect:num(r.verifiedCorrect),verifiedPoints:num(r.verifiedPoints)};
  return Object.values(out).some(v=>v===null)?null:out as ServerLearningProgress;
}

// Chuỗi ngày và điểm do máy chủ tính. Trả null khi RPC chưa có hoặc lỗi: giao diện giữ số trên thiết bị.
export async function fetchServerLearningProgress():Promise<ServerLearningProgress|null>{
  try{
    const {data,error}=await supabase.rpc('learning_progress_v1');
    if(error)return null;
    return parseServerProgress(data);
  }catch{return null}
}
