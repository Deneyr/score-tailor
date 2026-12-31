"""Rend les sons d'écoute à partir d'une banque SoundFont.

    python3 tools/samples.py                 rend seulement les sons manquants
    python3 tools/samples.py 40 41 drums     rend ces sons-là

Il faut : fluidsynth, ffmpeg, pip install mido numpy, et FluidR3_GM.sf2
(variable SOUNDFONT pour indiquer un autre chemin).
"""
import os, subprocess, sys, tempfile
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
import mido, numpy as np

SR = 44100
SF = os.environ.get("SOUNDFONT", "/usr/share/sounds/sf2/FluidR3_GM.sf2")
OUT = Path(__file__).resolve().parent.parent / "app" / "samples"
SLOT, LOW, STEP, COUNT = 4.6, 24, 6, 13            # une note toutes les 6 demi-tons, 4,6 s chacune
DECAY = set(range(16)) | {24, 25, 26, 27, 28, 31} | set(range(32, 38)) | {45, 46, 47} | set(range(104, 109)) | set(range(112, 122)) | {123, 127}
DRUMS = [36, 38, 41, 43, 45, 47, 49, 51]           # DR dans app/app.js
DRUMS2 = [37, 39, 42, 46, 52, 53, 54, 56, 60, 61, 62, 63, 64, 75, 76, 81]  # DR2 dans app/app.js


def render(name, notes, drum, slot, sustain):
    mid = mido.MidiFile(ticks_per_beat=480); tr = mido.MidiTrack(); mid.tracks.append(tr); ch = 9 if drum else 0
    if not drum: tr.append(mido.Message("program_change", channel=ch, program=int(name)))
    for cc in (91, 93): tr.append(mido.Message("control_change", channel=ch, control=cc, value=0))
    ticks = lambda s: round(s * 960)
    for p in notes:
        tr.append(mido.Message("note_on", channel=ch, note=p, velocity=100))
        tr.append(mido.Message("note_off", channel=ch, note=p, time=ticks(slot - .15)))
        tr.append(mido.Message("control_change", channel=ch, control=120, value=0, time=ticks(.15)))
    with tempfile.TemporaryDirectory() as d:
        f = f"{d}/{name}"; mid.save(f + ".mid")
        subprocess.run(["fluidsynth", "-ni", "-R", "0", "-C", "0", "-g", "0.8", "-r", str(SR), "-F", f + ".wav", SF, f + ".mid"], capture_output=True, check=True)
        raw = subprocess.run(["ffmpeg", "-v", "error", "-i", f + ".wav", "-ac", "1", "-f", "f32le", "-"], capture_output=True, check=True).stdout
    n = len(notes); size = int(slot * SR); x = np.frombuffer(raw, "<f4").copy(); x = np.pad(x, (0, max(0, n * size - len(x))))[: n * size]
    sm = lambda s: int(s * SR)
    for i in range(n):
        y = x[i * size:(i + 1) * size]
        if sustain:                                 # boucle fondue entre 1,8 s et 4 s
            a, b, c = sm(1.8), sm(4.0), sm(.4); w = np.linspace(0, 1, c)
            y[b - c:b] = y[b - c:b] * np.sqrt(1 - w) + y[a - c:a] * np.sqrt(w); y[b:b + c] = y[a:a + c]; y[b + c:] = 0
        y[-sm(.1):] *= np.linspace(1, 0, sm(.1))
    peak = np.sqrt(np.mean(np.sort(np.abs(x))[-len(x) // 20:] ** 2)); x = np.clip(x * .35 / max(peak, 1e-6), -1, 1)
    subprocess.run(["ffmpeg", "-v", "error", "-y", "-f", "f32le", "-ar", str(SR), "-ac", "1", "-i", "-", "-b:a", "64k", str(OUT / f"{name}.mp3")], input=x.astype("<f4").tobytes(), check=True)
    print(name)


def job(name):
    if name == "drums": return render(name, DRUMS, True, SLOT, False)
    if name == "drums2": return render(name, DRUMS2, True, 2.4, False)
    return render(name, [LOW + STEP * i for i in range(COUNT)], False, SLOT, int(name) not in DECAY)


if __name__ == "__main__":
    every = [str(i) for i in range(128)] + ["drums", "drums2"]
    todo = sys.argv[1:] or [n for n in every if not (OUT / f"{n}.mp3").exists()]
    if bad := [n for n in todo if n not in every]: sys.exit("Son inconnu : " + ", ".join(bad))
    list(ThreadPoolExecutor(4).map(job, todo)); print(len(todo), "son(s) rendu(s)")
