# Converting S-KEY to ONNX

> **Published model.** OpenMIRLab exports, verifies and publishes this file on Hugging Face: [`openmirlab/skey-onnx`](https://huggingface.co/openmirlab/skey-onnx), pinned revision `399b821bea196e8ec7b67e66604845a02cd209df`, `skey.onnx` sha256 `3255ada85908d37cc7ba2820e03637cab66558e5748f17542cefb7c9074fea88` (byte-identical to the file recorded below). Use that. This page stays as the record of the conversion.

`@audiorective/analysis/skey` runs S-KEY (Deezer, "S-KEY: Self-supervised Learning of Major and Minor Keys from Audio", ICASSP 2025) in `onnxruntime-web`. The model is small enough to be committed: `packages/analysis/tests/fixtures/skey.onnx` (the test fixture, 328,055 bytes) is the file this recipe produces, with its licence next to it in `skey.LICENSE`. The npm package ships no model; host the file where your app can fetch it. This page is the recipe, so a different checkpoint or version can be converted the same way.

## Source

|                          |                                                                                                                                              |
| ------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------- |
| Upstream                 | https://github.com/deezer/skey (MIT, Copyright (c) 2019-present, Deezer SA)                                                                  |
| Repackaging used         | https://github.com/openmirlab/skey-infer, commit `e04e45e66a9b8508444b72e21068720bb7d9ddab` (its `LICENSE` is the same MIT text)             |
| Checkpoint               | `skey_infer/models/skey.pt`, 765,465 bytes, sha256 `78dfd0ad4fa9434bf7cec70a25934b7c575bda9c80e994700140770ad3a5ead4`                        |
| Code and weights licence | MIT; the repackaging states that code and bundled checkpoint ship under the one MIT licence, with no separate weights licence                |
| Reported accuracy        | MIREX weighted score 72.1 % on FMAKv2 (the paper); measured on GiantSteps Key with this conversion: see [Key](../../../docs/analysis.md#key) |

## What the network is

The graph takes mono audio at 22 050 Hz of any length, `audio` of shape `[1, samples]`, and returns `probs`, `[1, 24]`, a softmax over 24 keys. The harmonic variable-Q transform is inside the graph, so the JavaScript side only mixes down and resamples. Output index to key (the checkpoint's `key_map`; flats are written here with sharps, as the analyzer does):

| Index | Key                                             |
| ----- | ----------------------------------------------- |
| 0-11  | A, A#, B, C, C#, D, D#, E, F, F#, G, G# (major) |
| 12-23 | B, C, C#, D, D#, E, F, F#, G, G#, A, A# (minor) |

## Conversion

`skey-infer` builds the front end (`nnAudio` VQT) and the network (ChromaNet). Two operations do not export with a dynamic length and are replaced by their exact equivalents before tracing: `layer_norm` over all non-batch dimensions (written out with mean and variance, the same `eps`), and the final `AdaptiveAvgPool2d((12, 1))` (which, after the octave pool has already produced 12 pitch classes, is a mean over time). The legacy TorchScript exporter writes opset 17. Given audio files, the script also runs the exported model next to the PyTorch pipeline and prints the largest probability difference.

Run from a checkout of `skey-infer` at the commit above (it brings torch and nnAudio):

```bash
uv run --project /path/to/skey-infer --with onnx --with onnxruntime python export.py skey.onnx track1.mp3 track2.mp3
```

```python
# Export S-KEY (skey-infer) end to end, mono audio at the model rate -> 24 key probabilities, and compare with PyTorch.
import sys, time, numpy as np, torch
from skey_infer.key_detection import load_checkpoint, load_model_components, load_audio, key_map, default_checkpoint_path

out = sys.argv[1]
ckpt = load_checkpoint(default_checkpoint_path())
sr = ckpt["audio"]["sr"]
hcqt, net, crop = load_model_components(ckpt, torch.device("cpu"))

# layer_norm(x, x.shape[1:]) has a time-dependent normalized_shape, which the ONNX exporter cannot keep dynamic. Without an affine it is
# the same as normalising over every non-batch dimension, written out here (same eps as F.layer_norm).
def layer_norm_all(x, _shape, eps=1e-5):
    mean = x.mean(dim=(1, 2, 3), keepdim=True)
    var = ((x - mean) ** 2).mean(dim=(1, 2, 3), keepdim=True)
    return (x - mean) / torch.sqrt(var + eps)
patched = 0
for mod in net.modules():
    if getattr(mod, "norm", None) is torch.nn.functional.layer_norm:
        mod.norm = layer_norm_all; patched += 1
print("patched layer_norm in", patched, "modules")
# AdaptiveAvgPool2d((12, 1)) after the octave pool (which already gives 12 pitch classes) is a mean over time
class TimeMean(torch.nn.Module):
    def forward(self, x): return x.mean(dim=3, keepdim=True)
assert tuple(net.global_average_pool.output_size) == (12, 1), net.global_average_pool
net.global_average_pool = TimeMean()

class Full(torch.nn.Module):
    def __init__(s): super().__init__(); s.hcqt, s.net, s.crop = hcqt, net, crop
    def forward(s, audio):  # audio: [1, samples] mono float32 at sr
        x = s.crop(s.hcqt(audio.unsqueeze(0)), torch.zeros(1))
        return s.net(x)       # [1, 24] softmax

m = Full().eval()
print("sr", sr)
dummy = torch.randn(1, sr * 30) * 0.1
with torch.no_grad():
    torch.onnx.export(m, (dummy,), out, input_names=["audio"], output_names=["probs"],
                      dynamic_axes={"audio": {1: "samples"}}, opset_version=17, dynamo=False)
import onnxruntime as ort
sess = ort.InferenceSession(out, providers=["CPUExecutionProvider"])
for path in sys.argv[2:]:
    a = load_audio(path, sr)            # torch [1, n] (mono) per skey's loader
    a = a.reshape(1, -1).float()
    with torch.no_grad(): ref = m(a).numpy()
    t = time.time(); got = sess.run(None, {"audio": a.numpy()})[0]; dt = time.time() - t
    print(path.split("/")[-1], "torch:", key_map[int(ref.argmax())], "onnx:", key_map[int(got.argmax())],
          "maxdiff %.2e" % np.abs(ref - got).max(), "secs %.0f" % (a.shape[1] / sr), "onnx %.2fs" % dt)
```

## What was produced

Run on 2026-12-03 on Linux x86-64, Python 3.13, torch 2.7.1, opset 17, fp32.

| File        | Bytes   | sha256                                                             | Check                                                                                                                                  |
| ----------- | ------- | ------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------- |
| `skey.onnx` | 328,055 | `3255ada85908d37cc7ba2820e03637cab66558e5748f17542cefb7c9074fea88` | Same key as the unpatched PyTorch pipeline on 15 tracks of 2 to 5 minutes; largest probability difference 5.3e-5 (`check_original.py`) |

A different torch or onnx version can produce different bytes with the same behaviour; compare the printed difference, not the hash.
