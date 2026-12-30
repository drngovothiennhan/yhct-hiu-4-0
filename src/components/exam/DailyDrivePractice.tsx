import {useEffect,useRef,useState} from 'react';
import {BookOpenCheck,Bot,FileCheck2} from 'lucide-react';
import {readCachedMember} from '../../services/authService';
import {recordReview} from '../../services/adaptiveReview';
import {answerDailyPractice,getDailyPracticeConfig,getTodayDailyPractice,type DailyPracticeAnswer,type DailyPracticeConfig,type DailyPracticeSession} from '../../services/dailyPracticeService';
import {getPracticeQuizConfig} from '../../services/practiceQuizService';
import QuestionReasoningGuide from './QuestionReasoningGuide';
import SubjectPicker from './SubjectPicker';
import '../../daily-drive-practice.css';
import '../../daily-drive-practice-controls.css';

const DAILY_COUNTS=[5,10,20] as const;
type DailyDrivePracticeProps={onChooseGemini?:()=>void;onChooseAll?:(subject:string)=>void};

export default function DailyDrivePractice({onChooseGemini,onChooseAll}:DailyDrivePracticeProps){
  const member=readCachedMember(),answerLock=useRef(false);
  const [config,setConfig]=useState<DailyPracticeConfig|null>(null),[session,setSession]=useState<DailyPracticeSession|null>(null),[subjects,setSubjects]=useState<string[]>([]),[selectedSubject,setSelectedSubject]=useState(''),[selectedCount,setSelectedCount]=useState<(typeof DAILY_COUNTS)[number]>(10),[idx,setIdx]=useState(0),[feedback,setFeedback]=useState<Record<string,DailyPracticeAnswer>>({}),[busy,setBusy]=useState(false),[msg,setMsg]=useState('');
  const current=session?.questions?.[idx],answers=session?.answers||{},selected=current?answers[current.id]:undefined,answeredCount=Object.keys(answers).length,total=session?.questionCount||session?.questions.length||0;
  const progress=total?Math.round(answeredCount/total*100):0;
  const currentFeedback=current?feedback[current.id]:undefined,guest=config?.authenticated===false;
  const openToday=async(count=selectedCount,subject=selectedSubject,reset=Boolean(session))=>{setBusy(true);setMsg('');try{const next=await getTodayDailyPractice(count,subject,reset);if(!next.ready){setMsg(subject?'Thư mục đã chọn chưa có câu hỏi đã xác minh. Hãy chọn thư mục khác.':'Ngân hàng chưa có câu hỏi đã xác minh. Vui lòng quay lại sau khi admin cập nhật.');return}setSession(next);setIdx(0);setFeedback({});setSelectedSubject(next.subject||'');const actual=next.questionCount||count;if(actual===5||actual===10||actual===20)setSelectedCount(actual);if(reset)setMsg('Đã tạo lại bộ ôn theo lựa chọn mới.')}catch(e){setMsg((e as Error).message)}finally{answerLock.current=false;setBusy(false)}};
  const [bankStatus,setBankStatus]=useState<'loading'|'guest'|'ready'|'error'>('loading');
  const [retry,setRetry]=useState(0);
  useEffect(()=>{
    let alive=true;
    setBankStatus('loading');
    void getPracticeQuizConfig().then(bank=>{
      if(!alive)return;
      setSubjects(bank.subjects);
      setBankStatus(bank.authenticated?'ready':'guest');
    }).catch(()=>{if(alive)setBankStatus('error')});
    return ()=>{alive=false};
  },[retry]);
  useEffect(()=>{
    let alive=true;
    void getDailyPracticeConfig().then(async next=>{
      if(!alive)return;
      if(!next.authenticated||!next.hasTodaySession){setConfig(next);return;}
      const s=await getTodayDailyPractice(next.defaultCount||10,'',false);
      if(!alive)return;
      setConfig(next);
      if(!s.ready)return;
      setSession(s);
      setSelectedSubject(s.subject||'');
      const locked=s.questionCount||10;
      if(locked===5||locked===10||locked===20)setSelectedCount(locked);
      const remaining=s.questions.findIndex(q=>s.answers?.[q.id]===undefined);
      setIdx(Math.max(0,remaining));
    }).catch(e=>{if(alive)setMsg((e as Error).message)});
    return ()=>{alive=false};
  },[]);
  useEffect(()=>{if(!session?.sessionId||!current||selected===undefined||feedback[current.id]||busy)return;let alive=true;void answerDailyPractice(session.sessionId,current.id,selected).then(r=>{if(alive)setFeedback(x=>({...x,[current.id]:r}))}).catch(()=>{});return()=>{alive=false}},[session?.sessionId,current?.id,selected]);

  const choose=async(optionIndex:number)=>{if(!session?.sessionId||!current||selected!==undefined||busy||answerLock.current)return;answerLock.current=true;setBusy(true);setMsg('');try{const r=await answerDailyPractice(session.sessionId,current.id,optionIndex);if(!r.accepted)throw new Error('Chưa ghi nhận đáp án. Hãy thử lại.');recordReview(member?.id||null,{...current,id:'practice:'+current.id,subject:current.subject},current.options[r.correctIndex]+' — '+r.explanation,'Ngân hàng HIU đã duyệt',r.correct,session.sessionId+':'+current.id);const nextAnswers={...answers,[current.id]:r.selectedIndex};setFeedback(x=>({...x,[current.id]:r}));setSession(s=>s?{...s,answers:nextAnswers,status:Object.keys(nextAnswers).length>=(s.questionCount||s.questions.length)?'completed':s.status}:s)}catch(e){setMsg((e as Error).message)}finally{answerLock.current=false;setBusy(false)}};
  const chooseHiu=()=>{if(busy)return;setMsg('')};
  const chooseGemini=()=>{if(busy)return;onChooseGemini?.()};
  return <section className="daily-drive panel" aria-label="Ôn tập nhanh hằng ngày từ Đề HIU hoặc Đề Gemini">
    <header className="daily-drive__head"><div><span className="daily-drive__kicker"><BookOpenCheck/> ÔN TẬP NHANH</span><h2>5 · 10 · 20 câu hoặc toàn bộ</h2><p>Nguồn → thư mục → số câu → học. Đề HIU dùng ngân hàng đã duyệt; Đề Gemini chuyển sang trình tạo đề A.I theo chủ đề.</p></div></header>
    <div className="daily-drive__source-switch" role="group" aria-label="Chọn nguồn đề ôn tập">
      <button type="button" className="active" aria-pressed="true" disabled={busy} onClick={chooseHiu}><FileCheck2/><span><b>Đề HIU</b><small>Ngân hàng đã duyệt</small></span></button>
      <button type="button" className="ai" aria-pressed="false" disabled={busy} onClick={chooseGemini}><Bot/><span><b>Đề Gemini <em>A.I</em></b><small>A.I soạn theo chủ đề</small></span></button>
    </div>
    <div className="daily-drive__setup" aria-label="Chọn thư mục và số câu">
      {bankStatus==='error'?<button type="button" onClick={()=>setRetry(n=>n+1)}>Thử tải lại danh sách môn</button>:
      bankStatus!=='ready'?<p role="status">{bankStatus==='loading'?'Đang tải môn học…':'Đăng nhập bằng tài khoản được duyệt để xem danh sách môn.'}</p>:
      <SubjectPicker label="Thư mục HIU" allLabel="Tất cả thư mục HIU" subjects={subjects} value={selectedSubject} disabled={busy||guest} onChange={setSelectedSubject}/>}
      <div><span>Số câu</span><div className="daily-drive__count-picker" role="group" aria-label="Số câu ôn tập nhanh">{DAILY_COUNTS.map(count=><button key={count} type="button" className={selectedCount===count?'active':''} disabled={busy||!config?.ready} onClick={()=>setSelectedCount(count)}><b>{count}</b><small>câu</small></button>)}<button type="button" disabled={busy||!config?.ready} onClick={()=>onChooseAll?.(selectedSubject)}><b>Toàn bộ</b><small>luyện theo đợt</small></button></div></div>
      <button className="daily-drive__apply" disabled={busy||!config?.ready} onClick={()=>void openToday(selectedCount,selectedSubject,Boolean(session))}><BookOpenCheck/>{guest?'Cần đăng nhập':session?'Đổi bộ':`Học ${selectedCount} câu`}</button>
      {session&&<small>Đổi thư mục hoặc số câu rồi nhấn “Đổi bộ”; tiến độ của bộ hiện tại sẽ được tạo lại.</small>}
    </div>
    <div className="daily-drive__stats"><span><BookOpenCheck/><small>Bộ hiện tại</small><b>{session?`${total} câu`:'Chưa tạo'}</b></span></div>
    {guest&&!msg&&<div className="daily-drive__message" role="status">Đăng nhập thành viên để mở Ôn tập nhanh và đồng bộ tiến độ theo tài khoản.</div>}
    {msg&&<div className="daily-drive__message" role="status">{msg}</div>}

    {!session?<div className="daily-drive__start"><b>{guest?'Đăng nhập để ôn tập':config?.ready?'Chọn thư mục và số câu để học.':'Chưa có câu đã xác minh.'}</b></div>:session.ready&&current?<div className="daily-drive__practice">
      <div className="daily-drive__progress"><span><b>Câu {idx+1}/{total}</b><small>{current.subject}</small></span><div><i style={{width:`${progress}%`}}/></div><em>{answeredCount}/{total} đã làm</em></div>
      <article className="daily-drive__question"><header><span>{current.generationMethod==='parsed'?'Từ tài liệu gốc':'A.I tạo · đã duyệt'}</span><small>Ngân hàng HIU đã duyệt</small></header><h3>{current.stem}</h3><div className="daily-drive__options">{current.options.map((option,i)=><button key={`${current.id}-${i}`} disabled={busy||selected!==undefined} className={`${selected===i?'selected':''}${currentFeedback&&i===currentFeedback.correctIndex?' correct':''}${currentFeedback&&selected===i&&!currentFeedback.correct?' wrong':''}`} onClick={()=>void choose(i)}><b>{String.fromCharCode(65+i)}</b><span>{option}</span></button>)}</div><QuestionReasoningGuide questionId={current.id} subject={current.subject} topic={current.topic} stem={current.stem} options={current.options} selectedIndex={selected??null} sourceLabel="Ngân hàng HIU đã duyệt"/>{currentFeedback&&<div className={`daily-drive__feedback ${currentFeedback.correct?'ok':'bad'}`}><b>{currentFeedback.correct?'Chính xác':'Chưa chính xác'} · đáp án {String.fromCharCode(65+currentFeedback.correctIndex)}</b><p>{currentFeedback.explanation}</p><small>Đối chiếu: Ngân hàng HIU đã duyệt</small></div>}</article>
      <div className="daily-drive__nav"><button disabled={idx===0||busy} onClick={()=>setIdx(x=>x-1)}>← Trước</button><span>{session.status==='completed'?'Đã hoàn tất bộ hiện tại':'Mỗi câu chỉ ghi nhận lần trả lời đầu tiên'}</span><button disabled={idx>=total-1||busy} onClick={()=>setIdx(x=>x+1)}>Tiếp →</button></div>
    </div>:<div className="daily-drive__start"><b>Chưa có bộ luyện khả dụng.</b></div>}
  </section>;
}