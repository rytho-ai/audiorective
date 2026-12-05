# Provenance: lv-chordia

Unmodified copy of OpenMIRLab's JavaScript inference entry for LV-Chordia (Music X Lab's chord recognition ensemble, default `submission` dictionary of 301 chords). Do not edit these files; update by re-copying.

- Repository: https://github.com/openmirlab/lv-chordia
- Commit: `1401ae53795ec7e2d9b9a2cc8ac0776a0c2a7f80`
- Source folder: `js/` (plus the repository `LICENSE`)
- Entry: `index.js` (`createLVChordia`); the other files are its internal modules.
- Runtime assets it downloads (pinned by `artifacts.js`, checked by SHA-256 before use) from `openmirlab/lv-chordia-onnx` at revision `30ca3b290eeed981539a6c8a757da18613972b21`: `lv_chordia.onnx` (9 595 856 bytes), `dsp/manifest.json` (38 851 bytes), `chords.json` (12 441 bytes), and one `dsp/plan-NN.json` plus its kernel file for the tuning bin the audio selects (at most 40 110 bytes in all, 100 plans).
- Not copied: `js/tests`, `js/README.md`, the Python package, weights, fixtures, node_modules.
- Also copied, as upstream's own preparation helper for the Soxr dependency: `tools/prepare-assets.mjs` (unmodified; see "Soxr resampler" below).
- Model rights: MIT (Music X Lab). Compiled Soxr is separate and LGPL-2.1-or-later; see below.

## Files (sha256 of each copied file)

| File | sha256 |
| --- | --- |
| `artifacts.js` | `24aac5cf868a4555eaaa01e2dc6584beec41f0a56bb23872e1b5ffd43f4bc164` |
| `assets.js` | `02de462470ef7c84875b0b5589a7b449f4ae541753608f74dc611aecfce4799d` |
| `COPYING.LESSER` | `20e50fe7aae3e56378ebf0417d9de904f55a0e61e4df315333e632a4d3555d95` |
| `cqt.js` | `8631b226f9fadb4ad7352e728e1c88a1be5d7e1ca7aae8f5644bf238d5d3996c` |
| `decoder.js` | `167c7a13c18155b1bdb9487f4f8f313ef192aa04cca60cf715920836674fb700` |
| `index.d.ts` | `18568fff1577e01c27edfeda2ac91537beed859718b37ba022ffcae556b18cfa` |
| `index.js` | `b49bdf09b7c11ecf88f997e121351d408a0ed9dcf84202595867e6323df3e888` |
| `LICENSE` | `24fe07e4202d179f2235a1192db8e027dc3e1cd6c321ac59085a78eb2e8e0512` |
| `LICENSE.soxr` | `dc98676341fdcd29d9f279c9679d6a75288785b174ded8d1b2e316c366166135` |
| `package.json` | `f2d4438cd36850ef73da8d81c7e1f4a08c013a37a82980dc5b4b856bbe707202` |
| `soxr.js` | `40500fe00e67f2125603e14a75d0b539cc6a59e7a6568b7c0505de127208b313` |
| `spectral.js` | `032eb2666914d0135abc04151bba10e0a0e365e9dceb0a3b128575b152cd3727` |
| `THIRD_PARTY_NOTICES.md` | `d6403a7491e57687cc2ac8184af5e5d6814bbe2381ac6b1d26107d0845b92dfc` |
| `tuning.js` | `7717776a5e711e0e796ea0fc9528f326165af198090d953b918a4523bb98ade2` |
| `tools/prepare-assets.mjs` | `5c3b3d672763cfa84d0a0102e953ef439515c01f9b74270bffc13ff65eeb9e03` |

## Soxr resampler (LGPL-2.1-or-later), not part of the MIT grant

`soxr.js` calls the C API of `wasm-audio-resampler@2.0.0` (wrapper MIT, Guillaume Besson; compiled libsoxr LGPL-2.1-or-later). LV needs it for its hybrid CQT. The dependency is pinned exactly (`wasm-audio-resampler` `2.0.0` in this package's `devDependencies` and the lockfile), and `index.js` expects two generated files beside it, `assets/soxr.wasm` and `assets/soxr-factory.mjs`, which upstream's `tools/prepare-assets.mjs` produces:

```sh
# from packages/analysis (the helper checks the package name, version 2.0.0 and the sha256 of the binary)
node src/vendor/openmirlab/lv-chordia/tools/prepare-assets.mjs \
  --package node_modules/wasm-audio-resampler \
  --output src/vendor/openmirlab/lv-chordia/assets
```

or `pnpm --filter @audiorective/analysis run vendor:lv-assets`. See `assets/DEPENDENCY.txt` for the corresponding source, the rebuild route and the notices that must travel with the binary.

### Generated assets (`assets/`, committed)

Produced by the command above from the pinned dependency; the helper checked the sha256 of the binary. They are not part of the upstream source and not under the MIT grant of the model:

| File | sha256 | bytes |
| --- | --- | --- |
| `assets/COPYING.LESSER` | `20e50fe7aae3e56378ebf0417d9de904f55a0e61e4df315333e632a4d3555d95` | 26419 |
| `assets/DEPENDENCY.txt` | `71b4084ea9b5e81388571a82a53ffdad6c66c36b864aae1623f6252411830cbf` | 559 |
| `assets/LICENSE.soxr` | `dc98676341fdcd29d9f279c9679d6a75288785b174ded8d1b2e316c366166135` | 1024 |
| `assets/LICENSE.wrapper` | `925de27a33f4acf1150023d87c58decbba3c04eac9924497f99cf7ef1b02d478` | 1073 |
| `assets/soxr-factory.mjs` | `e4cd7b37a63dc6432b6738b6f8a71b61d3dee1c718e1df58a614791d31a82427` | 87946 |
| `assets/soxr.wasm` | `8ba2dbc5fcb132feb603ef0393b9bee4dba8bf7d5ce45ed6da21ec119586b207` | 99386 |

- `soxr.wasm`: the `wasm-audio-resampler@2.0.0` binary (libsoxr, LGPL-2.1-or-later). Replace it by rebuilding from the source in `assets/DEPENDENCY.txt` and passing `soxr: { wasmUrl, wasmSha256 }` to `lvChordiaAnalyzer`, or serve any binary with the pinned hash from another URL.
- `soxr-factory.mjs`: the wrapper's Emscripten loader adapted to an ES module (MIT, `LICENSE.wrapper`); pass your own through `soxr: { factory }` to replace it.
- `LICENSE.soxr`, `COPYING.LESSER`, `LICENSE.wrapper`, `DEPENDENCY.txt`: the notices and the corresponding-source route. The package build copies them with `soxr.wasm` into `dist/vendor/openmirlab/lv-chordia/assets/`.
