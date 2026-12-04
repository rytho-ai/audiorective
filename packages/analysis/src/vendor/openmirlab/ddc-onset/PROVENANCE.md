# Provenance: ddc-onset-infer

Unmodified copy of OpenMIRLab's JavaScript inference entry. Do not edit these files; update by re-copying.

- Repository: https://github.com/openmirlab/ddc-onset-infer
- Commit: `243fc81f3b99d6cd99b3243bdb03c87b2a06c1c1`
- Source folder: `js/` (plus the repository `LICENSE`)
- Entry: `index.js` (`createDDCOnset`); the other files are its internal modules.
- Runtime assets it downloads (pinned by the entry, checked by SHA-256 before use): `ddc.onnx` (1 296 035 bytes) and `frontend.json` (290 398 bytes) from `openmirlab/ddc-onset-onnx` at revision `f30b26179313a7507fced84afd1767c138993314`.
- Not copied: `js/tests`, `js/README.md`, fixtures, gold arrays, models, node_modules.

## Files (sha256 of each copied file)

| File | sha256 |
| --- | --- |
| `frontend.js` | `42f60a9106d9bf2e4ef01c37c287566eeb9ebcf82d332212f5749b5cc5c0622b` |
| `index.d.ts` | `98047faab8d90f68c3241e313bc06703d6be4343eaab4915767b5149c4f2dee0` |
| `index.js` | `3bc0b57200748006217b8d376467ce4ba0514dcd2f3e3cab1f0370ed9a986947` |
| `LICENSE` | `f29610a0dc4c0952c9b2f32611de331ab24732bd0f009d81da6e8f7116b16ff4` |
| `package.json` | `8a62608323a6c461de521f63c10237aed44ab9d357f0fa912fafa4e36ebf3809` |
| `spectral.js` | `a07030a88da8e9936a975e329968477effb5e39f661eb72878a93eb38f44c386` |
| `THIRD_PARTY_NOTICES.md` | `10958bef06d4ed54e1a600f673a61839ce6242b124d30bd6c0ec94a30e67606e` |

## How to update

1. Check out the new commit of the repository and review its `js/README.md` and changes.
2. Copy `js/*.js`, `js/*.d.ts`, `js/package.json`, `js/THIRD_PARTY_NOTICES.md` and the repository `LICENSE` over this folder.
3. Update the commit and the hashes above (`sha256sum` each file), then run the package's tests and `pnpm check:*`.
