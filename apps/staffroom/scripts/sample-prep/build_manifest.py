"""Write the app's sample manifest entries from the results of process.py.

Usage: uv run --python 3.12 python build_manifest.py <out_dir> <manifest.json> <inst> [<inst> ...]
Reads <out_dir>/<inst>_meta.json and sets <inst> in public/samples/manifest.json (other entries stay).
The velocity splits below are the app's choice, not the recording's: Staffroom's dynamics put a note without a mark at
velocity 0.8 (mf) and pp, p, mp, mf, f, ff at 0.36, 0.48, 0.64, 0.8, 0.96 and 1.0, so a split is placed to give every
instrument's recorded dynamics a clear share of those (see "Dynamics and layers" in DEVELOPMENT.md).
"""
import json, sys

SR = 44100
GAP = 0.0001  # the sampler compares velocity as MIDI byte / 127, so no velocity falls inside the gap
# layer name -> highest velocity; the layer below ends there, the next one starts a hair above
SPLITS = {
    "clarinet": [("soft", 0.54), ("medium", 0.88), ("loud", 1.0)],  # pp p | mp mf | f ff
    "trumpet": [("soft", 0.7), ("loud", 1.0)],  # pp p mp | mf f ff (the soft recording is 16 dB under the loud one: an unmarked note must not fall into it)
}

out_dir, manifest_path, *insts = sys.argv[1:]
manifest = json.load(open(manifest_path))
for inst in insts:
    meta = json.load(open(f"{out_dir}/{inst}_meta.json"))
    splits = SPLITS.get(inst, [(None, 1.0)])
    layers, low = [], 0.0
    for name, high in splits:
        files = sorted((f for f in meta["files"] if f["layer"] == name or name is None), key=lambda f: f["rootNote"])
        layers.append({
            "name": name or "main",
            "lowVelocity": low,
            "highVelocity": high,
            "zones": [
                {"root": f["rootNote"], **({"cents": round(f["cents"], 1)} if inst in SPLITS else {}), "loopStart": round(f["ls"] / SR, 6), "loopEnd": round(f["le"] / SR, 6)}
                for f in files
            ],
        })
        low = round(high + GAP, 4)
    manifest[inst] = {"format": "flac", "layers": layers}
json.dump(manifest, open(manifest_path, "w"), indent=1)
open(manifest_path, "a").write("\n")
print({i: [(l["name"], l["lowVelocity"], l["highVelocity"], len(l["zones"])) for l in manifest[i]["layers"]] for i in insts})
