# Beat analysis model

The studio's "Analyze beats" (Waveform tab) runs the Beat This! beat and downbeat tracker. The model file is **not committed**: put it here as
`beat_this_small0.onnx` (ignored by git), or point Settings > Beat analysis at `small0` / `final0` (the pinned Hugging Face downloads) or at your own URL
written as `https://host/model.onnx#sha256=<64 hex digits>`. The analysis checks every model against its SHA-256 before it creates a session; the default file must be
the pinned small0 below.

|            |                                                                                                                                                              |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Upstream   | https://github.com/CPJKU/beat_this, commit `b95c8ab0c58c2d9fcfd40508ae8dffbc05ac4f5c`                                                                        |
| Licence    | MIT (code and published weights), see `LICENSE` in this folder. Read the upstream README note on the training data before shipping a product with the model. |
| Checkpoint | `small0.ckpt`, exported by OpenMIRLab (fp32, opset 17, free frame count)                                                                                     |
| File       | `beat_this_small0.onnx`, 10,557,237 bytes                                                                                                                    |
| sha256     | `74b5d843cf6ace5fd67045b3fa3825a1ed1d4c04ccc6063631484efa2455846d`                                                                                           |
| Download   | https://huggingface.co/openmirlab/beat-this-onnx (revision `1677583e5382330c61ea206c5b84a1460f5cbe0a`)                                                       |

The larger `final0` model (about 83 MB) is chosen by entering `final0` in Settings; it is downloaded from Hugging Face only after the person confirms.

# Transient (onset) model

The Waveform tab's "Find transients" runs the Dance Dance Convolution onset detector (Donahue, Lipton and McAuley, ICML 2017). Nothing is committed: the first analysis downloads the two files below from the pinned Hugging Face revision and checks each against its SHA-256 before a session is created.

|                 |                                                                                                                                             |
| --------------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| Upstream        | https://github.com/chrisdonahue/ddc_onset (MIT), through OpenMIRLab's `ddc-onset-infer` (commit `243fc81f3b99d6cd99b3243bdb03c87b2a06c1c1`) |
| Licence         | MIT (code and published weights); the vendored code and its notices are in `packages/analysis/src/vendor/openmirlab/ddc-onset`              |
| Published       | [`openmirlab/ddc-onset-onnx`](https://huggingface.co/openmirlab/ddc-onset-onnx), revision `f30b26179313a7507fced84afd1767c138993314`        |
| `ddc.onnx`      | 1,296,035 bytes, sha256 `083c62ab98d0baded129c26da13fbee21574190e17e53ebcb69c33ff2c7d6d2e`                                                  |
| `frontend.json` | 290,398 bytes, sha256 `1d70a8e97c9528703aeb536aa280277243bd4f7a21f918ab503a07446d204717`                                                    |
