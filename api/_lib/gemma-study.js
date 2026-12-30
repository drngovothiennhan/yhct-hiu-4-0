import {createPrivateKey,randomBytes,sign} from 'node:crypto';
import topics from './study-topics.json' with {type:'json'};

const subjects=['giải phẫu','sinh lý','hóa sinh','lý sinh','di truyền','yhct','mô học','kiến thức đã học'];
const activities={
  A:'Vẽ sơ đồ và ghi chú từng phần bằng lời của bạn.',
  B:'Gấp tài liệu lại và viết định nghĩa của ba khái niệm chính.',
  C:'Chọn hai khái niệm dễ nhầm và nêu điểm phân biệt.',
  D:'Giải thích thành tiếng mối liên hệ giữa các ý chính.',
  E:'Làm một bài tập trong tài liệu và giải thích cách chọn đáp án.',
  F:'Sắp xếp lại các bước của một quá trình theo đúng trình tự.',
  G:'Che chú thích trên một hình minh họa và tự gọi tên từng phần.',
  H:'Tự đặt ba câu hỏi và trả lời mà không nhìn tài liệu.'
};
let saved, pending, nextTry=0;
function fresh(d){
  const now=Date.now()/1000;
  return d?.v===1&&Number.isSafeInteger(d.at)&&now-d.at>=-60&&now-d.at<86400&&
    Number.isSafeInteger(d.gemma?.at)&&d.gemma.at<=d.at&&now-d.gemma.at<604800&&
    Array.isArray(d.gemma.plans)&&d.gemma.plans.length===8&&
    d.gemma.plans.every(s=>typeof s==='string'&&/^[A-H]{3}$/.test(s)&&new Set(s).size===3);
}
async function plans(){
  if(Date.now()<nextTry&&!pending)return fresh(saved)?saved.gemma.plans:null;
  if(!pending){
    nextTry=Date.now()+30000;
    pending=fetch('https://hiutmc.com/hiu-ops/v1',{redirect:'error',signal:AbortSignal.timeout(1700)})
      .then(async r=>{
        if(!r.ok)return;
        const data=await r.json();
        if(fresh(data)){saved=data;nextTry=Date.now()+300000}
      }).catch(()=>{}).finally(()=>{pending=null});
  }
  await pending;
  return fresh(saved)?saved.gemma.plans:null;
}

// No user text, token, subject ID or context is sent to the VM or the edge.
export async function gemmaPlan(query){
  const q=query.normalize('NFC').toLowerCase().trim();
  const match=q.match(/^(?:giúp (?:tôi|mình) |hãy )?(?:lập kế hoạch (?:ôn |học |ôn tập )?|ôn tập |ôn |học |lên lịch ôn )(?:(?:môn|kiến thức) )?(giải phẫu(?: học)?|sinh lý(?: học)?|hóa sinh|lý sinh|sinh học và di truyền|di truyền|yhct|y học cổ truyền|mô học|kiến thức đã học|bài)(?: trong (\d{1,3}) phút)?(?:, ưu tiên nội dung quan trọng nhất)?[.!?]?$/u);
  if(!match)return null;
  const mins=Number(match[2]??20);
  if(mins<5||mins>180)return null;
  const id=subjects.findIndex(s=>match[1].includes(s));
  const codes=await plans();
  if(!codes)return null;
  const i=id>=0?id:match[1]==='y học cổ truyền'?5:7;
  const chunk=Math.floor(mins/3);
  const steps=[...codes[i]].map((code,j)=>String(j+1)+'. '+(j===1?mins-2*chunk:chunk)+' phút — '+activities[code]);
  return ['Gemma 4 E4B · Kế hoạch dự phòng soạn trước trên Oracle',
    'Ôn '+(i===5?'Y học cổ truyền':subjects[i])+' trong '+mins+' phút',...steps,
    'Cuối buổi, đối chiếu với giáo trình và đánh dấu phần cần ôn lại.'].join('\n');
}
const cache=new Map(),active=new Map();
export function publicTopic(query){
  const label=query.normalize('NFC').toLowerCase().trim()
    .replace(/^(?:(?:hãy |giúp tôi )?(?:giải thích|nêu|trình bày|định nghĩa)(?: ngắn gọn)? (?:về )?(?:khái niệm )?|khái niệm )/u,'')
    .replace(/[?.!]+$/u,'').replace(/ là gì$/u,'').trim();
  return topics.findIndex(s=>s.toLowerCase()===label);
}

async function oracle(topic,ms){
  const secret=process.env.HIU_ORACLE_SIGNING_KEY;
  if(!secret||ms<5000)return null;
  const id=randomBytes(16).toString('hex');
  const body=JSON.stringify({id,op:'ask',topic,at:Date.now()});
  const key=createPrivateKey({key:Buffer.from(secret,'base64'),type:'pkcs8',format:'der'});
  const signature=sign(null,Buffer.from(body),key).toString('base64');
  const r=await fetch('https://hiutmc.com/hiu-ops/gemma',{method:'POST',redirect:'error',
    headers:{'Content-Type':'application/json','X-HIU-Signature':signature},body,signal:AbortSignal.timeout(Math.min(ms,18500))});
  if(r.status!==200)return null;
  const d=await r.json();
  if(d.id!==id||typeof d.text!=='string'||d.text.length<20||d.text.length>430||
     !/[.!。]$/u.test(d.text)||/https?:|[<>#*]|\d\s*(mg|ml|g\b)|kê đơn|liều dùng|bạn nên uống|chẩn đoán bạn/i.test(d.text))return null;
  const result='Gemma 4 E4B · Oracle · Giải thích tham khảo, cần đối chiếu giáo trình\n'+d.text;
  cache.set(topic,{until:Date.now()+600000,result});
  return result;
}

export async function liveGemma(query,started){
  const topic=publicTopic(query);
  if(topic<0)return null;
  const saved=cache.get(topic);
  if(saved?.until>Date.now())return saved.result;
  const ms=39000-(Date.now()-started);
  if(!active.has(topic)){
    active.set(topic,oracle(topic,ms).catch(()=>null).finally(()=>active.delete(topic)));
  }
  let timer;
  try{return await Promise.race([active.get(topic),new Promise(resolve=>{timer=setTimeout(()=>resolve(null),Math.max(1,ms))})])}
  finally{clearTimeout(timer)}
}
