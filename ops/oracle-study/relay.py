"""Outbound only. Accept numeric topics, never free text or credentials from clients."""
import base64, json, os, time, secrets, urllib.request, fcntl, signal
from pathlib import Path
from cryptography.hazmat.primitives.serialization import load_pem_private_key
import hub, gemma_study

url='https://hiutmc.com/hiu-ops/gemma'
key=load_pem_private_key((Path(os.environ['CREDENTIALS_DIRECTORY'])/'relay.pem').read_bytes(),None)
topics=json.loads(Path(__file__).with_name('study-topics.json').read_text())
def send(op,ident,**data):
    raw=json.dumps(dict(op=op,id=ident,at=int(time.time()*1000),**data),ensure_ascii=False).encode()
    req=urllib.request.Request(url,data=raw,headers={'User-Agent':'HIU-Study/1.0','Content-Type':'application/json','X-HIU-Signature':base64.b64encode(key.sign(raw)).decode()})
    with urllib.request.urlopen(req,timeout=30) as res:
        if res.status==200:return json.loads(res.read(512))

def alarm(*_):raise TimeoutError()
signal.signal(signal.SIGALRM,alarm)
def answer(i):
    if type(i)!=int or not 0<=i<len(topics):return ''
    with open('worker.lock','a') as lock:
        fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB)
        prompt='Giải thích khái niệm “'+topics[i]+'” cho sinh viên bằng tiếng Việt trong 1 hoặc 2 câu ngắn, tối đa 35 từ. Nêu định nghĩa trực tiếp, nếu là lý thuyết YHCT ghi rõ phạm vi. Không tư vấn chẩn đoán hay điều trị, không nêu nguồn, không dùng markdown.'
        signal.alarm(15)
        try:
            out=hub.invoke('review',dict(stream=False,think=False,prompt=prompt,options={'temperature':0,'num_predict':88}),ready=gemma_study.guard(hub))
            text=out['response'].strip()
            if out.get('done_reason')=='stop' and 20<=len(text)<=430 and text.endswith(('.','!','。')):return text
            return ''
        finally:signal.alarm(0)

cache={}
while True:
    try:
        job=send('poll',secrets.token_hex(16))
        if not job:continue
        i=job['topic']
        hit=cache.get(i,(0,''))
        reused=time.monotonic()<hit[0]
        started=time.monotonic()
        try:text=hit[1] if reused else answer(i)
        except Exception as exc:
            print('defer',type(exc).__name__,flush=True)
            text=''
        if text and not reused:cache[i]=(time.monotonic()+21600,text)
        send('reply',job['id'],text=text)
        print('reply',bool(text),'cached',reused,'ms',int((time.monotonic()-started)*1000),flush=True)
        if not reused:time.sleep(25)
    except Exception as exc:
        print('relay',type(exc).__name__,getattr(exc,'code',0),flush=True)
        time.sleep(10)
