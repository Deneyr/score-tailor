"""Prépare un corpus public (musiques distribuées avec music21) dans .corpus/ pour l'entraînement et les essais larges.

    pip install music21 && python3 tools/corpus.py      (environ 10 minutes)

Ces fichiers ne sont pas versionnés : seules des statistiques d'intervalles en sont tirées.
"""
import music21 as m, random, json, warnings, os
os.chdir(os.path.join(os.path.dirname(os.path.abspath(__file__)), '..')); os.makedirs('.corpus', exist_ok=True)
warnings.filterwarnings('ignore'); random.seed(7)
c=m.corpus; out=[]
def save(s,name,tonic,mode,kind):
    try:
        ts=s.recurse().getElementsByClass(m.meter.TimeSignature); t=ts[0].ratioString if len(ts) else '4/4'
        f=f'.corpus/{name}.mid'; s.write('midi',f); out.append(dict(f=f,t=tonic,minor=mode=='minor',ts=t,kind=kind))
    except Exception as e: pass
    if len(out)%10==0: json.dump(out,open('.corpus/index.json','w'))
core=[str(p) for p in c.getCorePaths()]
ess=[p for p in core if 'essenFolksong' in p and p.endswith('.abc')]; n=0
random.shuffle(ess)
import time;T=time.time()
for p in ess:
    if time.time()-T>150: break
    if os.path.getsize(p)>400000: continue
    try: op=m.converter.parse(p)
    except Exception: continue
    sc=list(op.scores) if hasattr(op,'scores') else []
    random.shuffle(sc)
    for s in sc[:14]:
        ks=list(s.recurse().getElementsByClass(m.key.Key))
        if ks and ks[0].mode in('major','minor') and len(s.recurse().notes)>24: save(s,f'folk{n}',ks[0].tonic.pitchClass,ks[0].mode,'folk'); n+=1
ch=[p for p in core if '/bach/bwv' in p and p.endswith(('.mxl','.xml'))]; random.shuffle(ch); n=0
for p in ch:
    if n>=60 or time.time()-T>330: break
    try:
        s=m.converter.parse(p); k=s.recurse().getElementsByClass(m.key.KeySignature)[0]; b=list(s.parts[-1].recurse().notes)[-1]; r=(b.root() if b.isChord else b.pitch).pitchClass
        M=k.asKey('major').tonic.pitchClass; mi=k.asKey('minor').tonic.pitchClass
        if r==M: save(s,f'choral{n}',M,'major','choral'); n+=1
        elif r==mi: save(s,f'choral{n}',mi,'minor','choral'); n+=1
    except Exception: pass
q=[p for p in core if any(x in p for x in('/mozart/','/haydn/','/beethoven/','/joplin/','/schumann','/schubert','/corelli','/handel')) and p.endswith(('.mxl','.xml','.krn'))]; random.shuffle(q); n=0
for p in q:
    if time.time()-T>520: break
    if os.path.getsize(p)>250000: continue
    try:
        s=m.converter.parse(p); k=s.recurse().getElementsByClass(m.key.KeySignature)[0]; b=[x for x in s.parts[-1].recurse().notes][-1]; r=(b.root() if b.isChord else b.pitch).pitchClass; M=k.asKey('major').tonic.pitchClass; mi=k.asKey('minor').tonic.pitchClass
        if r in(M,mi): save(s,f'inst{n}',r,'major' if r==M else 'minor','instr'); n+=1
    except Exception: pass
json.dump(out,open('.corpus/index.json','w'))
from collections import Counter
print(len(out),Counter((o['kind'],o['minor']) for o in out),Counter(o['ts'] for o in out).most_common(10))
