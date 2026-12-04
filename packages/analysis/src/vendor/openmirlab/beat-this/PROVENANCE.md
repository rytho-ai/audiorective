# Provenance: beat-this-infer

Unmodified copy of OpenMIRLab's JavaScript inference entry. Do not edit these files; update by re-copying.

- Repository: https://github.com/openmirlab/beat-this-infer
- Commit: `dac486b75173538e9eca0f91f85e28abfeddf8ad`
- Source folder: `js/` (plus the repository `LICENSE`)
- Entry: `index.js` (`createBeatThis`); the other files are its internal modules.
- Not copied: tests, fixtures, models, `package.json`, `README.md`, node_modules.

## Files (sha256 of each copied file)

| File | sha256 |
| --- | --- |
| `dbn.d.ts` | `491d291baa0eb16556c6b75d1e9fafbb672ae8b8ab186b8e13761b824108f2c1` |
| `dbn.js` | `43ddcbc34d9a1058071eb1112dcca8ba6059e8708fd10e80ef5a4ddfbb6adf79` |
| `frames.js` | `2a2ce10e5c3087c8b1615b09dcc1a01c0c381dd352bf23e8ba0fae13a4cbf561` |
| `index.d.ts` | `c4d655277a72b26823403bd3793a5fc7acd3052d76165df7a0e41a2d9760643d` |
| `index.js` | `08c6cf88701ab74895ba39b3a748c116c5777d0f0257b75559df92183dba26bb` |
| `LICENSE` | `176ca231b07c5c9dae87164ddd5fa185c9cc8b66ac320c44f4ecaf57dda8ad09` |
| `mel.js` | `659ab69ceba43dc7c4dfe1f85375c89930c7064a1a71952ce1a6c1912d6a8e69` |
| `models.js` | `8a8f842d500e2b0342eae56ab516cb2ac2163adc5db65188cda81a5a51dcc1ea` |
| `peaks.js` | `fb715a47329c1780c408523d78cfad683d7531a2fedb1f555f1fe3c4d0eb12db` |
| `spectral.js` | `032eb2666914d0135abc04151bba10e0a0e365e9dceb0a3b128575b152cd3727` |
| `THIRD_PARTY_NOTICES.md` | `dadfbb043c0b03d1a1a7655cdd99faa9a89cc0386456ce2ea2bd52bb374e7434` |

## How to update

1. Check out the new commit of the repository and review its `js/README.md` and changes.
2. Copy the same files (`js/*.js`, `js/*.d.ts`, `js/THIRD_PARTY_NOTICES.md`, `LICENSE` for beat-this; `js/index.js`, `js/index.d.ts`, `LICENSE` for skey) over this folder.
3. Update the commit and the hashes above (`sha256sum` each file), then run the package's tests and `pnpm check:*`.
