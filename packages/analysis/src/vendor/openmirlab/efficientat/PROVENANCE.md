# Provenance: efficientat-infer

Unmodified copy of OpenMIRLab's JavaScript inference entry (the mn04 model). Do not edit these files; update by re-copying.

- Repository: https://github.com/openmirlab/efficientat-infer
- Commit: `b9e9610ea3de47c02788ca69675e58560a7019a0`
- Source folder: `js/` (plus the repository `LICENSE` and `NOTICE`)
- Entry: `index.js` (`createEfficientAT`); the other files are its internal modules.
- Runtime assets it downloads (pinned by `artifacts.js`, checked by SHA-256 before use) from `openmirlab/efficientat-onnx` at revision `d6ba82db26b1edb479db7281f40ff839cf29d877`: `efficientat-mn04.onnx` (3 971 465 bytes), `frontend.json` (39 584 bytes), `labels.json` (8 974 bytes) and `mids.json` (7 900 bytes).
- Not copied: `js/tests`, `js/README.md`, fixtures, models, node_modules.
- Licence basis for the checkpoint: the upstream repository's MIT licence plus the author's written clarification (https://github.com/fschmid56/EfficientAT/issues/44#issuecomment-5576247702); the release carries no separate checkpoint LICENSE. See `NOTICE` and `THIRD_PARTY_NOTICES.md`.

## Files (sha256 of each copied file)

| File | sha256 |
| --- | --- |
| `artifacts.js` | `6d25eeaa7a64c6865edd476847312459cdc610b83aff22686e61efbe908a13f9` |
| `frontend.js` | `86a871f0dd5e97c5a79a8ab6f41089939bbf6e1bb81cde1c2b47341430e40fd2` |
| `index.d.ts` | `349b5ef87ab137d40ccd6beecd08d3269ba8992f8488f686657cafaf29715c99` |
| `index.js` | `9e020f7e1c8ada12f44e0f8520f7b4723c375c3686c100727a7a5b61d66c10a7` |
| `LICENSE` | `776a3ddcab03e15fd95fdd0f0763481bbd8070806a6165bf0b79cae7176f3c12` |
| `NOTICE` | `c144d6c980d021dd15012de7bdedd5bf00032e3eb31b47636ee02d5049b72b00` |
| `package.json` | `8a29db187fe81fa39b7e886ac63dfc349c5b4b5074d7988d1b87a009d876d0eb` |
| `spectral.js` | `2fa39b0d4cf1044e8b9438f8e352465b2056564fc527ed0c6fdc60e4d61efe82` |
| `THIRD_PARTY_NOTICES.md` | `42b8db3b090576d7d68f41819f51ba69d01e6b52079b0fc9f572587b91d365bb` |

## How to update

1. Check out the new commit of the repository and review its `js/README.md` and changes.
2. Copy `js/*.js`, `js/*.d.ts`, `js/package.json`, `js/THIRD_PARTY_NOTICES.md`, the repository `LICENSE` and `NOTICE` over this folder.
3. Update the commit, the asset revision and the hashes above (`sha256sum` each file), refresh `tests/fixtures/efficientat-*.json` from the new revision, then run the package's tests and `pnpm check:*`.
