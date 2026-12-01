# Beat analysis model

The studio's "Analyze beats" (Waveform tab) runs the Beat This! beat and downbeat tracker. The model file is **not committed**: put it here as
`beat_this_small0.onnx` (ignored by git), or point Settings > Beat analysis at another URL.

|                   |                                                                                                                                                              |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Upstream          | https://github.com/CPJKU/beat_this, commit `b95c8ab0c58c2d9fcfd40508ae8dffbc05ac4f5c`                                                                        |
| Licence           | MIT (code and published weights), see `LICENSE` in this folder. Read the upstream README note on the training data before shipping a product with the model. |
| Checkpoint        | `small0.ckpt`, converted to ONNX (fp32, opset 17, free frame count)                                                                                          |
| File              | `beat_this_small0.onnx`, 10,555,579 bytes                                                                                                                    |
| sha256            | `1ab6bd35339d0bececb6f9acd71c49fe695aa29600b98e2e590e561140d8e912`                                                                                           |
| Conversion recipe | `packages/analysis/scripts/convert-beat-this.md`                                                                                                             |

The larger `final0` model (about 83 MB) can be used by giving its URL in Settings; it is downloaded only after the person confirms.
