# Guitar Studio development

[Back to Guitar Studio](./README.md)

## Playing and setup

On your first visit, start playing from the guide or choose Explore first to enter silently. Press `?` to reopen it and `Esc` to close it.

Play the six strings with the mouse or keys 1–6, press Space to strum, or choose **Play demo**. Move the pickup and microphone, reorder the six pedals, or select **Follow Sound** to trace the next note.

For live input, open **How to play** and choose **Classic Rig**, or append `?classic` to the studio URL. The agent bridge (`?mcp`) also opens Classic Rig.

## The glass guitarist

`src/studio/` draws the player with the [glass kit](../glass-kit/README.md):

- `score.ts` turns notes into a fingering, the grips and the pick's path, and gives the hands at any second.
- `hand.ts` finds how the fretting hand holds some strings: pads on the strings, the wrist near straight, nothing in the neck or the body, open strings left free. From fret 12 the hand comes over the body from the front, the thumb below the strings; on the way there and back it goes round the end of the neck.
- `grips.json` keeps the grips of the demo, the rhythm round and every high fret, so that every browser shows the same hand and a high note needs no search. After a change to the guitar, the search or the pieces, write it again: `BAKE=1 pnpm vitest run --project player -u tests/grips.test.ts`, then `pnpm prettier --write src/studio/grips.json`.
- `guitarist.ts` poses the whole man and the guitar on him, and `stagehand.ts` chooses between the demo, the rhythm round, a loop and playing by hand. `glide.ts` joins one to the next without a jump.
- `neck.ts` holds the measures of the guitar. `guitar.ts` draws it, each string held down where a finger is and swinging from that fret to the bridge.
- The app's chords (Em, C, G, D, Am) need no barre, so he has none.

`window.people` lets a film or a test drive the page: `ready`, `views`, `show(view)`, `pieces` (the demo riff and the rhythm round), `at(seconds, camera?, piece?)` to draw and hold one instant, `release()`, and `song()`, the second of the piece that belongs to an AudioContext time. A `camera` is `{ from: [x, y, z], to: [x, y, z], fov }` in metres.

## Classic Rig

Plug a guitar or microphone into the page and play through a pedalboard (compressor, overdrive, fuzz, chorus, echo, reverb, tremolo, auto wah, vibrato, bit crusher), a three-stage
valve-style amp and a 2x12 cabinet with a movable microphone. The page has its own test guitar (a plucked string and a riff loop), a tuner, a noise gate,
a live latency readout, four presets with scenes, and agent tools over MCP. The sound is the `@audiorective/*` packages; the page is plain DOM.

```
pnpm --filter @audiorective/guitar-studio dev     # http://127.0.0.1:5399/guitar-studio/
```

For a static deployment, run `pnpm --filter @audiorective/guitar-studio build` after building the dependencies and serve `dist/` at the site root. On a shared demo host, copy both `dist/guitar-studio/` and `dist/guitar-rig/` as siblings. The old path redirects to the studio with its query and fragment intact.

Build the packages the app imports once first: `pnpm --filter @audiorective/core --filter @audiorective/effects --filter @audiorective/analysis --filter @audiorective/recorder --filter @audiorective/mcp build`.
Audio starts on the first click or key press (a browser rule). `?mcp` (or `?mcp=<port>`) opens the agent bridge, see below. `?classic&buffer=128` asks the context for a
128-frame callback (`latencyHint`), to see what a small buffer does to the latency readout.

## Playing Classic Rig

- **Input** (the strip under the top bar): Test tone is the built-in guitar (Pluck or Space plays one note, Loop riff repeats a phrase). Guitar input opens the microphone or an audio
  interface with echo cancellation, noise suppression and auto gain off and says what the browser actually applied. Pick a device, set the input gain (dB) and the noise gate.
  An unplugged device puts you back on the test guitar with a message.
- **Pedals**: drag a pedal along the floor to reorder it, stomp the switch to bypass, drag a knob up or down, click a pedal for the large editor (move, remove). The library
  adds the ones that are not on the floor. Edits while a note rings do not click.
- **Amp and cab**: select the amp for gain, bass, middle, treble, master and the microphone, which you drag over the grille (cone centre is bright, the edge is dark).
- **Tuner**: reads the dry input (before gain, gate and pedals), so pedals never confuse it. It keeps the last note on the card for a second after the string stops (`hold: 1.2`).
- **Presets and scenes**: the top bar has prev/next/save and a save-as-new button for presets, and four scenes, each a set of pedals that are on. The unsaved state survives a reload.
- **Latency**: input (what the browser reports), processing (what the graph declares), output (the context's base and output latency), and the total.

The shell (the DOM, its events and units) is documented in [SHELL.md](SHELL.md).

## How it uses the library

- **The graph** is `defineGraph` over the rig's processors (source, input stage, `EffectChain`, amp, cab), with the master meters from `engine.core.meter`. The
  declared latency (24 samples, from the amp) is what the readout shows, and the pedals add their own (the compressor's look-ahead) through the chain.
- **Knob units** are bound on the param, not converted around it: `param({ bind: { param, map, unmap } })` puts input gain in dB, amp gain and master in knob
  units, the overdrive tone and level, the fuzz drive and volume and the chorus depth (ms) in the shell's units, over `AudioParam`s that take linear gain,
  Hz or seconds, with `smoothing` for the glide.
- **The cab** is two `Convolver`s, the cone-centre IR and the difference to the grille-edge IR, so the microphone position is one gain (a bound param).
- **The echo** is the library `FeedbackDelay`, so its repeats land exactly on the TIME knob (a native `DelayNode` loop, and the library's earlier `PingPongDelay`, add 128 samples per pass); **auto wah**, **vibrato** and **bit crusher** are the library `AutoWah`, `Vibrato` and `BitCrusher`, each an AudioWorklet that the pedal awaits before it is added.
- **The fuzz** is the library `Distortion` with its own `curve`; the overdrive is `Distortion` behind a pre-gain and a tone filter.
- **The amp** is the app's own worklet: three stages of gain, tanh, coupling high-pass and low-pass, run 4x oversampled once for all three, with a declared
  latency of 24 samples. Three library `Distortion({ oversample: "4x" })` in a row measure 57 samples and about 6 to 55 dB more aliasing in the same test, because
  each stage is band-limited at the base rate between the stages, so the preamp stays a worklet. Library oversampling is the right tool for a single nonlinearity.
- **The tuner** is `LivePitch` from `@audiorective/analysis/live`, a dead-end tap on the dry source.
- **Presets** are the shell's state as JSON in `localStorage`; an edit goes through the same queue as a click (a pedal that needs its worklet loads first).

## Agents

With `?mcp` the page offers tools to read and set the whole rig, manage presets and scenes, play the test input, and measure what it sounds like: an offline render
of the current rig or any preset on the same riff, sine and stab, with levels, tone, harmonics and echo spacing, a side-by-side comparison of two rigs, and a
recording of the live output. How to connect and every tool: [MCP.md](MCP.md). `scripts/mcp-steps.mjs` is a small MCP client for trying them without an agent.

## Tests

`pnpm --filter @audiorective/guitar-studio test` runs two sets. `--project player` needs no browser: it poses the real body on the real guitar and measures every fret and string, slides, the chords, both pieces, jumps between pictures, playing by hand, Play and Stop. `--project browser` runs in Chromium via Playwright: each processor's declared latency against its impulse, aliasing at full gain,
the cab against a direct convolution, input gain and gate in dB, no click on a mic move, a bypass, a reorder, a removal or a reverb decay change while the riff plays,
the fuzz against a native `WaveShaperNode`, and the tuner on each string of the test guitar.

## Layout

- `src/shell/`: the DOM, drawing and input. It makes no sound and imports no audiorective package.
- `src/engine/`: the sound. `rig.ts` (the processors and their wiring), `Amp.ts`, `Cab.ts`, `InputStage.ts`, `LiveInput.ts`, `TestGuitar.ts`, `pedals.ts`, `board.ts` (shell ids to
  effects in one chain), `worklets.ts` (gate and preamp), `presets.ts`, `live.ts` (the engine), and `measure.ts`, `measure-agent.ts`, `analyse.ts` (the offline renders and numbers behind the MCP tools).
- `src/main.ts` wires them; `src/presets-ui.ts` enables the preset and scene controls; `src/mcp.ts` is the agent tools.
- `tests/`: the player's tests in Node and the browser tests.
