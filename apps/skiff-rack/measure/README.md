# Live-edit measurements (P2)

Scripts used to measure that edits made while the rack plays do not break the sound. They run against the dev server
(`http://127.0.0.1:5394/`) through `agent-browser` (session `modrack-p2`) and a small CDP helper for real input.

- `measure2.js`: records the OUT module with `window.rack.capture` (the package `AudioRecorder`), makes edits with store commands, and compares
  the largest sample-to-sample jump and the longest near-silent run around each edit with untouched stretches of the same take.
  Inside-path edits report when the output changed after the dispatch. Run it with `agent-browser eval --stdin`, read `window.__m` after about 75 s.
- `ui-run.sh` (with `ui-start.js`, `ui-stop.js`, `jk.sh`): the same kind of check with real mouse and keyboard input, through `cdp.mjs`.
- `census.js` + `cycles.js`: counts AudioNodes (constructors wrapped, `connect`/`disconnect` mirrored, `FinalizationRegistry`, GC forced with CDP)
  over 20 add/remove cycles. Install `census.js` with `node cdp.mjs '[["init","census.js"],["reload"]]'` before the app starts.
