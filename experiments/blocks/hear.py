# Faults of one plugin, by the criteria in CRITERIA.md. usage: hear.py <plugin.vst3> <lead|bass|drums|pad>. It does not know which group the plugin is from.
import json, sys, time
import numpy as np, pedalboard
path, kind = sys.argv[1:3]; drums = kind == "drums"; keys = [36, 38, 42] if drums else {"bass": [33], "pad": [57, 60, 64]}.get(kind, [69])
load = lambda: pedalboard.load_plugin(path, initialization_timeout=0.2 if drums else 10)  # it waits that long for middle C, where a drum kit is silent
on = lambda n, t=0.01, v=100: (bytes([0x90, n, v]), t); off = lambda n, t: (bytes([0x80, n, 0]), t)
def run(p, m, d, sr=48000, reset=True): return p(m, duration=d, sample_rate=sr, num_channels=2, buffer_size=128, reset=reset)
p = load(); knobs = [k for k in p.parameters if "midi" not in k]; r = {"knobs": len(knobs)}
start = {k: p.parameters[k].raw_value for k in knobs}
x = run(p, [on(n) for n in keys], 2.0); r["peak"] = float(np.abs(x).max()); r["soft"] = float(np.abs(run(p, [on(n, v=25) for n in keys], 2.0)).max() / max(r["peak"], 1e-9))
r["stereo"] = float(np.abs(x[0] - x[1]).max() / max(r["peak"], 1e-9))
y = run(p, [on(n) for n in keys] + [off(n, 1.0) for n in keys], 11.5); r["left"] = float(np.abs(y[:, -24000:]).max())
if not drums:  # tuning: the strongest peak near a harmonic-free octave of the key
    n = keys[0]; z = run(load(), [on(n)], 3.0).mean(0)[48000:48000 + 65536]; s = np.abs(np.fft.rfft(z * np.hanning(len(z)), 1 << 19)); f = np.fft.rfftfreq(1 << 19, 1 / 48000); best = None
    for o in (-2, -1, 0, 1, 2):
        hz = 440 * 2 ** ((n - 69) / 12 + o); w = (f > hz * 2 ** (-50 / 1200)) & (f < hz * 2 ** (50 / 1200))
        if hz < 25: continue
        e = (s[w] ** 2).sum()
        if best is None or e > best[0]: best = (e, 1200 * np.log2((f[w] * s[w] ** 2).sum() / e / hz))
    r["cents"] = float(best[1])
    def spec(sr):
        q = load(); a = run(q, [on(96)], 1.6, sr).mean(0)[int(.5 * sr):int(1.5 * sr)]; a = a * np.blackman(len(a)); return np.abs(np.fft.rfft(a)[:16000]) ** 2 / len(a) ** 2
    lo, hi = spec(48000), spec(192000); wide = np.array([hi[max(0, i - 40):i + 41].max() for i in range(len(hi))]); extra = np.where(lo > 10 * wide, lo, 0)[40:]
    r["alias"] = float(10 * np.log10(max(extra.sum(), 1e-20) / lo[40:].sum())); r["at C7"] = float(10 * np.log10(lo[40:].sum() / max(hi[40:].sum(), 1e-30)))
n = np.arange(-128, 129); FIR = -np.sinc(n / 2.4) / 2.4 * np.blackman(257); FIR[128] += 1  # above 10 kHz
top = lambda a: np.convolve(a, FIR, "same"); clicks = {}; wild = []
for k in knobs:
    for v in (0.0, 1.0):
        q = load(); q.parameters[k].raw_value = v; e = run(q, [on(n) for n in keys] + [off(n, .6) for n in keys], 1.2)
        if not np.isfinite(e).all() or np.abs(e).max() > 4: wild.append(f"{k}={v:g}")
    if len(getattr(p.parameters[k], "valid_values", [])) in range(1, 40) or drums: continue
    worst = -99
    for v in (0.0, 1.0):
        q = load(); a = run(q, [on(n) for n in keys], 1.0); q.parameters[k].raw_value = v; b = run(q, [], 1.0, reset=False); h = top(np.concatenate([a, b], 1).mean(0)); at = a.shape[1]
        steady = max(np.abs(h[at - 9600:at - 480]).max(), np.abs(h[at + 14400:at + 28800]).max(), 1e-4); worst = max(worst, 20 * np.log10(np.abs(h[at - 200:at + 4800]).max() / steady))
    clicks[k] = round(float(worst), 1)
r["clicks"] = {k: v for k, v in clicks.items() if v > 20}; r["wild"] = wild
q = load(); run(q, [on(n) for n in keys], .2); t = time.perf_counter(); run(q, [on(n) for n in (keys + [48, 52, 55, 59])[:4]], 10.0); r["us"] = round((time.perf_counter() - t) / (480000 / 128) * 1e6)
r["faults"] = [n for n, bad in (("silent", r["peak"] < .01), ("wild knobs", wild), ("out of tune", abs(r.get("cents", 0)) > 10), ("never ends", r["left"] > 1e-3), ("aliasing", r.get("alias", -99) > -40), ("clicks", r["clicks"])) if bad]
print(json.dumps(r))
