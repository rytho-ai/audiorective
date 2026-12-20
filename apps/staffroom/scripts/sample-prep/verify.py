"""Measure the loops of the finished files, from the files themselves.

Usage: uv run --python 3.12 python verify.py <samples_dir> [inst ...]
<samples_dir> is public/samples (manifest.json and <inst>/<layer>/<root>.flac). For every looped zone it prints, per instrument,
the median and the worst few of:
  lvl    level step across the seam in dB (RMS of the 20 ms before loopEnd against the 20 ms after loopStart)
  spec   RMS difference in dB of the 1/3-octave band levels (100 Hz to 8 kHz) of the 4096 samples before loopEnd and after loopStart
  step   the sample jump at the seam divided by the largest jump inside the loop
  drift  level change in dB from the first to the last fifth of the loop
  base   the same spec measure between two windows 100 ms apart inside the loop: how much the sound moves by itself
Writes <samples_dir>/../verify-<inst>.json next to the samples' parent (not inside it) when --json is given.
"""
import sys, json, numpy as np, soundfile as sf

SR = 44100
args = [a for a in sys.argv[1:] if not a.startswith("--")]
root, only = args[0], set(args[1:])
man = json.load(open(root + "/manifest.json"))
rms = lambda x: np.sqrt(np.mean(x**2) + 1e-20)
db = lambda v: 20 * np.log10(v + 1e-12)


def bands(z):
    w = np.hanning(len(z)); P = np.abs(np.fft.rfft(z * w)) ** 2; fr = np.fft.rfftfreq(len(z), 1 / SR); o = []
    for fc in 100 * 2 ** (np.arange(0, 6.4, 1 / 3)):
        m = (fr >= fc / 2 ** (1 / 6)) & (fr < fc * 2 ** (1 / 6))
        if m.sum() > 1: o.append(10 * np.log10(P[m].sum() + 1e-12))
    return np.array(o)


rows = []
for inst, entry in man.items():
    if isinstance(entry, list) or (only and inst not in only): continue
    for L in entry["layers"]:
        for z in L["zones"]:
            if "loopStart" not in z: continue
            x, sr = sf.read(f"{root}/{inst}/{L['name']}/{z['root']}.flac", dtype="float64"); assert sr == SR and x.ndim == 1
            ls, le = round(z["loopStart"] * SR), round(z["loopEnd"] * SR); loop = x[ls:le]; w = 882
            q = len(loop) // 5
            a = ls + 2000; b = a + 4096 + 4410
            rows.append(dict(inst=inst, layer=L["name"], file=f"{inst}/{L['name']}/{z['root']}.flac", dur=len(x) / SR, loop=(le - ls) / SR,
                lvl=float(abs(db(rms(x[le - w:le])) - db(rms(x[ls:ls + w])))),
                spec=float(np.sqrt(np.mean((bands(x[le - 4096:le]) - bands(x[ls:ls + 4096])) ** 2))),
                step=float(abs(x[ls] - x[le - 1]) / np.abs(np.diff(loop)).max()),
                drift=float(db(rms(loop[-q:])) - db(rms(loop[:q]))),
                base=float(np.sqrt(np.mean((bands(x[a:a + 4096]) - bands(x[b:b + 4096])) ** 2))) if b + 4096 < le - 1800 else None,
                loop_rms_db=float(db(rms(loop)))))
for inst in dict.fromkeys(r["inst"] for r in rows):
    r = [a for a in rows if a["inst"] == inst]
    print(inst, len(r), "files; length %.2f-%.2f s;" % (min(a["dur"] for a in r), max(a["dur"] for a in r)), "loop %.2f-%.2f s" % (min(a["loop"] for a in r), max(a["loop"] for a in r)))
    for k in ("lvl", "spec", "step", "drift"):
        v = sorted(r, key=lambda a: -abs(a[k]))
        print("  %-5s median %.2f max %.2f" % (k, np.median([abs(a[k]) for a in r]), abs(v[0][k])), "worst:", [(a["layer"], a["file"].split("/")[-1], round(a[k], 2)) for a in v[:3]])
    bs = [a["base"] for a in r if a["base"] is not None]
    if bs: print("  base  median %.2f max %.2f" % (np.median(bs), max(bs)))
if "--json" in sys.argv: json.dump(rows, open(root + "/../verify.json", "w"), indent=1)
