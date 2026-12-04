# Provenance: madmom-infer

Unmodified copy of OpenMIRLab's JavaScript inference entry for the four native madmom tasks (key, onsets, chords, downbeats). Do not edit these files; update by re-copying.

- Repository: https://github.com/openmirlab/madmom-infer
- Commit: `02ead8fb65d71a5f87a1bf534fe431467299d1ff`
- Source folder: `js/` (plus the repository `LICENSE` and `NOTICE`)
- Entry: `index.js` (`createMadmom`, one instance per task); the other files are its internal modules.
- Runtime assets it downloads (pinned by `models.js`, checked by SHA-256 before use) from `openmirlab/madmom-onnx` at revision `2a4fa648509169294a8a024cc1f21a18c4ca62d5`, only the files of the task that runs:
  - key: `key.onnx` (2 731 261 bytes), `cnn-frontend.json` (440 002 bytes)
  - onsets: `onset.onnx` (1 165 499 bytes), `cnn-frontend.json` (440 002 bytes)
  - chords: `deep-chroma.onnx` (2 153 033 bytes), `chords-frontend.json` (174 045 bytes), `crf-layout.json` (225 bytes), `crf-weights.f32` (4 000 bytes)
  - downbeats: `downbeats.onnx` (3 208 503 bytes), `downbeats-frontend.json` (267 906 bytes), `dbn-config.json` (232 bytes)
- Not copied: `js/tests`, `js/README.md`, the Python package, weights, fixtures, node_modules.
- Licences: the source is BSD-2-Clause (`LICENSE`) with MIT parts (`THIRD_PARTY_NOTICES.md`). **The downloaded neural models and the learned CRF are madmom's own weights, CC BY-NC-SA 4.0: non-commercial use only, attribution, ShareAlike.** This repository ships none of those bytes (no test fixture holds them either); they are fetched at runtime, only when an application calls a madmom factory and acknowledges the licence. See `NOTICE` and `THIRD_PARTY_NOTICES.md`.

## Files (sha256 of each copied file)

| File | sha256 |
| --- | --- |
| `chords.js` | `4d3425ad5a4a91cf822e5e58f64c77960ca2d4a85675c2ca2fa15bed6285ad39` |
| `dbn.js` | `28dfc7c94c6e7719d9ca6675243fe5e3ac8b2584cddbe87f1985dad35ec6ce2a` |
| `downbeats.js` | `d9fd7400d72895540486b3f335a093e66db4733b6aa975a910cd2503b248b2b7` |
| `frontend.js` | `cd164a6467ee3f15209aa608e7550ab8653d96b50a0d5a8a8ded14cb9bbc0e0b` |
| `index.d.ts` | `d09f8b42bf2d633b16f68c5e8a37f5120725acb68d5a07fc01f66d9a351c5e24` |
| `index.js` | `f1773f5f45d1ec944498043ef7fabae8065e8a66449969c7b5c6b70b1ec204b9` |
| `LICENSE` | `4eac23726289b6a20602be93e570016dd06e4353bc59a4a00207cf8da4ff2839` |
| `models.js` | `6259b3c08974fcb6194e47ce362f29d912178c98baaf7e04b87de796c85f2555` |
| `NOTICE` | `e9b94db57f0bb2d97c0581e2975c8cfdf7f700d97a2bb8e124c633cbd86ce547` |
| `package.json` | `ed1e758d86f9ade55e7eb30996304fbcda69b798cb2a8e07d869ce6f2c76c145` |
| `spectral.js` | `032eb2666914d0135abc04151bba10e0a0e365e9dceb0a3b128575b152cd3727` |
| `THIRD_PARTY_NOTICES.md` | `cfe8a7ae70e8f9a05a6c7bfc68553d0eaf97d44c4622c2f28e5aa4ed2fe9b41c` |

## How to update

1. Check out the new commit of the repository and review its `js/README.md` and changes.
2. Copy `js/*.js`, `js/*.d.ts`, `js/package.json`, `js/THIRD_PARTY_NOTICES.md`, the repository `LICENSE` and `NOTICE` over this folder.
3. Update the commit, the asset revision, the byte counts and the hashes above, then run the package's tests and `pnpm check:*`.
