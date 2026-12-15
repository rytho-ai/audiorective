# Audiorective

The wholestack audio primitives for the web.

Most Web Audio projects solve the same problems around the sound: state the UI can follow, scheduling, routing, latency and rendering. Audiorective solves them once, as small independent packages. It aims to do for the web what JUCE does for native audio.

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
2  Capabilities   time · sound · media · analysis   (each imports only core)
1  Foundation     core
   Beside core    react · threejs · playcanvas · devtools
```

Each package also has a level:

- **Start here**: a common first set.
- **As needed**: adds one capability.
- **Specialized**: for a particular kind of app.

### 1 · Foundation

| Package                   | Level          | What it gives you                                                             |
| ------------------------- | -------------- | ----------------------------------------------------------------------------- |
| [`core`](./packages/core) | **Start here** | `Param`, `AudioProcessor`, engine, graph routing, playback, offline rendering |

### 2 · Capabilities

| Area         | Package                             | Level          | What it gives you                                                         |
| ------------ | ----------------------------------- | -------------- | ------------------------------------------------------------------------- |
| **Time**     | [`clock`](./packages/clock)         | **Start here** | Transport, tempo, look-ahead scheduling, rulers                           |
|              | [`sequencer`](./packages/sequencer) | As needed      | Step sequencer with one-line pattern notation                             |
|              | [`launcher`](./packages/launcher)   | Specialized    | Clip launcher with quantized launches and scenes                          |
|              | [`midi`](./packages/midi)           | Specialized    | MIDI note data, file parsing, browser MIDI recording                      |
| **Sound**    | [`effects`](./packages/effects)     | **Start here** | Filters, delay, reverb, dynamics, pitch shift, channel strips, send buses |
|              | [`synth`](./packages/synth)         | As needed      | Oscillator, LFO, envelope, VCA and noise modules                          |
|              | [`rack`](./packages/rack)           | Specialized    | A modular patch as plain JSON, kept live as a module graph                |
|              | [`host`](./packages/host)           | Specialized    | Host WebCLAP plug-ins in the browser                                      |
| **Media**    | [`player`](./packages/player)       | As needed      | Range playback with selection and time-stretch                            |
|              | [`recorder`](./packages/recorder)   | As needed      | Microphone input and PCM take capture                                     |
|              | [`samples`](./packages/samples)     | Specialized    | Sample library import, storage and previews                               |
|              | [`pads`](./packages/pads)           | Specialized    | Pad bank with choke groups                                                |
| **Analysis** | [`analysis`](./packages/analysis)   | As needed      | Onsets, beats, key, chords, tags, loudness, pitch, and live meters        |

### 3 · App layer

| Package                         | Level       | What it gives you                                                            |
| ------------------------------- | ----------- | ---------------------------------------------------------------------------- |
| [`widgets`](./packages/widgets) | As needed   | Waveform, piano-roll and player views                                        |
| [`daw`](./packages/daw)         | Specialized | Audio/MIDI projects, the DAWproject format, a browser playback runtime       |
| [`mcp`](./packages/mcp)         | Specialized | Let an AI agent drive your audio page through MCP (imports no other package) |

### Beside core: bindings and tooling

| Package                                                                 | Level          | What it gives you                                |
| ----------------------------------------------------------------------- | -------------- | ------------------------------------------------ |
| [`react`](./packages/react)                                             | **Start here** | Hooks and an engine context                      |
| [`threejs`](./packages/threejs) · [`playcanvas`](./packages/playcanvas) | As needed      | Spatial audio that follows scene objects         |
| [`devtools`](./packages/devtools)                                       | Specialized    | Measure latency, tone levels and clicks in tests |

All packages use the `@audiorective/` scope and are released together under one version. [Installation](https://audiorective-showroom.vercel.app/docs/installation/) covers peer dependencies and environment requirements. [Architecture](https://audiorective-showroom.vercel.app/docs/architecture/#layers-and-dependency-direction) explains the layers.

## Examples

Each one uses only the public packages. The demos run on the [showroom site](https://audiorective-showroom.vercel.app/showroom). Each app's README says how to run it.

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
| [guitar-rig](./apps/guitar-rig)                                                             | A pedalboard, amp and cab on a live input                            | effects, recorder, analysis                  |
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
