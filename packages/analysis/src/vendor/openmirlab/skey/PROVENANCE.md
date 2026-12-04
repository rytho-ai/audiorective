# Provenance: skey-infer

Unmodified copy of OpenMIRLab's JavaScript inference entry. Do not edit these files; update by re-copying.

- Repository: https://github.com/openmirlab/skey-infer
- Commit: `06f778ed63d2fa24b972bdd1e1b50d756519dfc8`
- Source folder: `js/` (plus the repository `LICENSE`)
- Entry: `index.js` (`createSKey`); the other files are its internal modules.
- Not copied: tests, fixtures, models, `package.json`, `README.md`, node_modules.

## Files (sha256 of each copied file)

| File | sha256 |
| --- | --- |
| `index.d.ts` | `80ae832c89f6b67f7fb94305cff41cd943511e378140f4b697e553159cdc8460` |
| `index.js` | `1a9b6e4e191a709603747c61abaf0f9fdbb7c111bef0ccd733829cf223bb96c0` |
| `LICENSE` | `2087d50b26616ddb94416f4f18f173ea40bd6614b132316ed515dfe22a4e066d` |

## How to update

1. Check out the new commit of the repository and review its `js/README.md` and changes.
2. Copy the same files (`js/*.js`, `js/*.d.ts`, `js/THIRD_PARTY_NOTICES.md`, `LICENSE` for beat-this; `js/index.js`, `js/index.d.ts`, `LICENSE` for skey) over this folder.
3. Update the commit and the hashes above (`sha256sum` each file), then run the package's tests and `pnpm check:*`.
