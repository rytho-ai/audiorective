# The VST3 in a real plugin host (Pedalboard, JUCE based): against the browser, across block sizes, state, two instances.
import json, subprocess, sys, pathlib
import numpy as np, pedalboard
here = pathlib.Path(__file__).parent.parent
key, name, knob = (sys.argv + ["", "", ""])[1:4] if len(sys.argv) > 3 else ("src", "Audiorective Probe Synth", "cutoff")
path = str(here / f"build/cmake/out/{name}.vst3")
notes = json.loads(subprocess.check_output(["node", str(here / "test/notes.mjs")]))
N, SR = 480000, 48000
midi = [(bytes([0x90 if v else 0x80, n, v]), (at + 0.25) / SR) for at, n, v in notes]
def load(): return pedalboard.load_plugin(path)
def render(p, bs=512): return p(midi, duration=N / SR, sample_rate=SR, num_channels=2, buffer_size=bs, reset=True)
db = lambda x: "-inf" if x == 0 else f"{20*np.log10(x):.1f} dB"
p = load(); print("loaded", p.name, "| params", {k: str(v) for k, v in p.parameters.items()})
a = render(p); ref = np.fromfile(here / f"build/browser-{key}.f32", "<f4").reshape(2, -1)
print("peak vst", np.abs(a).max(), "browser", np.abs(ref).max(), "shapes", a.shape, ref.shape)
for off in range(-3, 4):
    x, y = a[:, 10:N-10], ref[:, 10+off:N-10+off]; e = np.abs(x - y).max()
    if off == 0 or e < 1e-3: print(f"offset {off}: largest difference {e:.3g} ({db(e)})", "first at", int(np.argmax(np.abs(x-y)[0] > 1e-5)))
for bs in (32, 100, 128, 1024, 4096): print("block", bs, "vs 512:", db(np.abs(render(p, bs) - a).max()))
np.save(here / f"build/vst-{key}.npy", a)
key = [k for k in p.parameters if knob in k.lower()][0]
q = load(); setattr(q, key, p.parameters[key].valid_values[-1] if hasattr(p.parameters[key], "valid_values") else 1); b = render(q)
print("second instance with an open filter differs from the first by", db(np.abs(b - a).max()), "| first unchanged:", np.array_equal(render(p), a))
z = load(); z.raw_state = q.raw_state; print("state copied to a new instance: same sound", np.array_equal(render(z), b), "| same params", all(abs(z.parameters[k].raw_value - q.parameters[k].raw_value) < 1e-6 for k in q.parameters))
