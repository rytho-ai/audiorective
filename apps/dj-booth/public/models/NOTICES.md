# Beat analysis models

dj-booth finds beats with the Beat This! beat and downbeat tracker. The default model, `beat_this_small0.onnx`, is committed here so a
fresh clone works. The larger `final0` (more accurate on hard material) is not committed: download it from the release below into this
folder, or run `pnpm --filter @audiorective/dj-booth model:final0`, then choose it in Settings → Library.

|          | small0 (committed)                                                 | final0 (release asset)                                                                              |
| -------- | ------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------- |
| File     | `beat_this_small0.onnx`, 10,555,579 bytes                          | `beat_this_final0.onnx`, 83,162,637 bytes                                                           |
| sha256   | `1ab6bd35339d0bececb6f9acd71c49fe695aa29600b98e2e590e561140d8e912` | `7fede05a33fd1458934f5ba9544e6799ab3156df22e0301f4091f2a5976d213f`                                  |
| Download | in this folder                                                     | https://github.com/rytho-ai/audiorective/releases/download/models-beat-this-1/beat_this_final0.onnx |

|            |                                                                                                                                                                                                                                                       |
| ---------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Upstream   | https://github.com/CPJKU/beat_this, commit `b95c8ab0c58c2d9fcfd40508ae8dffbc05ac4f5c`                                                                                                                                                                 |
| Licence    | MIT (code and published weights), see `LICENSE` in this folder. The upstream README notes that some training files are fully copyrighted or under limited Creative Commons licences and leaves it to the user to assess the impact on their use case. |
| Conversion | `small0.ckpt` / `final0.ckpt` to ONNX (fp32, opset 17, free frame count) with `packages/analysis/scripts/convert-beat-this.md`                                                                                                                        |

# Key model

dj-booth finds the musical key with S-KEY (Deezer), a small convolutional network over a variable-Q transform. The model, `skey.onnx`, is
committed here next to its licence (`skey.LICENSE`). The app reads it from one constant, `KEY_MODEL_URL` in `src/engine/key.ts`.

|            |                                                                                                                    |
| ---------- | ------------------------------------------------------------------------------------------------------------------ |
| File       | `skey.onnx`, 328,055 bytes                                                                                         |
| sha256     | `3255ada85908d37cc7ba2820e03637cab66558e5748f17542cefb7c9074fea88`                                                 |
| Upstream   | https://github.com/deezer/skey ("S-KEY: Self-supervised Learning of Major and Minor Keys from Audio", ICASSP 2025) |
| Licence    | MIT (code and weights), Copyright (c) 2019-present, Deezer SA, see `skey.LICENSE` in this folder                   |
| Conversion | with `packages/analysis/scripts/convert-skey.md`                                                                   |
