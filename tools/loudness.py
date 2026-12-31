"""Mesure le niveau perçu de chaque son, par zone de hauteur, et écrit app/loudness.js.

    python3 tools/loudness.py      (il faut ffmpeg et numpy)

Le mixage automatique s'appuie sur ce tableau : à relancer après un changement de sons.
"""
import subprocess,numpy as np,json
from pathlib import Path
ROOT=Path(__file__).resolve().parent.parent
from concurrent.futures import ThreadPoolExecutor
SR=44100
def cur(f):
    f=np.maximum(f,10.);a=(12194**2*f**4)/((f**2+20.6**2)*np.sqrt((f**2+107.7**2)*(f**2+737.9**2))*(f**2+12194**2))*1.2589
    return np.sqrt(a)   # moitié de la pondération A : écoute à niveau moyen
def one(k):
    raw=subprocess.run(['ffmpeg','-v','error','-i',str(ROOT/'app'/'samples'/f'{k}.mp3'),'-ac','1','-ar',str(SR),'-f','f32le','-'],capture_output=True).stdout
    x=np.frombuffer(raw,'<f4');S=2.5 if k=='drums' else 4.6
    n=8 if k=='drums' else 13;S=len(x)/SR/n if k=='drums' else 4.6;o=[]
    for i in range(n):
        y=x[int(i*S*SR):int((i*S+1.0)*SR)]
        if len(y)<100:o.append(-60);continue
        F=np.fft.rfft(y);f=np.fft.rfftfreq(len(y),1/SR);p=np.sum(np.abs(F*cur(f))**2)*2/len(y)**2
        o.append(int(round(max(-60,10*np.log10(p+1e-9)))))
    return o
with ThreadPoolExecutor(4) as ex:R=list(ex.map(one,[str(i) for i in range(128)]+['drums']))
(ROOT/'app'/'loudness.js').write_text('// Généré par tools/loudness.py : niveau perçu de chaque instrument, par zone de hauteur\nglobalThis.LOUD='+json.dumps(R,separators=(',',':'))+';\n',encoding='utf-8')
print(len(R),'sons mesurés')
