# reads the log of a REAPER run: does the DAW show what the plugin holds, for every knob?
import base64, json, math, pathlib, re, sys
knobs = json.loads((pathlib.Path(__file__).parent.parent / "plugin/gen/mochi/knobs.json").read_text()); bad = seen = 0; last = None
for l in open(sys.argv[1]):
    if not l.startswith("both"): continue
    f = l.split(); shown = [float(x) for x in f[2:14]]; raw = b"".join(base64.b64decode(x + "=" * (-len(x) % 4)) for x in f[14:]); text = raw[raw.index(b"v1\n"):].decode("latin1"); held = []
    for k in knobs:
        v = float(re.search(re.escape(k["id"]) + r" (\S+)", text).group(1)); held.append(v / (len(k["choices"]) - 1) if k["choices"] else math.log(v / k["min"]) / math.log(k["max"] / k["min"]) if k["log"] else (v - k["min"]) / (k["max"] - k["min"]))
    wrong = [k["id"].split(".")[1] for k, a, b in zip(knobs, shown, held) if abs(a - b) > 2e-3]; seen += 1; bad += bool(wrong)
    if (wrong, held) != last: print(f[1], "s", "agree" if not wrong else "DIFFER: " + ", ".join(wrong)); last = (wrong, held)
print("moments checked", seen, "| with a difference", bad)
