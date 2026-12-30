import gemma_study
import os, json, time, sqlite3, subprocess, urllib.request, threading, http.client, math
from pathlib import Path
BASE=Path(__file__).resolve().parent
ROOT=Path.cwd()
CG=Path('/sys/fs/cgroup/system.slice/ai-team-ollama.service')
MODELS={'study':'bge-m3:latest','review':'gemma4:e4b'}
def idle():
    raw=subprocess.check_output(['ss','-Htn','state','established','( dport = :11434 )'],timeout=3)
    return len(raw.splitlines())
def room():
    mem=int(Path('/proc/meminfo').read_text().split('MemAvailable:')[1].split()[0])
    return mem>=6*1024**2 and os.getloadavg()[1]<3
def eligible(kind,models,clients,free,pressure):
    return room() and clients==0 and (MODELS[kind] in models or (kind=='study' and free>1800)) and free>256 and pressure<1
def ready(kind,params=None):
    if idle():return False
    conn=http.client.HTTPConnection('127.0.0.1',11434,timeout=3)
    try:
        conn.request('GET','/api/ps')
        models=[x['name'] for x in json.load(conn.getresponse())['models']]
    finally:conn.close()
    free=(int((CG/'memory.max').read_text())-int((CG/'memory.current').read_text()))/2**20
    if kind=='study':
        if params is not None:params['keep_alive']='60s' if MODELS[kind] not in models else '5m'
        free+=int((CG/'memory.stat').read_text().split('inactive_file ')[1].split()[0])/2**20
    pressure=float((CG/'memory.pressure').read_text().split('avg10=')[1].split()[0])
    return eligible(kind,models,idle(),free,pressure)
def invoke(kind,data,ready=ready):
    if not ready(kind):raise InterruptedError()
    time.sleep(2)
    if not ready(kind,data):raise InterruptedError()

    conn=http.client.HTTPConnection('127.0.0.1',11434,timeout=70)
    stop=threading.Event()
    cancelled=threading.Event()
    def watch():
        while not stop.wait(.35):
            try:
                if idle()<=1 and room():continue
            except Exception:pass
            cancelled.set()
            import socket
            try:conn.sock.shutdown(socket.SHUT_RDWR)
            except Exception:pass
            return
    try:
        conn.connect()
        if idle()!=1:raise InterruptedError()
        threading.Thread(target=watch,daemon=True).start()
        conn.request('POST','/api/'+('embed' if kind=='study' else 'generate'),json.dumps(dict(model=MODELS[kind],**data)),{'Content-Type':'application/json'})
        res=conn.getresponse()
        if res.status!=200:raise RuntimeError('provider')
        result=json.load(res)
        if cancelled.is_set():raise InterruptedError()
        return result
    finally:
        stop.set()
        conn.close()
def image():
    data=json.loads(subprocess.check_output(['node',str(BASE/'image.mjs')],timeout=30))
    assert data['count']==3 and data['valid']==3
    return data
def study():
    items=['Giải phẫu học','Sinh lý học','Hóa sinh','Lý sinh','Sinh học và di truyền','Giải phẫu']
    vectors=invoke('study',{'input':items})['embeddings']
    if len(vectors)!=len(items) or any(len(v)!=1024 or not all(map(math.isfinite,v)) for v in vectors):raise ValueError()
    scores=[sum(a*b for a,b in zip(v,vectors[-1])) for v in vectors[:-1]]
    if scores.index(max(scores))!=0:raise ValueError()
    return {'topics':items[:-1],'vectors':vectors[:-1],'probe':'ok'}
def review(snapshot):
    choices=['CHECK_STUDY','CHECK_TONGUE','CHECK_BOTH','NO_ACTION']
    r=invoke('review',dict(stream=False,think=False,prompt='Review service flags. Return CHECK_STUDY for study only failed, CHECK_TONGUE for tongue only failed, CHECK_BOTH for both failed, else NO_ACTION. '+json.dumps(snapshot),format={'type':'string','enum':choices},options={'temperature':0,'num_predict':16}))
    v=json.loads(r['response'])
    if v not in choices:raise ValueError()
    return {'advisory':v}
def ci():
    url='https://api.github.com/repos/drngovothiennhan/yhct-hiu-4-0/actions/workflows/vercel-production.yml/runs?per_page=1&branch=main'
    with urllib.request.urlopen(url,timeout=10) as f:
        row=json.load(f)['workflow_runs'][0]
    return {k:row[k] for k in ['id','status','conclusion','head_sha']}
def publish():
    import base64
    from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey
    def read(name,ttl):
        entry=json.loads(Path(name+'.json').read_text())
        if not 0<=time.time()-entry['at']<ttl:raise InterruptedError()
        return entry['result']
    studydata=read('study-v2',8*86400)
    if studydata['probe']!='ok' or read('image',2*86400)['valid']!=3:raise InterruptedError()
    vec=studydata['vectors']
    # Cosine similarity of public course titles, no user query.
    def dot(a,b):return sum(x*y for x,y in zip(a,b))
    def sim(i,j):return dot(vec[i],vec[j])/math.sqrt(dot(vec[i],vec[i])*dot(vec[j],vec[j]))
    rank=[sorted([j for j in range(5) if i!=j],key=lambda j:-sim(i,j)) for i in range(5)]
    # Encode QC flags by priority: framing, exposure, clipping, focus, resolution, contrast.
    qc=[next((idx for idx in [0,2,5,3,1,4] if mask & (1<<idx)),6) for mask in range(64)]
    now=int(time.time())
    payload=json.dumps(dict(v=1,at=now,rank=rank,qc=qc,**gemma_study.extra()),separators=(',',':')).encode()
    key=Ed25519PrivateKey.from_private_bytes(Path('publish.key').read_bytes())
    req=urllib.request.Request('https://hiutmc.com/hiu-ops/v1',data=payload,headers={'Content-Type':'application/json','User-Agent':'HIU-Ops/1.0','X-HIU-Sig':base64.b64encode(key.sign(payload)).decode()})
    with urllib.request.urlopen(req,timeout=10) as res:
        if res.status!=200 or json.load(res).get('at')!=now:raise ValueError()
    return {'published':now}


def main():
    os.umask(0o077)
    import fcntl
    lock=open('worker.lock','a')
    fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB)
    db=sqlite3.connect('jobs.db')
    db.execute('create table if not exists jobs(name text primary key,due int,state text,updated int)')
    def job(name,period,fn):
        now=int(time.time())
        row=db.execute('select due from jobs where name=?',(name,)).fetchone()
        if row and row[0]>now:return
        try:
            if name!='ci' and not room():raise InterruptedError()
            result=fn()
            tmp=Path(name+'.tmp')
            tmp.write_text(json.dumps({'at':now,'result':result}))
            tmp.replace(name+'.json')
            state='ok'
        except InterruptedError:state='deferred';period=600
        except Exception as e:state=type(e).__name__;period=1800
        db.execute('insert or replace into jobs values(?,?,?,?)',(name,now+period,state,now))
        db.commit()
        print(name,state)
    job('ci',1200,ci)
    job('image',86400,image)
    job('study-v2',604800,study)
    def audit():
        snap={}
        for name,path in [('study','study'),('tongue','thietchan')]:
            try:
                req=urllib.request.Request('https://hiutmc.com/apps/'+path+'/api/health',headers={'User-Agent':'HIU-Ops/1.0','Cache-Control':'no-cache'})
                with urllib.request.urlopen(req,timeout=8) as r:
                    snap[name]=json.load(r).get('ok') is not True
            except Exception:snap[name]=True
        prev=Path('audit-v2.json')
        old=json.loads(prev.read_text()) if prev.exists() else {}
        if old.get('result')==snap and 0<time.time()-old.get('at',0)<2700 and any(snap.values()):
            job('review',3600,lambda:review(snap))
        elif not any(snap.values()):
            Path('review.json').unlink(missing_ok=True)
        return snap
    job('audit-v2',900,audit)
    import sys
    job('gemma-study',86400,lambda:gemma_study.generate(sys.modules[__name__]))
    if gemma_study.extra() and not Path('gemma-published').exists():
        job('first-gemma-publish',21600,publish)
        if Path('first-gemma-publish.json').exists():Path('gemma-published').touch()
    else:
        job('publish',21600,publish)
    db.close()
if __name__=='__main__':main()
