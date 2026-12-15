# Audiorective

The wholestack audio primitives for the web.

Every Web Audio project ends up solving the same problems around the sound itself: state that the UI can follow, scheduling, routing, latency, rendering. Audiorective solves them once, as small independent packages, in the spirit of what JUCE gives native audio. The audio engine owns its state; React, three.js, PlayCanvas or a plain canvas observe and change it directly, with no second copy.

It also ships [agent skills](#agent-skills), so a coding agent builds on these packages instead of starting from scratch.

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

`engine.tone.params.volume.value = 0.3` changes the level, the same `.value` shape as a native `AudioParam`. The [Get Started guide](https://audiorective-showroom.vercel.app/docs/overview/) goes from here.

## Packages

Install only what you need; every package builds on `core`.

| Group                 | Package                                                                 | What it gives you                                                             |
| --------------------- | ----------------------------------------------------------------------- | ----------------------------------------------------------------------------- |
| **Foundation**        | [`core`](./packages/core)                                               | `Param`, `AudioProcessor`, engine, graph routing, playback, offline rendering |
|                       | [`react`](./packages/react)                                             | Hooks and an engine context                                                   |
|                       | [`threejs`](./packages/threejs) · [`playcanvas`](./packages/playcanvas) | Spatial audio that follows scene objects                                      |
| **Time & sequencing** | [`clock`](./packages/clock)                                             | Transport, tempo, look-ahead scheduling, rulers                               |
|                       | [`sequencer`](./packages/sequencer)                                     | Step sequencer with one-line pattern notation                                 |
|                       | [`launcher`](./packages/launcher)                                       | Clip launcher with quantised launches and scenes                              |
|                       | [`midi`](./packages/midi)                                               | MIDI note data, file parsing, browser MIDI recording                          |
| **Sound & DSP**       | [`synth`](./packages/synth)                                             | Oscillator, LFO, envelope, VCA and noise modules                              |
|                       | [`effects`](./packages/effects)                                         | Filters, delay, reverb, dynamics, pitch shift, channel strips, send buses     |
|                       | [`rack`](./packages/rack)                                               | A modular patch as plain JSON, kept live as a module graph                    |
|                       | [`host`](./packages/host)                                               | Host WebCLAP plug-ins in the browser                                          |
|                       | [`player`](./packages/player) · [`recorder`](./packages/recorder)       | Range playback with time-stretch · PCM take capture                           |
|                       | [`samples`](./packages/samples) · [`pads`](./packages/pads)             | Sample library and caching · pad bank with choke groups                       |
| **Analysis**          | [`analysis`](./packages/analysis)                                       | Onsets, beats, key, chords, tags, loudness, pitch, and live meters            |
| **App layer**         | [`widgets`](./packages/widgets)                                         | Waveform, piano-roll and player views                                         |
|                       | [`daw`](./packages/daw)                                                 | Audio/MIDI projects, the DAWproject format, a browser playback runtime        |
|                       | [`mcp`](./packages/mcp)                                                 | Let an AI agent drive your audio page through MCP                             |
| **Tooling**           | [`devtools`](./packages/devtools)                                       | Measure latency, tone levels and clicks in tests                              |

All packages are published under the `@audiorective/` scope and released together under one version. [Installation](https://audiorective-showroom.vercel.app/docs/installation/) covers peers and environment requirements.

## Examples

Each one is built only on the public packages. The showroom demos run on the [site](https://audiorective-showroom.vercel.app/showroom); each app's README says how to run it.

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

The skills' `references/` are the same files as [`docs/`](./docs), so the skills and the site never disagree. Their test sets live in [`evals/`](./evals).

## Links

- [Documentation and showroom](https://audiorective-showroom.vercel.app)
- [Packages on npm](https://www.npmjs.com/search?q=%40audiorective)
- [Changelog](./CHANGELOG.md)

## License

MIT
