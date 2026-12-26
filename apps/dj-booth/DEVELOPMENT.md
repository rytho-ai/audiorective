# DJ Booth development

[Back to DJ Booth](./README.md) · [Source map](./src/README.md)

## Controller and playback

A browser DJ console: two decks, a mixer with a crossfader, a library of analysed tracks, beat FX and a headphone cue. One engine and one app state sit under several layouts (console, simple and platter) and skins, so switching layout, skin or language never interrupts the music. The sound is the `@audiorective/*` packages; the page is plain DOM and canvas, with an English and a Traditional Chinese UI.

Open **ARC-2** in the top bar (or append `?controller` to the app URL) for a hardware controller with two jog wheels. Start A, sync and start B, then drag the bottom crossfader toward B. Drag a wheel to scratch, drag a knob vertically to adjust it, or double-click to reset it. Choose Hot Cue, Loop, Jump or Pitch above the pads. Right-click a Hot Cue pad to clear its cue. Switch to Library to load music or Perform for the regular layout. Playback continues across views.

The controller display shows the effective key, tempo change, remaining time, beat grid, bar numbers, hot cues and a whole-track overview. In Frequency mode, blue, orange and ivory represent low, mid and high energy. The display falls back to deck colours while analysis runs. The two fixed camera views are rendered offline with Cycles. See `tools/arc.py` for the bake command.

```
pnpm --filter @audiorective/dj-booth dev     # http://127.0.0.1:5391
```

Build the packages the app imports once first: `pnpm --filter @audiorective/core --filter @audiorective/player --filter @audiorective/effects --filter @audiorective/analysis --filter @audiorective/midi --filter @audiorective/recorder --filter @audiorective/mcp build`.
Audio starts on the first click or key press (a browser rule). `?mcp` (or `?mcp=<port>`, default 7777) opens the agent bridge for that tab only. The dev server sends the cross-origin isolation headers the beat model's wasm threads need, so open it through that server, not from a file.

Two songs of the album start cued and paused. Play 99.1% on A, sync Who’s That on B, then play B and move the crossfader. MT keeps pitch steady as the tempo changes. The album's grids and keys ship in `src/state/album.json`; Low Tide and Neon Relay, two original tracks in the library, take their grids from their scores. Use `?empty` to leave both decks unloaded. Deleted demos stay deleted until restored from the library.

## What it shows

- **Decks**: a `LivePlayer` per deck (`@audiorective/player`): seek, scrub, loops and cues without clicks, a rate fader with live keylock, and the playhead read from `LivePlayer.cells.position`.
- **Time bases**: anchors and sync maths stay in context time; the drawn waveforms and playheads follow `engine.core.time.heard` (output-latency compensated), so the picture matches a Bluetooth speaker.
- **Analysis in a Worker**: `createAnalyzer` from the catalog gives beats (Beat This!), key (S-KEY), tags (EfficientAT) and chords (LV-Chordia) on `onnxruntime-web`; `fitBeatGrid` (`@audiorective/analysis/beats`) fits a constant-tempo grid and its confidence; `measureLoudness` (`/loudness`) measures each track. Results are kept per track and analyzer variant in IndexedDB.
- **Mixer**: each channel is an `@audiorective/effects` `Channel` behind a trim, a three-band isolator built from `Filter` crossovers and a colour filter; a crossfader, a `SendBus` with `PingPongDelay` and `Reverb` for beat FX, and a `Limiter` on the master.
- **Headphone cue**: a pre-fader cue tap and a second output device, split in `engine/phones.ts`.
- **Recording**: `AudioRecorder` streams the mix in chunks and `encodeWavData` and `encodeWavHeader` (`@audiorective/core`) write a long set to a WAV without holding it in memory.
- **MIDI**: `MidiInputs` from `@audiorective/midi/web` maps a controller to commands.
- **Agent tools**: `connectMcpBridge` and `paramTools` (`@audiorective/mcp/page`) expose the commands and the parameters over MCP.

## Where things live

[`src/README.md`](src/README.md) is the source map and the guide to adding a layout, route, Settings section, command or string through a `src/features/<name>/index.ts` file. See the [album notice](./public/album/NOTICE.md) for the songs, the [model notices](./public/models/NOTICES.md) for bundled models and downloads and the [font notices](./src/assets/fonts/NOTICES.md) for typefaces.

## Checks

```
pnpm --filter @audiorective/dj-booth typecheck
pnpm --filter @audiorective/dj-booth smoke:variants     # the IndexedDB variant store, in Chromium
pnpm --filter @audiorective/dj-booth smoke:mix          # a mix an agent plans over MCP, on the built app
```
