# Audiorective

The wholestack audio primitives.

If you've explored enough Web Audio projects, you'll notice a big missing puzzle piece. Beyond your most valuable audio logic, there are many fundamental problems to solve — state management, coping with UI frameworks, scheduling, to name a few.

Everyone implements their own version of these in slightly different ways. Most end up tightly coupled to specific UI and audio frameworks.

Now it's even worse in the vibe-coding era: ask your AI magician to build something audio on the web, and it will almost certainly start from scratch — or at best reach for Tone.js if you thought to ask.

audiorective aims to solve this — think JUCE-grade infrastructure, but for the web platform. Native audio has mature frameworks that handle audio threading, parameter automation, host communication, and UI binding. Web Audio has nothing equivalent; Tone.js is a music-production library, not a general-purpose audio application framework.

We fill that structural gap with independent, composable packages. Each one solves a specific recurring problem — from reactive state management to scheduling, analysis, and beyond — so you can focus on the exciting part: audio.

What's even better: we also ship an agent skill that teaches LLMs how to use audiorective to solve real audio problems correctly. Whether you're a vibe-coder, an AI-assisted session engineer, or a 100% hand-crafting master — we've got you covered. See [Agent Skill](#agent-skills) below for install instructions.

## Packages

| Package                                             | Description                                                                                                                                                                                  |
| --------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [`@audiorective/analysis`](./packages/analysis)     | Analysis behind one analyzer socket: onsets, beats, key, loudness, tags, chords and pitch, with a catalog of built-in models, live meters and the parts to write your own                    |
| [`@audiorective/clock`](./packages/clock)           | Timing and scheduling engine — transport, tempo, look-ahead tick windows, rulers                                                                                                             |
| [`@audiorective/core`](./packages/core)             | Reactive primitives for Web Audio — Param, AudioProcessor, AudioEngine                                                                                                                       |
| [`@audiorective/daw`](./packages/daw)               | Audio and MIDI projects, the DAWproject codec and a browser playback runtime                                                                                                                 |
| [`@audiorective/devtools`](./packages/devtools)     | Dev-time validators for audiorective processors — impulse-based latency measurement                                                                                                          |
| [`@audiorective/effects`](./packages/effects)       | DSP effects for audiorective — filter, distortion, phaser, frequency shifter, ping-pong delay, convolver, compressor, limiter, ducker, pitch shift, effect chain, channel strip and send bus |
| [`@audiorective/host`](./packages/host)             | Browser WebCLAP plug-in host                                                                                                                                                                 |
| [`@audiorective/launcher`](./packages/launcher)     | Headless clip launcher: tracks of clips with quantised launches, scenes, follow actions and pattern clips on a clock                                                                         |
| [`@audiorective/mcp`](./packages/mcp)               | MCP stdio server that relays an agent's tool calls to an audiorective page over a WebSocket, and the page side that serves the tools                                                         |
| [`@audiorective/midi`](./packages/midi)             | Pure MIDI note data and browser MIDI take recording                                                                                                                                          |
| [`@audiorective/pads`](./packages/pads)             | Headless choke-group pad bank                                                                                                                                                                |
| [`@audiorective/playcanvas`](./packages/playcanvas) | PlayCanvas bindings for @audiorective/core — shared AudioContext + entity→panner transform binding (anchor model)                                                                            |
| [`@audiorective/player`](./packages/player)         | Headless range playback with committed selections and offline time-stretch                                                                                                                   |
| [`@audiorective/rack`](./packages/rack)             | A patch as plain JSON and a rack that keeps a live module graph equal to it                                                                                                                  |
| [`@audiorective/react`](./packages/react)           | React hooks and context factories for @audiorective/core                                                                                                                                     |
| [`@audiorective/recorder`](./packages/recorder)     | Headless AudioWorklet PCM take capture                                                                                                                                                       |
| [`@audiorective/samples`](./packages/samples)       | Headless sample library loading and caching                                                                                                                                                  |
| [`@audiorective/sequencer`](./packages/sequencer)   | Headless lane-based step sequencer with pattern notation and built-in sounds                                                                                                                 |
| [`@audiorective/synth`](./packages/synth)           | Ready-made sound-making and modulating modules: Vco, Lfo, Env, Vca, Noise                                                                                                                    |
| [`@audiorective/threejs`](./packages/threejs)       | Three.js bindings for @audiorective/core — spatial audio and engine glue                                                                                                                     |
| [`@audiorective/widgets`](./packages/widgets)       | Composable player controls, waveform and MIDI piano-roll display, selection and audio audition widgets                                                                                       |

Framework-agnostic core. First-class React bindings. Works headless in Node.js.

## Design Principles

- **No state duplication** — AudioProcessor owns all state. UI frameworks observe and mutate directly. No dispatch, no actions, no reducers.
- **Web Audio conventions** — `.value` everywhere, scheduling methods match `AudioParam` 1:1. If you know `gainNode.gain.value`, you know the API.
- **LLM-friendly** — every package ships with agent skills so LLMs can build with audiorective out of the box.
- **Standalone packages** — use what you need. No monolithic framework lock-in.

## Examples

[apps/web/src/demos/livehouse](./apps/web/src/demos/livehouse) — **Livehouse PA Simulator**, one app built with `@audiorective/core`, `@audiorective/react`, `@audiorective/playcanvas`, and three.js: you're the PA tech in a cyber livehouse. Six audio drones (FilePlayer stems, a synth, and a Sampler for the pads) fly in a PlayCanvas world; walk around to hear the spatial mix shift, mix each channel (EQ / volume / solo / mute / 3D pan) from a React iPad HUD, fire the sampler pads, and hit Headphone to monitor a dry stereo mixdown. Demonstrates the full stack: one `AudioContext`, three renderers, zero duplicated audio state. Runs at `/showroom/livehouse` on the site.

[apps/web/src/demos/sequencer](./apps/web/src/demos/sequencer) — a 16-step **drum machine** built with `@audiorective/clock`, `@audiorective/core`, and `@audiorective/react`. One `grid(patternLength)` loop over a `CycleBarRuler` schedules the whole pattern; transport, tempo, and live step edits all go through the clock. Its output runs through a latency lab — a `defineGraph` splitting the signal into a lookahead-limited path and a dry path, with plugin delay compensation, bypass, and a live graph diagram — and the playhead reads the ruler at the time the listener is hearing. The reference consumer for [docs/clock.md](./docs/clock.md) and for `defineGraph`'s latency compensation. Runs at `/showroom/sequencer` on the site.

[apps/web/src/demos/pixi](./apps/web/src/demos/pixi) — a minimal **PixiJS** spectrum visualizer built with only `@audiorective/core`, `@audiorective/analysis`, `alien-signals`, and `pixi.js`. Shows that a 2D canvas renderer needs no binding package: `LiveAnalyzer` feeds per-frame spectrum bars, an `effect()` drives a signal-reactive glow, and pointer drags write params directly (with the UI-owned `level` kept separate from the ramped `gate` envelope). See [docs/pixijs.md](./docs/pixijs.md). Runs at `/showroom/pixi` on the site.

[apps/web/src/demos/analysis](./apps/web/src/demos/analysis) — a **music analysis** page built with `@audiorective/analysis`, `@audiorective/player` and `@audiorective/core`: onsets, beats, key, chords, tags and loudness of one piece on a shared timeline, each analyzer picked from the catalog and run in a Worker. Runs at `/showroom/analysis` on the site.

[apps/web/src/demos/fx-chain](./apps/web/src/demos/fx-chain) — an **effects processor** and offline export engine built with `@audiorective/effects`, `@audiorective/core`, and `@audiorective/react`. Route drum stems and pads through five inserts (pitch shift, filter, frequency shifter, distortion, phaser) and two sends (delay, reverb) into dynamics (compressor and limiter). Switch pitch-shift engines live while the graph recomputes latencies and applies PDC; watch reduction meters animate; toggle wet/dry without disconnecting; export 4 bars as a WAV through `renderOffline`. The same `FxChain` class runs the live demo and offline renders. Runs at `/showroom/fx-chain` on the site.

## Apps

Nine apps under [`apps/`](./apps) are built only on the public packages (`apps/web` is the site and its demos). Each is a worked example: the capability it exercises is named below, and its README says how to run it.

- [`apps/daw-studio`](./apps/daw-studio): the reference browser DAW. A `Workspace` from `@audiorective/daw/runtime` over a `Project`, `.dawproject` import and export, a clip `launcher` session, MIDI and audio recording (`recorder`), `rack` and WebCLAP (`host`) inserts, automation, analysis catalogs and the `widgets` arrangement, with MCP tools.
- [`apps/dj-booth`](./apps/dj-booth): a two-deck DJ console. `LivePlayer` decks (`player`), `analysis` beats, key, chords and tags in a Worker, `effects` `Channel`, isolator filters, `SendBus` and `Limiter`, a headphone cue, drawing at `engine.core.time.heard`, MIDI input and MCP tools.
- [`apps/skiff-rack`](./apps/skiff-rack): a modular synth. `rack` `Patch` and `createRack` with a hosted patch, `defineModule` modules and `synth` `Vco`/`Env`/`Vca`, `MidiToCv`, `rackTools` over MCP and a `clock` sequencer.
- [`apps/slab-sampler`](./apps/slab-sampler): a portrait performance sampler with a three.js shell. `PadBank` pads with choke groups, a `clock` step sequencer, effect buses with sidechain `Ducker`, skip-back capture with `AudioRecorder`, resampling, chopping and `renderOffline` bounces.
- [`apps/earshot-gallery`](./apps/earshot-gallery): a walkable night gallery with spatial audio. `Spatial` and `BufferPlayer` from `core`, `@audiorective/threejs` (`attach`, `ListenerAnchor`, `PannerAnchor`) and React `createEngineContext` / `useValue`, with MCP measuring tools.
- [`apps/guitar-rig`](./apps/guitar-rig): a guitar pedalboard, amp and cab. A live `MicrophoneInput`, an `EffectChain` of `effects` pedals, `Convolver` cabinet, `LivePitch` tuner, a latency readout, presets, `defineGraph` and MCP tools.
- [`apps/rhythm-game`](./apps/rhythm-game): a drum-line and highway rhythm game on one note list. `Clock`, `MidiClip` and `Instrument` (`midi`), `StepSequencer` hit sounds, judging with `event.timeStamp`, latency calibration and MCP tools.
- [`apps/auto-pitch`](./apps/auto-pitch): live pitch correction of a voice. `LivePitch` (`analysis/live`) detection, `PitchShift` (`effects`), `MicrophoneInput`, measured input-to-output latency and MCP tools.
- [`apps/draw-synth`](./apps/draw-synth): a synth whose wave and harmonics you draw. A replaceable wavetable under `defineModule`/`dsp` voices, `synth` `Env` and `Vca`, `MidiToCv`, a `clock` 16-step ring, `renderTimeline` and MCP measuring tools.

## Agent Skills

audiorective ships agent skills that follow the [Agent Skills specification](https://agentskills.io/specification), so any compatible coding agent can use them.

| Skill                                                             | Use it for                                                                                                                                         |
| ----------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| [`audiorective`](./skills/audiorective)                           | Building audio apps with the packages — quick start, package selection, audio/UI separation, client-only boundaries, common errors, API references |
| [`audio-processor-authoring`](./skills/audio-processor-authoring) | Writing or reviewing an `AudioProcessor` subclass — skeleton, params and cells, `defineGraph`, latency, `dispose`, headless tests                  |

Each skill's `references/` folder mirrors [`docs/`](./docs), so the skill and the site never disagree. Trigger and functional test sets live in [`evals/`](./evals).

### Any agent (Claude Code, Cursor, OpenCode, Cline, …)

Install with the [Vercel skills CLI](https://github.com/vercel-labs/skills):

```sh
npx skills add audiorective/audiorective
```

The CLI auto-detects whichever agent you have installed and writes the skill into the right place.

### Claude Code plugin

audiorective also ships as a [Claude Code plugin](https://code.claude.com/docs/en/plugins). Add this repo as a marketplace, then install the plugin from it.

**CLI**

```sh
/plugin marketplace add audiorective/audiorective
/plugin install audiorective@audiorective
```

**Claude Desktop (Code or Cowork tab)**

1. Click **Customize** in the sidebar
2. Click the **+** button in the **Personal Skills** section → **Add Marketplace**
3. Enter `audiorective/audiorective`
4. Install the audiorective plugin from the browser

Full reference: [Discover and install plugins](https://code.claude.com/docs/en/discover-plugins).

## License

MIT

## Links

- [GitHub](https://github.com/audiorective/audiorective)
- [All packages on npm](https://www.npmjs.com/search?q=%40audiorective) (the `@audiorective` scope)
