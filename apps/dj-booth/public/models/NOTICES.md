# Analysis models

dj-booth runs three models, all exported, compared with their unpatched PyTorch originals and published on Hugging Face by
OpenMIRLab. The vendored OpenMIRLab analysis entries check every download against the sha256 below before they create a session
(`src/engine/models.ts`).

| Model               | File                    | Bytes      | sha256                                                             | Here              |
| ------------------- | ----------------------- | ---------- | ------------------------------------------------------------------ | ----------------- |
| Beat This! `small0` | `beat_this_small0.onnx` | 10,557,237 | `74b5d843cf6ace5fd67045b3fa3825a1ed1d4c04ccc6063631484efa2455846d` | committed         |
| Beat This! `final0` | `beat_this_final0.onnx` | 83,164,295 | `44405c59fe2448e89bada9b2aba865268f510a4e7643cec91023fdf92497981d` | from Hugging Face |
| S-KEY (musical key) | `skey.onnx`             | 328,055    | `3255ada85908d37cc7ba2820e03637cab66558e5748f17542cefb7c9074fea88` | committed         |
| EfficientAT `mn04`  | `efficientat-mn04.onnx` | 3,971,465  | `9e0ae96a80492e8d0d1d80777cd2899490b5b463d4544f67be589533e8443e04` | from Hugging Face |

## Beat This!

|           |                                                                                                                                                                                                                                        |
| --------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Published | [`openmirlab/beat-this-onnx`](https://huggingface.co/openmirlab/beat-this-onnx), revision `1677583e5382330c61ea206c5b84a1460f5cbe0a`                                                                                                   |
| Upstream  | https://github.com/CPJKU/beat_this, commit `b95c8ab0c58c2d9fcfd40508ae8dffbc05ac4f5c`                                                                                                                                                  |
| Licence   | MIT (code and published weights), see `LICENSE`. The upstream README notes that some training files are fully copyrighted or under limited Creative Commons licences and leaves it to the user to assess the impact on their use case. |

`small0` is committed so the app works offline; `final0` loads from the pinned revision the first time it is chosen in
Settings → Library (the beat model choice lists the `@audiorective/analysis` catalog, `catalog("beats")`).

## S-KEY

|           |                                                                                                                                                                   |
| --------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Published | [`openmirlab/skey-onnx`](https://huggingface.co/openmirlab/skey-onnx), revision `399b821bea196e8ec7b67e66604845a02cd209df` (byte-identical to the committed copy) |
| Upstream  | Deezer S-KEY (Kong et al., "S-KEY: Self-supervised Learning of Major and Minor Keys from Audio", ICASSP 2025)                                                     |
| Licence   | MIT, Copyright (c) 2019-present, Deezer SA, see `skey.LICENSE`.                                                                                                   |

## EfficientAT (sound tags)

|           |                                                                                                                                                                                                                                                                  |
| --------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Published | [`openmirlab/efficientat-onnx`](https://huggingface.co/openmirlab/efficientat-onnx), revision `d6ba82db26b1edb479db7281f40ff839cf29d877`: the model and three small tables (`frontend.json`, `labels.json`, `mids.json`, 56,458 bytes), each checked by sha256   |
| Upstream  | https://github.com/fschmid56/EfficientAT (Schmid, Koutini and Widmer, "Efficient Large-scale Audio Tagging via Transformer-to-CNN Knowledge Distillation", ICASSP 2023)                                                                                          |
| Licence   | Upstream repository MIT plus the author's written clarification for the checkpoint (https://github.com/fschmid56/EfficientAT/issues/44#issuecomment-5576247702); the AudioSet label list is CC BY-SA 4.0. See `@audiorective/analysis` `THIRD_PARTY_NOTICES.md`. |

Not committed: it loads from the pinned revision the first time a track is analysed with Settings → Library → Sound tags on, and the browser keeps
it. Its labels are the 527 AudioSet classes; the library keeps the best few per track.
