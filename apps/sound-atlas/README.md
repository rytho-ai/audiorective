# Sound Atlas

Fourteen instruments in one English collection. Use the left menu or Next to change instruments. Switching removes the previous frame and its audio graph. Open app gives the instrument its own tab when opened with the browser's new-tab shortcut. The original fragments (for example `#loom` and `#trumpet`) select the same rooms.

From the repository root, with Node 22 and pnpm:

```sh
pnpm install --frozen-lockfile
pnpm --filter './packages/*' run build
pnpm --filter @audiorective/sound-atlas dev
```

Open http://127.0.0.1:5410/. The collection preview builds a snapshot. For live edits use an individual app's dev command below. Use localhost or HTTPS for audio worklets and optional microphone input. WebGL scenes require WebGL 2. Local song files stay in the browser.

## Publishing and testing

Run `pnpm --filter @audiorective/sound-atlas collection` and serve this app's entire `dist/` under a directory URL ending in a slash. The collection command builds the shell and instruments, then assembles their relative assets. The workspace's ordinary recursive build emits the shell and each app separately. Guitar Studio retains its existing standalone build layout.

```sh
pnpm --filter @audiorective/sound-atlas exec playwright install chromium
pnpm --filter @audiorective/sound-atlas smoke
```

The smoke test serves the built collection, visits each instrument, exercises controls and measures the signal feeding the audio destination. Use CHROME to select a local Chromium executable. An individual app's smoke command tests its independent build.

## Implementation

The catalog maps stable fragments to workspace folders. The shell embeds one page at a time. The private workspace exports share instrument controls and audio setup at build time. Each page owns its AudioEngine, and the workshops use Channel for mixing. Scenes own their physics, gestures, synthesis and visual design. No runtime connection to a separate demo server is required.

## Instruments

- [Draw to Music](../draw-to-music/README.md)
- [Sound Clay](../sound-clay/README.md)
- [Singing Garden](../singing-garden/README.md)
- [Brass Rain](../brass-rain/README.md)
- [Music Pinball](../music-pinball/README.md)
- [Light Table](../light-table/README.md)
- [No-Input Mixer](../no-input-mixer/README.md)
- [Tape Decay](../tape-decay/README.md)
- [Glass Piano](../glass-piano/README.md)
- [Glass Trumpet](../glass-trumpet/README.md)
- [Guitar Studio](../guitar-studio/README.md)
- [Sound Loom](../sound-loom/README.md)
- [Glassblower](../glassblower/README.md)
- [Sonic Kaleidoscope](../sonic-kaleidoscope/README.md)
