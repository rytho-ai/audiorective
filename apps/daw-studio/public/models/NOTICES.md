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
