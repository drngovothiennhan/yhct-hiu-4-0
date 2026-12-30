import hub,gemma_study,json,time
start=time.time()
plans=gemma_study.generate(hub)
print('plans',plans,'elapsed',time.time()-start)
hub.Path('gemma-study.json').write_text(json.dumps({'at':int(start),'result':plans}))
