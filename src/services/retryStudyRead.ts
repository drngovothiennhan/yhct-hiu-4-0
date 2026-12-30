// Only for read-only Study chat. No replay of quizzes or answer submissions.
export async function retryStudyRead(send:()=>Promise<Response>,signal:AbortSignal){
  const started=Date.now();
  const response=await send();
  if(![429,502,503,504].includes(response.status))return response;
  const retry=response.headers.get('Retry-After');
  if(response.status===429&&!retry)return response;
  const seconds=retry===null?3:Number(retry);
  if(!Number.isFinite(seconds)||seconds<=0)return response;
  const delay=seconds*1000+Math.floor(Math.random()*1200);
  if(Date.now()-started+delay>26000)return response;
  signal.throwIfAborted();
  await new Promise<void>((resolve,reject)=>{
    const abort=()=>{clearTimeout(timer);reject(signal.reason)};
    const timer=setTimeout(()=>{signal.removeEventListener('abort',abort);resolve()},delay);
    signal.addEventListener('abort',abort,{once:true});
  });
  signal.throwIfAborted();
  if(Date.now()-started>26000)return response;
  return send();
}
