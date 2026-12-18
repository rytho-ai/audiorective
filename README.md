<p align="center"><img src="assets/branding/audiorective-banner.png" alt="audiorective: highly reactive web audio" width="100%"></p>

# Audiorective

The wholestack audio primitives for the web.

Most Web Audio projects solve the same problems around the sound: state the UI can follow, scheduling, routing, latency and rendering. Audiorective solves each one once, in its own small package. It aims to do for the web what JUCE does for native audio.

**Pick what you need.** This is the core idea. Most packages solve one problem and work on their own with `core`. A drum machine can take `clock`, `sequencer` and `pads` and leave the rest; nothing else is installed or loaded. Plain Web Audio nodes mix in freely, so you can adopt one package without rewriting the rest of your audio code.

The audio engine owns its state. React, three.js, PlayCanvas or a plain canvas read and change that state directly. There is no second copy to keep in sync.

It also ships [agent skills](#agent-skills). With them, a coding agent builds on these packages instead of starting from scratch.

## Start with your coding agent

Paste this into Claude Code, Codex, Cursor or another coding agent, and replace the last line with what you want to build:

```text
Install the audiorective agent skills by running:
npx skills add audiorective/audiorective --skill '*' -y
Then read .agents/skills/audiorective/SKILL.md and follow it while you work.
Build: a 16-step drum machine with a React UI.
```

The skill tells the agent which packages to use and which mistakes to avoid. To write the code yourself, start with the quick start below.

## Quick start

```sh
npm install @audiorective/core
```

```ts
import { createEngine, Sampler } from "@audiorective/core";

const engine = createEngine((context) => {
  const buffer = context.createBuffer(1, context.sampleRate * 0.4, context.sampleRate);
  const samples = buffer.getChannelData(0);
  for (let i = 0; i < samples.length; i++) samples[i] = Math.sin((2 * Math.PI * 440 * i) / context.sampleRate);
  return { tone: new Sampler(context, { sound: buffer, volume: 0.15, release: 0.05 }) };
});

engine.core.defineGraph(() => [[engine.tone, engine.core.context.destination]]);

document.querySelector("button")!.onclick = async () => {
  await engine.core.resume(); // browsers start audio on a user gesture
  engine.tone.trigger();
};
```

`engine.tone.params.volume.value = 0.3` changes the level. It works like `.value` on a native `AudioParam`. The [Get Started guide](https://audiorective-showroom.vercel.app/docs/overview/) continues from here.

## Packages

The packages stack in layers. A package imports only the layers below it. The capabilities in layer 2 never import each other. So you install only what you use.

```text
3  App layer      widgets · daw · mcp
2  Capabilities   time & notes · sound · media · analysis   (each imports only core)
1  Foundation     core
   Beside core    react · threejs · playcanvas · devtools
```

Start with `core`. Then add a package when your app needs what its "Use it for" column says.

### 1 · Foundation

| Package                   | What it gives you                                                             | Use it for            |
| ------------------------- | ----------------------------------------------------------------------------- | --------------------- |
| [`core`](./packages/core) | `Param`, `AudioProcessor`, engine, graph routing, playback, offline rendering | Every app: start here |

### 2 · Capabilities

| Area             | Package                             | What it gives you                                          | Use it for                                |
| ---------------- | ----------------------------------- | ---------------------------------------------------------- | ----------------------------------------- |
| **Time & notes** | [`clock`](./packages/clock)         | Transport, tempo, look-ahead scheduling, rulers            | Apps with tempo, beats or a play button   |
|                  | [`sequencer`](./packages/sequencer) | Step sequencer with one-line pattern notation              | Drum machines and step grids              |
|                  | [`launcher`](./packages/launcher)   | Clip launcher with quantized launches and scenes           | Live, loop-based performance              |
|                  | [`midi`](./packages/midi)           | MIDI note data, file parsing, browser MIDI recording       | Apps that play, edit or record notes      |
| **Sound**        | [`effects`](./packages/effects)     | Filters, delay, reverb, dynamics, pitch shift, mixing      | Apps that process or mix sound            |
|                  | [`synth`](./packages/synth)         | Oscillator, LFO, envelope, VCA and noise modules           | Synthesizers built from parts             |
|                  | [`pads`](./packages/pads)           | Pad bank with choke groups                                 | Drum pads and one-shot instruments        |
|                  | [`rack`](./packages/rack)           | A modular patch as plain JSON, kept live as a module graph | Patching that users or agents can edit    |
|                  | [`host`](./packages/host)           | Host WebCLAP plug-ins in the browser                       | Running third-party plug-ins              |
| **Media**        | [`player`](./packages/player)       | Range playback with selection and time-stretch             | Sample editors and loop browsers          |
|                  | [`recorder`](./packages/recorder)   | Microphone input and PCM take capture                      | Recording a voice, an instrument or a mix |
|                  | [`samples`](./packages/samples)     | Sample library import, storage and previews                | Apps where users bring their own audio    |
| **Analysis**     | [`analysis`](./packages/analysis)   | Onsets, beats, key, chords, tags, loudness, pitch, meters  | Beat or key detection, tuners and meters  |

### 3 · App layer

| Package                         | What it gives you                                                      | Use it for                                |
| ------------------------------- | ---------------------------------------------------------------------- | ----------------------------------------- |
| [`widgets`](./packages/widgets) | Waveform, piano-roll and player views                                  | Ready-made audio UI without a framework   |
| [`daw`](./packages/daw)         | Audio/MIDI projects, the DAWproject format, a browser playback runtime | DAW-style editors and `.dawproject` files |
| [`mcp`](./packages/mcp)         | An MCP bridge between an AI agent and your page                        | Letting an agent control your app         |

### Beside core: bindings and tooling

| Package                                                                 | What it gives you                                | Use it for                      |
| ----------------------------------------------------------------------- | ------------------------------------------------ | ------------------------------- |
| [`react`](./packages/react)                                             | Hooks and an engine context                      | A React UI                      |
| [`threejs`](./packages/threejs) · [`playcanvas`](./packages/playcanvas) | Spatial audio that follows scene objects         | 3D scenes with positional sound |
| [`devtools`](./packages/devtools)                                       | Measure latency, tone levels and clicks in tests | Testing your own processors     |

All packages use the `@audiorective/` scope and are released together under one version. [Installation](https://audiorective-showroom.vercel.app/docs/installation/) covers peer dependencies and environment requirements. [Architecture](https://audiorective-showroom.vercel.app/docs/architecture/#layers-and-dependency-direction) explains the layers.

## Examples

Each one uses only the public packages. The [showroom](https://audiorective-showroom.vercel.app/showroom) features a selection of demos. Each app's README says how to run it.

| Example                                                                                     | What it shows                                                        | Main packages                                |
| ------------------------------------------------------------------------------------------- | -------------------------------------------------------------------- | -------------------------------------------- |
| [Livehouse PA](./apps/web/src/demos/livehouse) (demo)                                       | A 3D club you walk through; mix six spatial sources from a React HUD | core, react, playcanvas                      |
| [Step sequencer](./apps/web/src/demos/sequencer) (demo)                                     | A 16-step drum machine with latency compensation                     | clock, core, react                           |
| [FX chain](./apps/web/src/demos/fx-chain) (demo)                                            | Inserts, sends and dynamics; export a WAV offline                    | effects, core, react                         |
| [Music analysis](./apps/web/src/demos/analysis) (demo)                                      | Onsets, beats, key, chords and tags on one timeline                  | analysis, player                             |
| [Pixi visualizer](./apps/web/src/demos/pixi) (demo)                                         | A spectrum view with no binding package                              | core, analysis                               |
| [Waveform](./apps/web/src/demos/waveform) · [Piano roll](./apps/web/src/demos/midi) (demos) | Selection, audition and note editing views                           | widgets, midi                                |
| [daw-studio](./apps/daw-studio)                                                             | The reference browser DAW                                            | daw, launcher, recorder, rack, host, widgets |
| [dj-booth](./apps/dj-booth)                                                                 | A two-deck DJ console with beat and key analysis                     | player, analysis, effects                    |
| [skiff-rack](./apps/skiff-rack)                                                             | A modular synth                                                      | rack, synth, clock                           |
| [slab-sampler](./apps/slab-sampler)                                                         | A performance sampler with skip-back capture                         | pads, clock, recorder, effects               |
| [earshot-gallery](./apps/earshot-gallery)                                                   | A walkable gallery with spatial audio                                | core, threejs, react                         |
| [Draw to Music](./apps/draw-to-music)                                                       | Paint and erase a score                                              | core, effects                                |
| [Sound Clay](./apps/sound-clay)                                                             | Shape and fire playable pottery                                      | core, effects, threejs                       |
| [Singing Garden](./apps/singing-garden)                                                     | Arrange a spatial choir                                              | core, effects, threejs                       |
| [Brass Rain](./apps/brass-rain)                                                             | Conduct a suspended percussion sculpture                             | core, effects, threejs                       |
| [Music Pinball](./apps/music-pinball)                                                       | Build and play a musical pinball board                               | core                                         |
| [Light Table](./apps/light-table)                                                           | Patch a tabletop instrument                                          | core                                         |
| [No-Input Mixer](./apps/no-input-mixer)                                                     | Explore a mixer feedback loop                                        | core                                         |
| [Tape Decay](./apps/tape-decay)                                                             | Age and compare tape loops                                           | core, effects                                |
| [Glass Piano](./apps/glass-piano)                                                           | Play a sampled piano with sustain                                    | core, threejs                                |
| [Glass Trumpet](./apps/glass-trumpet)                                                       | Combine breath and valve fingering                                   | core, threejs, effects                       |
| [Sound Loom](./apps/sound-loom)                                                             | Scratch a song and knit a pattern                                    | core, effects                                |
| [Glassblower](./apps/glassblower)                                                           | Shape glass and tune it with water                                   | core, effects, threejs                       |
| [Sonic Kaleidoscope](./apps/sonic-kaleidoscope)                                             | Compose with mirrored sound fragments                                | core, effects                                |
| [Guitar Studio](./apps/guitar-studio)                                                       | Playable guitar, pedals, amp, microphone and live input              | effects, recorder, analysis                  |
| [rhythm-game](./apps/rhythm-game)                                                           | A rhythm game with latency calibration                               | clock, midi, sequencer                       |
| [auto-pitch](./apps/auto-pitch)                                                             | Live pitch correction of a voice                                     | analysis, effects, recorder                  |
| [draw-synth](./apps/draw-synth)                                                             | A synth whose wave and harmonics you draw                            | synth, midi, clock                           |

## Agent skills

Two skills follow the [Agent Skills specification](https://agentskills.io/specification):

- [`audiorective`](./skills/audiorective): build audio apps with the packages.
- [`audio-processor-authoring`](./skills/audio-processor-authoring): write or review your own `AudioProcessor`.

Install them into any compatible agent (Claude Code, Cursor, OpenCode, Cline, …) with the [skills CLI](https://github.com/vercel-labs/skills):

```sh
npx skills add audiorective/audiorective
```

Or as a [Claude Code plugin](https://code.claude.com/docs/en/discover-plugins):

```sh
/plugin marketplace add audiorective/audiorective
/plugin install audiorective@audiorective
```

The skills' `references/` are the same files as [`docs/`](./docs), so the skills and the site say the same thing. Their test sets live in [`evals/`](./evals).

## Links

- [Documentation and showroom](https://audiorective-showroom.vercel.app)
- [Packages on npm](https://www.npmjs.com/search?q=%40audiorective)
- [Changelog](./CHANGELOG.md)

## License

MIT
