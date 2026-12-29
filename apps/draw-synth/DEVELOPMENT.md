# Draw Synth (DRAWN) development

[Back to Draw Synth](./README.md)

## Playing and setup

Draw one cycle of a wave on a glass dish (or the strip under it), or pull the spokes of its harmonics, and 12 plucked voices play it from a 16-step ring with a kick and a hat. The wave is replaced while notes
sound, with no click. Four knobs (Rough, Smooth, Morph toward a sine across the bar, Release), three faders (Warp, Volume, Speed), phase-modulation FM (ratio and depth) and an
undo history. The UI is in English; the shell is plain DOM and canvas.

```
pnpm --filter @audiorective/draw-synth dev     # http://127.0.0.1:5406
```

Build the packages the app imports once first: `pnpm --filter @audiorective/core --filter @audiorective/clock --filter @audiorective/effects --filter @audiorective/midi --filter @audiorective/synth --filter @audiorective/mcp build`.
Audio starts on the first press of the centre ▶ (a browser rule). `?mcp` (or `?mcp=<port>`) opens the agent bridge, see [MCP.md](MCP.md). `?demo` shows the shell on fake data with no audio ([SHELL.md](SHELL.md)).
`?count` counts Web Audio nodes created and disconnected, for leak checks (`get_state` reports it).

## Using it

- **Draw**: the dish (one turn = one cycle, farther from the centre = louder) or the strip. Tools: Pencil, Rough, Smooth, Eraser (pulls the wave back to a sine). Undo and Redo step through your edits; the arrows pick a preset.
- **Harmonics mode**: every spoke is a harmonic (1 to 32); drag outward to make it louder. The other harmonics keep their amplitude and phase.
- **Steps**: tap a step on the ring to cycle off, C D E G A Ċ (C3 upward); right click clears. While playing, a dashed step is an edit waiting for the bar line. An edit made up to the bar line (even a few ms before it) is heard on it.
- **FM**: ×N is the modulator frequency over the note frequency; the depth slider is the modulation index (up to 8 radians). The white thin line on the strip is the played wave; in Harmonics mode the thin white spokes are the sidebands.
- The line under the chassis reads `Replace N/s · Clicks k/n · Play s/Create n`: wave replacements per second, how many of the last n the output meter flagged as a click, voices sounding, notes started.

## How it works

```
MidiToCv -> DrawnVco -> Vca (Env) -> VoiceProbe -> VoiceMix -> Distortion -> FeedbackDelay -> Channel -> ClickMeter -> out        (the Sampler's kick and hat join at the Channel)
```

- **The wave is a `dsp` table.** `DrawnVco` is a `defineModule` with a `dsp` kernel (the library generates the worklet) and one 2048-point table, `tables.wave`. Drawing sends the cycle (band-limited to 64 harmonics,
  so notes do not alias) through `vco.tables.wave.set(...)`: the library crossfades it in over 5 ms on a chosen frame, for every sounding voice at once. FM (phase modulation, per-voice modulator) and the Morph morph run in the kernel.
- **Notes.** Each step is `MidiToCv.noteOn(note, { when })` plus a `noteOff`; the voice is allocated for the time the note starts, so overlapping plucks get their own voices. The 16-step ring runs on a `Clock` with a `CycleBarRuler`
  (4/4, one bar), scheduled ahead on the audio clock.
- **Bar-line edits.** `Pattern` (`src/engine/pattern.ts`) holds `pending` (what the ring shows) and `heard` (what plays). The bar line latches pending into heard when it is given to the audio thread. An edit made after that but
  before the bar line starts changes `heard` too, takes the step's note back with `MidiToCvNote.cancel()` and issues it again.
- **Measuring.** `src/measure/` renders this same engine in an `OfflineAudioContext` and measures the samples: the click study with positive and negative controls, spectra against the drawn harmonics and against Bessel, the bar-line onset. The MCP tools are
  thin wrappers over it ([MCP.md](MCP.md) has the rules).

## Measured

Numbers from the MCP tools on this build (headless Chrome, 48 kHz, clean chain: no drive, no delay). Rules and fields are in [MCP.md](MCP.md).

| what                                                                                                                                                                                                                         | result                                                                                                                                                                                                                                                                                                                                                                                              |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Click, wave replaced while notes sound (`click_stats`, 7 swaps among sine, saw, pulse, square, triangle, bell and a drawn harmonic set, 224 trials at different moments of C3 to C4)                                         | 0 clicks; worst `dRel` 0.0000 (the output is the ideal 5 ms crossfade), worst `mStep` 0.0042 (a linear ramp is 1/240). Positive control (the same swaps with no crossfade): 224 of 224 flagged. Negative control (nothing changed): 0 of 224                                                                                                                                                        |
| Click, control changed (Smooth to 0.9 / 0, FM depth to 0.6 / 0, FM ratio to 3 / 0.5 / 7; Morph over 24 cases: square, pulse, saw, triangle and bell, each 0 to 1, 1 to 0, 0.62 to 0, 0 to 0.3 and 0.9 to 1; 24 moments each) | 0 clicks. Morph: worst blend jump within 2 ms 0.125 (square; the click rule is 0.5), positive control (the two renders spliced at one frame) flagged 576/576, negative control 0/576. Other controls: positive flagged 54/60 (Smooth), 36/50 (FM depth), 60/90 (FM ratio); negative 0 flagged                                                                                                       |
| Edit before a bar line (`bar_line`, 110 BPM)                                                                                                                                                                                 | An edit made 200, 100, 50, 20, 10, 5.8 and 3.1 ms before the bar line sounds on it, onset offset 0 samples against the unedited bar line (the closest an offline edit can get is one 2.7 ms render quantum). Negative control: an edit 7.6 ms after it is heard one bar later (105109 samples). Live, in the page: an edit 49, 17, 9, 4 and 1.3 ms before the bar line each sounded within that bar |
| Two views agree (`analyze_note`)                                                                                                                                                                                             | Harmonics 1 to 16 measured from the rendered note against the drawn spokes: worst difference 0.006 dB (saw), 0.004 dB (drawn harmonic set at A3, and with Smooth 0.6 and FM on against the sideband view)                                                                                                                                                                                           |
| FM against Bessel (`fm_sidebands`, sine carrier)                                                                                                                                                                             | Every component within 40 dB of the strongest, within 0.06 dB of the Bessel sum: ratio 1 (depth 0.125, 0.3125, 0.625) at most 0.0014 dB, ratio 2 0.0021, ratio 3.5 0.0135, ratio 0.5 0.0004, ratio 7 at C4 0.059 dB                                                                                                                                                                                 |
| Leak (live, 126 s of strokes with every tool, harmonic edits, presets, knobs, FM and step edits: 568 strokes, 5114 wave replacements, 730 notes)                                                                             | Web Audio nodes alive (created minus collected) 233 at the end against 235 at the start; JS heap 14.5 MB to 11.7 MB; 0 clock misses, 1 late step (the start); the live click readout 0 of 20                                                                                                                                                                                                        |

## Layout

```
src/shell/     the UI: draws and emits, no audio (SHELL.md)
src/app.ts     shell events <-> engine, the per-frame display, the live click readout
src/engine/    drawing.ts (the drawn wave, brushes, presets, undo; no audio), engine.ts (the loop, bar-line edits, playing the drawing), synth.ts (the graph), voice.ts (DrawnVco), wave.ts (brushes, harmonics, FM view), pattern.ts
src/measure/   lab.ts (offline renders and studies), maths.ts (the scorers and Bessel, pure), probe.ts (?count)
src/mcp.ts     the agent tools
tests/         wave maths, harmonics edit, FM and Bessel, pattern commit, click scorer with controls, set_wave parsing (node, vitest)
scripts/       mcp-client.mjs: a standalone MCP client for the tools
plugin/        the same voice as a DAW instrument: plugin.ts (the definition), ui/ (its window), test/ (browser checks)
```

## Plugin

The plugin plays the DAW's notes with the app's voice. It has no 16-step ring and no drums. [The plugin guide](../../docs/plugin.md) covers the build tools and installers.

```
pnpm --filter @audiorective/draw-synth dev:plugin      # the window in a browser, http://127.0.0.1:5406
pnpm --filter @audiorective/draw-synth check:plugin    # can every module be built
pnpm --filter @audiorective/draw-synth build:plugin    # into dist-plugin/
```

Two checks need Chromium. Run them in `apps/draw-synth`: `node plugin/test/sound.mjs <out.f32>` compares the plugin's sound with the app's, and `node plugin/test/page.mjs <url> <folder>` works the window that `dev:plugin` serves.

`pnpm --filter @audiorective/draw-synth test` runs the unit tests. The audio path is measured end to end through the MCP tools ([MCP.md](MCP.md)); that needs a real browser. Not covered by tests: how it sounds to a person on speakers.
