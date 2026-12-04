# Beat analysis models

dj-booth finds beats with the Beat This! beat and downbeat tracker. OpenMIRLab exports the ONNX files, compares them with the
unpatched PyTorch model (logits within 1e-3, identical beat times) and publishes them on Hugging Face:
[`openmirlab/beat-this-onnx`](https://huggingface.co/openmirlab/beat-this-onnx), revision `1677583e5382330c61ea206c5b84a1460f5cbe0a`.
The default `small0` is committed here so the app works offline; `final0` loads from that pinned revision the first time it is
chosen in Settings → Library. The analysis entry checks every download against the sha256 below before it creates a session (`src/engine/models.ts`).

| Model    | File                    | Bytes      | sha256                                                             | Here              |
| -------- | ----------------------- | ---------- | ------------------------------------------------------------------ | ----------------- |
| `small0` | `beat_this_small0.onnx` | 10,557,237 | `74b5d843cf6ace5fd67045b3fa3825a1ed1d4c04ccc6063631484efa2455846d` | committed         |
| `final0` | `beat_this_final0.onnx` | 83,164,295 | `44405c59fe2448e89bada9b2aba865268f510a4e7643cec91023fdf92497981d` | from Hugging Face |

|          |                                                                                                                                                                                                                                                       |
| -------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Upstream | https://github.com/CPJKU/beat_this, commit `b95c8ab0c58c2d9fcfd40508ae8dffbc05ac4f5c`                                                                                                                                                                 |
| Licence  | MIT (code and published weights), see `LICENSE` in this folder. The upstream README notes that some training files are fully copyrighted or under limited Creative Commons licences and leaves it to the user to assess the impact on their use case. |
| Export   | Documented on the model card (OpenMIRLab exporter, versions and comparisons in its `verification.json`).                                                                                                                                              |
