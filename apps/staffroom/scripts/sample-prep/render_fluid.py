"""Render long held notes of the sustained FluidR3_GM instruments, the input of `process.py` for them.

Usage: uv run --python 3.12 python render_fluid.py /usr/share/sounds/sf2/FluidR3_GM.sf2 <out_dir> [instrument ...]
Writes <out_dir>/<instrument>/<midi>.wav (44.1 kHz, as fluidsynth makes it) every four semitones, each note held 5.2 s at
velocity 96, the same programs and ranges as scripts/render-samples.py. Needs fluidsynth on PATH.
"""
import struct, subprocess, sys, tempfile
from pathlib import Path

SF2, OUT, *ONLY = sys.argv[1:]
OUT = Path(OUT)
INSTRUMENTS = {  # id: (GM program, lowest, highest) as in render-samples.py
    "flute": (73, 60, 96),
    "violin": (40, 55, 99),
    "viola": (41, 48, 88),
    "cello": (42, 36, 76),
    "choir": (52, 40, 84),
}
STEP, HOLD = 4, 5.2


def vlq(n):
    out = [n & 0x7F]
    n >>= 7
    while n:
        out.insert(0, (n & 0x7F) | 0x80)
        n >>= 7
    return bytes(out)


def midi_file(program, pitch):
    tpq = 480  # 120 bpm default: 960 ticks per second
    ev = vlq(0) + bytes([0xC0, program]) + vlq(0) + bytes([0x90, pitch, 96])
    ev += vlq(int(HOLD * 960)) + bytes([0x80, pitch, 0]) + vlq(960) + b"\xff\x2f\x00"
    return b"MThd" + struct.pack(">IHHH", 6, 0, 1, tpq) + b"MTrk" + struct.pack(">I", len(ev)) + ev


with tempfile.TemporaryDirectory() as tmp:
    for name, (program, lo, hi) in INSTRUMENTS.items():
        if ONLY and name not in ONLY:
            continue
        (OUT / name).mkdir(parents=True, exist_ok=True)
        for pitch in range(lo, hi + 1, STEP):
            mid = Path(tmp) / f"{name}-{pitch}.mid"
            mid.write_bytes(midi_file(program, pitch))
            subprocess.run(["fluidsynth", "-ni", "-g", "0.8", "-r", "44100", "-F", str(OUT / name / f"{pitch}.wav"), SF2, str(mid)], check=True, capture_output=True)
        print(name, "done", flush=True)
