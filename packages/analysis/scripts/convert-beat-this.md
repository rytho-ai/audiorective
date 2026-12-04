# Converting Beat This! to ONNX

> **Published models.** OpenMIRLab exports, verifies and publishes the ONNX files on Hugging Face: [`openmirlab/beat-this-onnx`](https://huggingface.co/openmirlab/beat-this-onnx), pinned revision `1677583e5382330c61ea206c5b84a1460f5cbe0a` (`beat_this_small0.onnx` sha256 `74b5d843cf6ace5fd67045b3fa3825a1ed1d4c04ccc6063631484efa2455846d`, `beat_this_final0.onnx` sha256 `44405c59fe2448e89bada9b2aba865268f510a4e7643cec91023fdf92497981d`). Use those. They differ in bytes from the files recorded below (a dynamic-batch repair and newer tools) and give the same beat and downbeat times. This page stays as the record of the first conversion and of the test fixtures.

`@audiorective/analysis/beat-this` runs the official Beat This! networks (CPJKU/beat_this, MIT) in `onnxruntime-web`. No model ships in the npm package; this page is the recipe that turns the official PyTorch checkpoints into the ONNX files the analyzer loads, and the record of what was produced. The repository has no Python tooling, so the scripts live here instead of under `scripts/`; copy a script into a file and run it with [uv](https://docs.astral.sh/uv/) (the `# /// script` header pins every dependency, uv creates the environment).

## Source

|                          |                                                                                                                                                                                                                                                                                                                                                                                         |
| ------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Upstream                 | https://github.com/CPJKU/beat_this, commit `b95c8ab0c58c2d9fcfd40508ae8dffbc05ac4f5c` (the head of `main` on 2026-12-01)                                                                                                                                                                                                                                                                |
| Code and weights licence | MIT, Copyright (c) 2024 Institute of Computational Perception, JKU Linz, Austria. README, section "License": "The code and the published model weights are released under the MIT license (LICENSE). Note that some of the training files are fully copyrighted or under limited Creative Commons licenses, and it is up to the user to assess whether this may impact their use case." |
| Checkpoint `small0`      | `https://cloud.cp.jku.at/public.php/dav/files/7ik4RrBKTS273gp/small0.ckpt`, 8,451,101 bytes, sha256 `6074be2c4d490c5f6101fcc374a1ec72ae93456e23bb6019783b849f5dc7d47b`                                                                                                                                                                                                                  |
| Checkpoint `final0`      | `https://cloud.cp.jku.at/public.php/dav/files/7ik4RrBKTS273gp/final0.ckpt`, 81,058,141 bytes, sha256 `8c328b45f59d8dd3dff219253ff6a8d6482be57d0133a29140e2febbf8eb8331`                                                                                                                                                                                                                 |

## Conversion

`beat_this.inference.load_model` builds the network from the checkpoint's hyper-parameters. The script wraps it so the graph has the input `spect` (`[batch, frames, 128]`, frames free) and the outputs `beat` and `downbeat` (`[batch, frames]` logits), exports with the legacy TorchScript exporter at opset 17, runs ONNX Runtime on a 1500-frame and a 700-frame random input and prints the largest difference to PyTorch. The analyzer reads the first input and the first two outputs by position, so the names are only documentation.

Run (about six minutes the first time, mostly downloading PyTorch):

```bash
uv run convert_beat_this.py OUT_DIR small0 final0
```

```python
# /// script
# requires-python = ">=3.12,<3.13"
# dependencies = [
#   "torch==2.9.1",
#   "onnx==1.19.1",
#   "onnxscript==0.5.7",
#   "onnxruntime==1.23.2",
#   "numpy",
#   "soxr",
#   "torchaudio==2.9.1",
#   "einops",
#   "rotary-embedding-torch",
#   "beat_this @ git+https://github.com/CPJKU/beat_this@b95c8ab0c58c2d9fcfd40508ae8dffbc05ac4f5c",
# ]
# ///
"""Convert the official Beat This! checkpoints to ONNX and check them against PyTorch.

usage: uv run convert_beat_this.py OUT_DIR [checkpoint ...]      (default: small0 final0)
Writes OUT_DIR/beat_this_<name>.onnx and prints name, bytes, sha256 and the largest logit difference to PyTorch.
"""
import hashlib, sys
from pathlib import Path

import numpy as np
import onnx, onnxruntime as ort, torch
from beat_this.inference import load_model


class Logits(torch.nn.Module):
    """Wraps BeatThis so the graph has two plain outputs: (batch, time) beat and downbeat logits."""

    def __init__(self, model):
        super().__init__()
        self.model = model

    def forward(self, spect):
        out = self.model(spect)
        return out["beat"], out["downbeat"]


def convert(name: str, out_dir: Path) -> None:
    model = Logits(load_model(name, "cpu")).eval()
    path = out_dir / f"beat_this_{name}.onnx"
    example = torch.randn(1, 1500, 128)
    torch.onnx.export(
        model, (example,), str(path), input_names=["spect"], output_names=["beat", "downbeat"],
        dynamic_axes={"spect": {0: "batch", 1: "time"}, "beat": {0: "batch", 1: "time"}, "downbeat": {0: "batch", 1: "time"}},
        opset_version=17, dynamo=False,
    )
    onnx.checker.check_model(str(path))
    session = ort.InferenceSession(str(path), providers=["CPUExecutionProvider"])
    worst = 0.0
    for frames in (1500, 700):  # a full chunk and a shorter piece
        x = torch.randn(1, frames, 128)
        with torch.inference_mode():
            ref = model(x)
        got = session.run(None, {"spect": x.numpy()})
        for r, g in zip(ref, got):
            worst = max(worst, float(np.abs(r.numpy() - g).max()))
    sha = hashlib.sha256(path.read_bytes()).hexdigest()
    print(f"{name}\t{path.stat().st_size}\t{sha}\tmax|torch-onnx|={worst:.2e}")


if __name__ == "__main__":
    out = Path(sys.argv[1]); out.mkdir(parents=True, exist_ok=True)
    for n in sys.argv[2:] or ["small0", "final0"]:
        convert(n, out)
    print("torch", torch.__version__, "onnx", onnx.__version__, "onnxruntime", ort.__version__)
```

## What was produced

Run on 2026-12-01 on Linux x86-64: Python 3.12, torch 2.9.1+cu128, onnx 1.19.1, onnxscript 0.5.7, onnxruntime 1.23.2, opset 17, fp32. The export is deterministic: a second run produced byte-identical files.

| File                    | Bytes      | sha256                                                             | max \|PyTorch - ONNX\| (logits) |
| ----------------------- | ---------- | ------------------------------------------------------------------ | ------------------------------- |
| `beat_this_small0.onnx` | 10,555,579 | `1ab6bd35339d0bececb6f9acd71c49fe695aa29600b98e2e590e561140d8e912` | 3.3e-6                          |
| `beat_this_final0.onnx` | 83,162,637 | `7fede05a33fd1458934f5ba9544e6799ab3156df22e0301f4091f2a5976d213f` | 1.1e-5                          |

A different torch or onnx version can produce different bytes with the same behaviour; compare the printed difference, not the hash, when you convert with other versions. Hosting a model is a separate step: the files go to a place you control (a release asset, a bucket) and `modelUrl` points at it.

## Reference fixture of the tests

`packages/analysis/tests/fixtures/beat-this-reference.json` holds the log-mel rows and the `small0` logits that PyTorch produces for a deterministic 1.5 s signal, so the front-end tests need neither Python nor a model. It is generated by:

```bash
uv run make_fixture.py > packages/analysis/tests/fixtures/beat-this-reference.json
```

```python
# /// script
# requires-python = ">=3.12,<3.13"
# dependencies = [
#   "torch==2.9.1",
#   "torchaudio==2.9.1",
#   "numpy",
#   "soxr",
#   "einops",
#   "rotary-embedding-torch",
#   "beat_this @ git+https://github.com/CPJKU/beat_this@b95c8ab0c58c2d9fcfd40508ae8dffbc05ac4f5c",
# ]
# ///
"""Reference numbers for the front-end parity test of @audiorective/analysis/beat-this.

usage: uv run make_fixture.py > packages/analysis/tests/fixtures/beat-this-reference.json
The test signal is deterministic (sines, a click every 0.5 s and noise from an integer generator), so the test rebuilds the same samples.
"""
import base64, json, math
import numpy as np, soxr, torch
from beat_this.inference import Audio2Frames
from beat_this.preprocessing import LogMelSpect

SECONDS = 1.5
INDICES = [0, 1, 2, 37, 73, 74, 75]


def signal(rate: int) -> np.ndarray:
    n = int(rate * SECONDS)
    out = np.zeros(n, dtype=np.float64)
    state = 12345
    for i in range(n):
        t = i / rate
        state = (1664525 * state + 1013904223) % 4294967296
        noise = state / 4294967296 - 0.5
        out[i] = (0.3 * math.sin(2 * math.pi * 220 * t) + 0.2 * math.sin(2 * math.pi * 3150 * t + 0.5)
                  + 0.5 * math.exp(-60 * (t % 0.5)) * math.sin(2 * math.pi * 1800 * t) + 0.1 * noise)
    return out.astype(np.float32)


def b64(a: np.ndarray) -> str:
    return base64.b64encode(np.ascontiguousarray(a, dtype="<f4").tobytes()).decode()


spect = LogMelSpect(device="cpu")
x22 = signal(22050)
ref22 = spect(torch.tensor(x22)).numpy()
x44 = signal(44100)
ref44 = spect(torch.tensor(soxr.resample(x44.astype(np.float64), 44100, 22050).astype(np.float32))).numpy()
frames = Audio2Frames("small0", device="cpu")
beat, down = frames.spect2frames(torch.tensor(ref22))
print(json.dumps({
    "signal": "x[i] = 0.3 sin(2 pi 220 t) + 0.2 sin(2 pi 3150 t + 0.5) + 0.5 exp(-60 (t mod 0.5)) sin(2 pi 1800 t) + 0.1 noise, t = i / rate, 1.5 s, float32; noise = state / 2^32 - 0.5 with state = (1664525 state + 1013904223) mod 2^32 from 12345",
    "frames": int(ref22.shape[0]),
    "frameIndices": INDICES,
    "melAt22050": b64(ref22[INDICES]),
    "melAt44100": b64(ref44[INDICES]),
    "frameMeans22050": [round(float(v), 5) for v in ref22.mean(axis=1)],
    "small0Logits": {"beat": [round(float(v), 4) for v in beat], "downbeat": [round(float(v), 4) for v in down]},
}, separators=(",", ":")))
```

The end-to-end test uses a converted `small0` file: `BEAT_THIS_MODEL=/abs/path/beat_this_small0.onnx pnpm --filter @audiorective/analysis test`. Without the variable it skips with a message.
