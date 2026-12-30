"""Run from the existing locked hiu-ops timer. No prompts from clients."""
import json, time
from pathlib import Path

def guard(hub):
    # Only reclaim inactive file cache, never count swap or anonymous memory.
    def ready(kind, params=None):
        c=hub.CG
        if hub.idle() or not hub.room():return False
        conn=hub.http.client.HTTPConnection('127.0.0.1',11434,timeout=2)
        try:
            conn.request('GET','/api/ps')
            if not any(m['name']=='gemma4:e4b' for m in json.load(conn.getresponse())['models']):return False
        finally:conn.close()
        available=int((c/'memory.max').read_text())-int((c/'memory.current').read_text())
        inactive=int((c/'memory.stat').read_text().split('inactive_file ')[1].split()[0])
        return available+inactive>768*1024**2 and float((c/'memory.pressure').read_text().split('avg10=')[1].split()[0])<0.5 and not hub.idle()
    return ready

def generate(hub):
    ready=guard(hub)
    if not ready('review'):raise InterruptedError()
    prompt="""Design a study session. Choose three different activity letters per subject in pedagogical order, no separators within a triplet. A draw a labelled diagram, B recall definitions from memory, C compare two concepts, D explain a mechanism aloud, E solve a practice problem, F reconstruct a sequence, G identify structures from a picture, H test recall without notes. Return one JSON array of 8 triplets for anatomy, physiology, biochemistry, biophysics, genetics, traditional medicine theory, histology, general study, in exactly that order."""
    data=hub.invoke('review',dict(stream=False,think=False,prompt=prompt,format={'type':'array','minItems':8,'maxItems':8,'items':{'type':'string','pattern':'^[A-H]{3}$'}},options={'temperature':0,'num_predict':80}),ready=ready)
    plans=json.loads(data['response'])
    if not valid(plans):raise ValueError('invalid triplets')
    return plans

def valid(items):
    return isinstance(items,list) and len(items)==8 and all(isinstance(s,str) and len(s)==len(set(s))==3 and set(s)<=set('ABCDEFGH') for s in items)

def extra():
    try:
        d=json.loads(Path('gemma-study.json').read_text())
        if 0<=time.time()-d['at']<7*86400 and valid(d['result']):
            return {'gemma':{'at':d['at'],'plans':d['result']}}
    except (OSError,ValueError,KeyError,TypeError):pass
    return {}
