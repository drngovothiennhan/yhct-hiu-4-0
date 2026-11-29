export type ReviewCard={id:string;subject?:string;topic:string;stem:string;answer:string;source:string;due:number;interval:number;streak:number;lastAttempt:string;reviewedAt?:number};
export const REVIEW_CARD_LIMIT=500;
const DAY=86400000;
const key=(identity:string|null)=>`yhct-review-v1:${identity||'guest'}`;
function validReviewCard(c:ReviewCard){return c&&typeof c.id==='string'&&typeof c.topic==='string'&&typeof c.stem==='string'&&typeof c.answer==='string'&&typeof c.source==='string'&&(c.subject===undefined||typeof c.subject==='string')&&Number.isFinite(c.due)&&Number.isFinite(c.interval)&&c.interval>=0&&Number.isInteger(c.streak)&&c.streak>=0&&(c.reviewedAt===undefined||Number.isFinite(c.reviewedAt))}
// Ngày thi người học tự đặt (StudentPreferences.examDate, dạng YYYY-MM-DD) nằm trong journey.
// Đọc thẳng từ localStorage để module này không phụ thuộc studentJourneyService.
export function parseExamDate(value:unknown):number|null{
  const text=typeof value==='string'?value.trim():'';
  if(!/^\d{4}-\d{2}-\d{2}$/.test(text))return null;
  const [y,m,d]=text.split('-').map(Number),date=new Date(y,m-1,d,7,0,0,0);
  return date.getFullYear()===y&&date.getMonth()===m-1&&date.getDate()===d?date.getTime():null;
}
export function readExamAt(identity:string|null):number|null{
  try{const raw=JSON.parse(localStorage.getItem(`yhct-student-journey-v1:${String(identity||'guest').trim()||'guest'}`)||'null');return parseExamDate(raw?.preferences?.examDate)}catch{return null}
}
// Ôn theo ngày thi: khi trả lời đúng, khoảng ôn không vượt quá ngày trước kỳ thi,
// để mọi thẻ đã học đều được gặp lại ít nhất một lần trước khi thi.
export function capIntervalForExam(interval:number,now:number,examAt:number|null|undefined):number{
  if(!examAt||interval<=0)return interval;
  const daysLeft=Math.floor((examAt-now)/DAY);
  if(daysLeft<1)return interval;
  return Math.max(1,Math.min(interval,daysLeft-1));
}
export function scheduleReview(card:ReviewCard,correct:boolean,attempt:string,now=Date.now(),examAt?:number|null):ReviewCard{
  if(card.lastAttempt===attempt)return card;
  const interval=correct?capIntervalForExam(card.streak===0?1:Math.min(60,Math.max(1,card.interval)*2),now,examAt):0;
  return {...card,interval,streak:correct?card.streak+1:0,due:now+(correct?interval*DAY:10*60000),lastAttempt:attempt,reviewedAt:now};
}
// Gộp thẻ ôn của hai thiết bị theo từng thẻ: mỗi id giữ bản được ôn gần nhất (reviewedAt).
// Thẻ cũ chưa có reviewedAt coi như 0; hòa thì giữ bản trên máy này. Không thẻ nào bị bỏ chỉ vì
// máy kia có snapshot mới hơn. Khi vượt giới hạn, giữ các thẻ được ôn gần nhất.
export function mergeReviewCards(local:ReviewCard[],remote:unknown):ReviewCard[]{
  const byId=new Map<string,ReviewCard>();
  for(const card of local)if(validReviewCard(card))byId.set(card.id,card);
  if(Array.isArray(remote))for(const raw of remote){
    const card=raw as ReviewCard;if(!validReviewCard(card))continue;
    const mine=byId.get(card.id);
    if(!mine||(card.reviewedAt||0)>(mine.reviewedAt||0))byId.set(card.id,card);
  }
  return [...byId.values()].sort((a,b)=>(b.reviewedAt||0)-(a.reviewedAt||0)).slice(0,REVIEW_CARD_LIMIT);
}
// Trạng thái thẻ do máy chủ giữ (learning_review_cards_list_v1 / merge_v1): chỉ có lịch ôn, không có nội dung.
export type ServerCardState={id:string;subject?:string|null;due:number;interval:number;streak:number;lastAttempt:string;reviewedAt:number};
function validServerState(s:ServerCardState){return s&&typeof s.id==='string'&&s.id.length>0&&Number.isFinite(s.due)&&Number.isFinite(s.interval)&&s.interval>=0&&Number.isInteger(s.streak)&&s.streak>=0&&typeof s.lastAttempt==='string'&&Number.isFinite(s.reviewedAt)}
// Áp lịch ôn từ máy chủ lên thẻ trên máy: chỉ khi máy chủ có lần ôn mới hơn. Nội dung thẻ (câu, đáp án,
// nguồn) giữ nguyên. Thẻ máy chủ có mà máy này chưa có nội dung thì bỏ qua (nội dung đến từ snapshot).
export function applyServerCardStates(local:ReviewCard[],server:unknown):{cards:ReviewCard[];changed:number}{
  if(!Array.isArray(server))return{cards:local,changed:0};
  const byId=new Map<string,ServerCardState>();
  for(const raw of server){const state=raw as ServerCardState;if(validServerState(state))byId.set(state.id,state)}
  let changed=0;
  const cards=local.map(card=>{
    const state=byId.get(card.id);
    if(!state||state.reviewedAt<=(card.reviewedAt||0))return card;
    changed++;
    return{...card,subject:card.subject||state.subject||undefined,due:state.due,interval:state.interval,streak:state.streak,lastAttempt:state.lastAttempt,reviewedAt:state.reviewedAt};
  });
  return{cards,changed};
}
// Thẻ cần gửi lên máy chủ: đã có mốc ôn và ôn sau lần gửi thành công gần nhất.
export function reviewCardsToPush(cards:ReviewCard[],since:number,limit=REVIEW_CARD_LIMIT){
  return cards.filter(card=>(card.reviewedAt||0)>since).slice(0,limit).map(card=>({id:card.id,subject:card.subject||null,due:card.due,interval:card.interval,streak:card.streak,lastAttempt:card.lastAttempt,reviewedAt:card.reviewedAt,correct:card.lastAttempt?card.streak>0:null}));
}
export function latestReviewAt(cards:ReviewCard[]):number{return cards.reduce((max,card)=>Math.max(max,card.reviewedAt||0),0)}
export function readReviewCards(identity:string|null):ReviewCard[]{
  try{const data=JSON.parse(localStorage.getItem(key(identity))||'[]');return Array.isArray(data)?data.filter((c:ReviewCard)=>validReviewCard(c)).slice(0,REVIEW_CARD_LIMIT):[]}catch{return []}
}
export function replaceReviewCards(identity:string|null,cards:unknown){
  if(!Array.isArray(cards))return false;
  const clean=cards.filter((c):c is ReviewCard=>validReviewCard(c as ReviewCard)).slice(0,REVIEW_CARD_LIMIT);
  try{localStorage.setItem(key(identity),JSON.stringify(clean));window.dispatchEvent(new Event('yhct:review'));return true}catch{return false}
}

export function saveReviewCard(identity:string|null,card:ReviewCard){
  const cards=readReviewCards(identity),next=[card,...cards.filter(c=>c.id!==card.id)].slice(0,REVIEW_CARD_LIMIT);
  try{localStorage.setItem(key(identity),JSON.stringify(next));window.dispatchEvent(new Event('yhct:review'));return true}catch{return false}
}
export function recordReview(identity:string|null,question:{id:string;subject?:string;topic:string;stem:string},answer:string,source:string,correct:boolean,attempt:string){
  const previous=readReviewCards(identity).find(c=>c.id===question.id);
  const card:ReviewCard={...question,subject:question.subject?.trim()||previous?.subject,answer,source,due:Date.now(),interval:0,streak:0,lastAttempt:'',...previous};
  return saveReviewCard(identity,scheduleReview({...card,...question,subject:question.subject?.trim()||card.subject,answer,source},correct,attempt,Date.now(),readExamAt(identity)));
}
