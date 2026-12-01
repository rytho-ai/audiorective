# Audiorective Studio

The reference browser DAW built on the `@audiorective/*` packages. It is the showcase for the toolkit and the app the packages are dogfooded against: a gap found while building it becomes a package change, not an app workaround. It is private and not published.

## Run

From the repository root:

```sh
pnpm -r build
pnpm --filter @audiorective/studio dev
```

The dev server listens on `127.0.0.1:5380` (`--strictPort`). To use another port, pass it through: `pnpm --filter @audiorective/studio exec vite --host 127.0.0.1 --port 5390`.

## Smoke checks

```sh
pnpm --filter @audiorective/studio smoke
```

Each smoke starts its own Vite server on a free port and drives the real UI in Chromium (Playwright). Together they cover:

- `boot`: the demo song loads, plays and the master level rises above silence.
- `projects`: the start screen, several stored projects, rename/duplicate/delete, `.dawproject` import, autosave migration.
- `start`: the start grid, filter chips, recipes, covers, previews and the phone layout.
- `reference`: a song built from an empty project with a virtual MIDI input and fake microphone, the bundled Oxo Synth2, edits, undo/redo, save/reopen in a fresh context, mix and stem export with audible output.
- `recovery`: a recording checkpoint reopened after a renderer crash.
- `session`: quantized scene launch, one-shot clips, return to the arrangement, capture to the arrangement.
- `mixer`: sends and bus routing changed with the mouse, checked with offline renders and Undo.
- `settings`: the settings panel, MIDI hot-plug, channel filter, routing and MIDI Learn, export defaults, autosave.
- `themes`, `i18n`: theme and language switching, label overflow and clipping in both languages.
- `listen`, `pitch` (each also in English): range audition and looping, per-pitch mute and solo.

A single check runs with `pnpm --filter @audiorective/studio smoke:<name>`.

## Features

- Arrangement with MIDI and audio tracks, clip split/trim/move, loop region, overview mini-map, sections, undo and redo.
- Piano roll and step grid, MIDI input and microphone recording, recording recovery checkpoints.
- Session view (clip launcher) with scene capture into the arrangement.
- Mixer with groups, effect returns, sends and an effect rack; WebCLAP devices.
- Audio clip editor: gain, fades, automation, time stretch and warp.
- Sample library, project storage in IndexedDB, `.dawproject` save/open, mix and stem export.
- MIDI device settings with MIDI Learn, themes, Traditional Chinese and English UI.

## Bundled WebCLAP plug-in

The studio ships a locally bundled MIT-licensed Oxo Synth2 WebCLAP instrument based on [open-webclap](https://github.com/andremichelle/open-webclap). The trial binary came from a fork build with uncommitted changes, documented in `public/plugin/oxo-synth2.wclap/NOTICES.md`; it is not an upstream release artifact. The bundle includes its `LICENSE` and `NOTICES.md`. The host worklet in `packages/host/` is an adapted copy of the open-webclap MIT test host.

The `.dawproject` file stores CLAP identity, device state and a bundle URL; it does not embed the WebCLAP bundle. A project that names another bundle loads it only after the person approves that URL in the settings.
