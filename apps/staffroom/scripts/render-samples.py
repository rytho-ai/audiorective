"""Render the bundled one-shot instrument samples from FluidR3_GM with fluidsynth.

Usage: python scripts/render-samples.py /usr/share/sounds/sf2/FluidR3_GM.sf2
Writes public/samples/<instrument>/<midi>.mp3 (mono, 44.1 kHz) and the instrument's list of roots in manifest.json.
Needs fluidsynth and ffmpeg on PATH.
Only the instruments whose notes die away by themselves are here (piano, the guitars, bass guitar). The sustained ones
(flute, clarinet, trumpet, strings, choir) are looped FLACs made by scripts/sample-prep/.
"""
import json, struct, subprocess, sys, tempfile
from pathlib import Path

SF2 = sys.argv[1]
OUT = Path(__file__).resolve().parent.parent / "public" / "samples"
INSTRUMENTS = {  # id: (GM program, lowest, highest)
    "piano": (0, 24, 104),
    "nylon": (24, 40, 88),
    "clean": (27, 40, 88),
    "drive": (29, 40, 88),
    "bass": (33, 28, 67),
}
ONLY = set(sys.argv[2:])  # optional subset to render
STEP = 4
HOLD = 3.0  # seconds the key is held


def vlq(n):
    out = [n & 0x7F]
    n >>= 7
    while n:
        out.insert(0, (n & 0x7F) | 0x80)
        n >>= 7
    return bytes(out)


def midi_file(program, pitch):
    tpq = 480  # 120 bpm default: 960 ticks per second
    hold = int(HOLD * 960)
    ev = vlq(0) + bytes([0xC0, program]) + vlq(0) + bytes([0x90, pitch, 96])
    ev += vlq(hold) + bytes([0x80, pitch, 0]) + vlq(960) + b"\xff\x2f\x00"
    return b"MThd" + struct.pack(">IHHH", 6, 0, 1, tpq) + b"MTrk" + struct.pack(">I", len(ev)) + ev


manifest_path = OUT / "manifest.json"
manifest = json.loads(manifest_path.read_text()) if manifest_path.exists() else {}
with tempfile.TemporaryDirectory() as tmp:
    for name, (program, lo, hi) in INSTRUMENTS.items():
        if ONLY and name not in ONLY:
            continue
        (OUT / name).mkdir(parents=True, exist_ok=True)
        roots = list(range(lo, hi + 1, STEP))
        manifest[name] = roots
        for pitch in roots:
            mid = Path(tmp) / f"{name}-{pitch}.mid"
            wav = Path(tmp) / f"{name}-{pitch}.wav"
            mid.write_bytes(midi_file(program, pitch))
            subprocess.run(["fluidsynth", "-ni", "-g", "0.8", "-r", "44100", "-F", str(wav), SF2, str(mid)], check=True, capture_output=True)
            subprocess.run([
                "ffmpeg", "-y", "-loglevel", "error", "-i", str(wav), "-ac", "1", "-ar", "44100",
                "-af", "silenceremove=start_periods=1:start_threshold=-60dB,atrim=0:3.8,afade=t=out:st=3.5:d=0.3",
                "-b:a", "128k", str(OUT / name / f"{pitch}.mp3"),
            ], check=True)
manifest_path.write_text(json.dumps(manifest, indent=1) + "\n")
print({k: len(v) for k, v in manifest.items()})
