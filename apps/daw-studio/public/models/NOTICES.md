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

# Chord model

The Waveform tab's "Find chords" runs LV-Chordia (Jiang, Chen, Li and Xia, "Large-Vocabulary Chord Transcription via Chord Structure Decomposition", ISMIR 2019). Nothing is committed: the first analysis downloads the files below from the pinned Hugging Face revision and checks each against its SHA-256 before a session is created.

|                         |                                                                                                                                                                                       |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Upstream                | https://github.com/music-x-lab/ISMIR2019-Large-Vocabulary-Chord-Recognition (MIT, Music X Lab), through OpenMIRLab's `lv-chordia` (commit `1401ae53795ec7e2d9b9a2cc8ac0776a0c2a7f80`) |
| Licence                 | MIT (code and published weights); the vendored code and its notices are in `packages/analysis/src/vendor/openmirlab/lv-chordia`                                                       |
| Published               | [`openmirlab/lv-chordia-onnx`](https://huggingface.co/openmirlab/lv-chordia-onnx), revision `30ca3b290eeed981539a6c8a757da18613972b21`                                                |
| `lv_chordia.onnx`       | 9,595,856 bytes, sha256 `3ab5f4ca5c2a9434e7acba195ba268b9d6e3c6bd6fe801f3fb5351b42358bfc0`                                                                                            |
| `dsp/manifest.json`     | 38,851 bytes, sha256 `a3b8a5b7043c757e8718192ee974d63dd3c458b36b1b7263dbf9f416bb8cad9c`                                                                                               |
| `chords.json`           | 12,441 bytes, sha256 `8f5d25b694fc4e581e6a0d6cd9f07648dae2a2e1926a9d3287baaa4a76b62b0b`                                                                                               |
| `dsp/plan-NN.json/.bin` | one pair of at most 40,110 bytes for the tuning the audio selects (100 pairs exist, each listed with its sha256 in `dsp/manifest.json`)                                               |

## The Soxr resampler (LGPL-2.1-or-later)

LV-Chordia resamples inside its constant-Q front end with Soxr compiled to WebAssembly: `wasm-audio-resampler` 2.0.0 (wrapper MIT, Guillaume Besson; libsoxr **LGPL-2.1-or-later**, not relicensed). `@audiorective/analysis` ships that binary (`soxr.wasm`, 99,386 bytes, sha256 `8ba2dbc5fcb132feb603ef0393b9bee4dba8bf7d5ce45ed6da21ec119586b207`, checked before it runs) with its notices; the build of this app emits it as a hashed asset (`dist/assets/soxr-*.wasm`) that the chord worker loads. Corresponding source and the way to rebuild or replace it: https://github.com/geekuillaume/wasm-audio-resampler/tree/93a19febc96d03ef98bede78434d3c0989373477 (records the Soxr submodule `59f66fdcc7e4761f837dda8819a6f3793086544a`); the licence texts are in `packages/analysis/src/vendor/openmirlab/lv-chordia/COPYING.LESSER` and `LICENSE.soxr`, and `assets/DEPENDENCY.txt` there has the route. To use your own build, pass `soxr: { wasmUrl, wasmSha256 }` to `createAnalyzer("chords/lv-chordia", ...)` in `src/views/wave/chord-worker.ts`.
