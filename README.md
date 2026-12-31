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
npx skills add rytho-ai/audiorective --skill '*' -y
Then read .agents/skills/audiorective/SKILL.md and follow it while you work.
Build: a 16-step drum machine with a React UI.
```

The skill tells the agent which packages to use and which mistakes to avoid. To write the code yourself, start with the quick start below.

## Quick start

```sh
npm install @audiorective/core@next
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

`engine.tone.params.volume.value = 0.3` changes the level. It works like `.value` on a native `AudioParam`. The [Get Started guide](https://audiorective.rytho.ai/docs/overview/) continues from here.

## Plugin

Write your instrument once. Play it in the browser or in your DAW with the same sound and interface.

![Mochi playing the same notes in the browser and as an AU plugin in REAPER](./assets/plugin/mochi-browser-au.gif)

[Mochi](./apps/mochi) uses a single TypeScript definition for both versions. With [`@audiorective/plugin`](./packages/plugin), you can build **VST3, AU and CLAP** plugins for DAWs and **WebCLAP** plugins for the browser.

After [setting up GitHub Actions](./docs/plugin.md#build-both-installers), run one command on either platform to build unsigned installers for macOS and Windows.

```sh
audiorective-plugin build plugin.ts --installer --target all
```

[Plugin guide](./docs/plugin.md) · [View Mochi source](./apps/mochi/src/plugin.ts)

Experimental. Install with `npm install @audiorective/plugin@next`.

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

| Area             | Package                             | What it gives you                                           | Use it for                                |
| ---------------- | ----------------------------------- | ----------------------------------------------------------- | ----------------------------------------- |
| **Time & notes** | [`clock`](./packages/clock)         | Transport, tempo, look-ahead scheduling, rulers             | Apps with tempo, beats or a play button   |
|                  | [`sequencer`](./packages/sequencer) | Step sequencer with one-line pattern notation               | Drum machines and step grids              |
|                  | [`launcher`](./packages/launcher)   | Clip launcher with quantized launches and scenes            | Live, loop-based performance              |
|                  | [`midi`](./packages/midi)           | MIDI note data, file parsing, browser MIDI recording        | Apps that play, edit or record notes      |
|                  | [`score`](./packages/score)         | Staff, numbered and drum notation, marks, repeats, MusicXML | Notation editors and score readers        |
| **Sound**        | [`effects`](./packages/effects)     | Filters, delay, reverb, dynamics, pitch shift, mixing       | Apps that process or mix sound            |
|                  | [`synth`](./packages/synth)         | Oscillator, LFO, envelope, VCA and noise modules            | Synthesizers built from parts             |
|                  | [`pads`](./packages/pads)           | Pad bank with choke groups                                  | Drum pads and one-shot instruments        |
|                  | [`rack`](./packages/rack)           | A modular patch as plain JSON, kept live as a module graph  | Patching that users or agents can edit    |
|                  | [`host`](./packages/host)           | Host WebCLAP plug-ins in the browser                        | Running third-party plug-ins              |
|                  | [`plugin`](./packages/plugin)       | Build an instrument as VST3, AU, CLAP and WebCLAP           | Playing your instrument inside a DAW      |
| **Media**        | [`player`](./packages/player)       | Range playback with selection and time-stretch              | Sample editors and loop browsers          |
|                  | [`recorder`](./packages/recorder)   | Microphone input and PCM take capture                       | Recording a voice, an instrument or a mix |
|                  | [`samples`](./packages/samples)     | Sample library import, storage and previews                 | Apps where users bring their own audio    |
| **Analysis**     | [`analysis`](./packages/analysis)   | Onsets, beats, key, chords, tags, loudness, pitch, meters   | Beat or key detection, tuners and meters  |

### 3 · App layer

| Package                         | What it gives you                                                                                          | Use it for                                |
| ------------------------------- | ---------------------------------------------------------------------------------------------------------- | ----------------------------------------- |
| [`widgets`](./packages/widgets) | Waveform, piano-roll and player views                                                                      | Ready-made audio UI without a framework   |
| [`daw`](./packages/daw)         | Audio/MIDI projects, the DAWproject format, a browser playback runtime, score data in a song (`daw/score`) | DAW-style editors and `.dawproject` files |
| [`mcp`](./packages/mcp)         | An MCP bridge between an AI agent and your page                                                            | Letting an agent control your app         |

### Beside core: bindings and tooling

| Package                                                                 | What it gives you                                | Use it for                      |
| ----------------------------------------------------------------------- | ------------------------------------------------ | ------------------------------- |
| [`react`](./packages/react)                                             | Hooks and an engine context                      | A React UI                      |
| [`threejs`](./packages/threejs) · [`playcanvas`](./packages/playcanvas) | Spatial audio that follows scene objects         | 3D scenes with positional sound |
| [`devtools`](./packages/devtools)                                       | Measure latency, tone levels and clicks in tests | Testing your own processors     |

All packages use the `@audiorective/` scope and are released together under one version. [Installation](https://audiorective.rytho.ai/docs/installation/) covers peer dependencies and environment requirements. [Architecture](https://audiorective.rytho.ai/docs/architecture/#layers-and-dependency-direction) explains the layers.

## Examples

[Try the examples](https://audiorective.rytho.ai/examples/) to explore one technique at a time. Each example links to its source.

| Example                                                  | What it shows                                          | Main packages                    |
| -------------------------------------------------------- | ------------------------------------------------------ | -------------------------------- |
| [One Engine, Four Faces](./apps/web/src/demos/faces)     | Edit one running beat in four interfaces               | clock, sequencer, pads           |
| [MIDI Piano Roll](./apps/web/src/demos/midi)             | Record and edit a looping MIDI performance             | midi, widgets                    |
| [Chop Sampler](./apps/web/src/demos/waveform)            | Slice a loop and play the pieces on pads               | widgets, player, pads            |
| [Step Sequencer](./apps/web/src/demos/sequencer)         | Program a 16-step beat and test latency compensation   | clock, core, react               |
| [Clip Launcher](./apps/web/src/demos/launcher)           | Launch clips and scenes on the beat                    | launcher, clock, sequencer, core |
| [FX Pedalboard](./apps/web/src/demos/fx-chain)           | Reorder effects and export a WAV offline               | effects, core, react             |
| [Music Analysis](./apps/web/src/demos/analysis)          | Follow beats, chords and a spectrogram during playback | analysis, player, core           |
| [XY Synth](./apps/web/src/demos/pixi)                    | Play a polyphonic synth over a live spectrum in PixiJS | core, analysis                   |
| [Livehouse PA Simulator](./apps/web/src/demos/livehouse) | Walk through a 3D club and mix six spatial sources     | core, react, playcanvas          |

## Apps

[Browse playable apps](https://audiorective.rytho.ai/apps/) by activity (Instruments, Studio, Sound Art or Games & Worlds) or search by package. Each project runs independently and uses the public packages.

| App                                             | What to try                                                          | Main packages                                |
| ----------------------------------------------- | -------------------------------------------------------------------- | -------------------------------------------- |
| [DAW Studio](./apps/daw-studio)                 | Arrange a demo song or launch clips in Session view                  | daw, launcher, recorder, rack, host, widgets |
| [Staffroom](./apps/staffroom)                   | Write, play and download a score; an agent can join                  | score, daw, clock, mcp                       |
| [DJ Booth](./apps/dj-booth)                     | Mix two starter tracks on the ARC-2 controller                       | player, analysis, effects                    |
| [Skiff Rack](./apps/skiff-rack)                 | A modular synth                                                      | rack, synth, clock                           |
| [Slab Sampler](./apps/slab-sampler)             | A performance sampler with skip-back capture                         | pads, clock, recorder, effects               |
| [Earshot Gallery](./apps/earshot-gallery)       | A walkable gallery with spatial audio                                | core, threejs, react                         |
| [Draw to Music](./apps/draw-to-music)           | Paint and erase a score                                              | core, clock, effects                         |
| [Sound Clay](./apps/sound-clay)                 | Shape and fire playable pottery                                      | core, effects, threejs                       |
| [Singing Garden](./apps/singing-garden)         | Arrange a spatial choir                                              | core, clock, effects, threejs                |
| [Brass Rain](./apps/brass-rain)                 | Conduct a suspended percussion sculpture                             | core, effects, threejs                       |
| [Music Pinball](./apps/music-pinball)           | Build and play a musical pinball board                               | core, clock                                  |
| [Light Table](./apps/light-table)               | Patch a tabletop instrument                                          | core                                         |
| [No-Input Mixer](./apps/no-input-mixer)         | Explore a mixer feedback loop                                        | core                                         |
| [PLUCK](./apps/pluck)                           | Bend pitch and scratch a song with a glass tube                      | core, player, effects, synth                 |
| [Tape Decay](./apps/tape-decay)                 | Age and compare tape loops                                           | core, effects                                |
| [Glass Piano](./apps/glass-piano)               | Play a modeled grand piano with three hammer tones                   | core, clock, threejs                         |
| [Glass Trumpet](./apps/glass-trumpet)           | Combine breath and valve fingering                                   | core, clock, threejs, effects                |
| [Glass Singer](./apps/glass-singer)             | Let a computed man and woman sing a duet                             | core, clock, midi, effects, threejs, mcp     |
| [Glass Drum](./apps/glass-drum)                 | Strike a modelled drum kit or watch it played                        | core, clock, midi, effects, threejs, mcp     |
| [Glass Bass](./apps/glass-bass)                 | Pluck, fret and slide on four modelled strings                       | core, clock, midi, effects, threejs, mcp     |
| [Sound Loom](./apps/sound-loom)                 | Scratch a song and knit a pattern                                    | core, clock, effects                         |
| [Glassblower](./apps/glassblower)               | Shape glass and tune it with water                                   | core, effects, threejs                       |
| [Sonic Kaleidoscope](./apps/sonic-kaleidoscope) | Compose with mirrored sound fragments                                | core, clock, effects                         |
| [Guitar Studio](./apps/guitar-studio)           | Playable guitar, pedals, amp, microphone and live input              | effects, recorder, analysis, clock           |
| [Rhythm Game](./apps/rhythm-game)               | A rhythm game with latency calibration                               | clock, midi, sequencer                       |
| [Auto Pitch](./apps/auto-pitch)                 | Live pitch correction of a voice                                     | analysis, effects, recorder                  |
| [Mochi](./apps/mochi)                           | A rabbit that sings your sounds back in grains, also as a DAW plugin | plugin, synth, midi                          |
| [Mochi Color](./apps/mochi-color)               | Squeeze a tape rabbit for warmth and pitch drift                     | core, recorder                               |
| [Mochi Play](./apps/mochi-play)                 | Pull an ear to slow a loop, freeze it or play it in reverse          | core, recorder                               |
| [Draw Synth](./apps/draw-synth)                 | A synth whose wave and harmonics you draw                            | synth, midi, clock                           |

## Agent skills

Two skills follow the [Agent Skills specification](https://agentskills.io/specification):

- [`audiorective`](./skills/audiorective): build audio apps with the packages.
- [`audio-processor-authoring`](./skills/audio-processor-authoring): write or review your own `AudioProcessor`.

Install them into any compatible agent (Claude Code, Cursor, OpenCode, Cline, …) with the [skills CLI](https://github.com/vercel-labs/skills):

```sh
npx skills add rytho-ai/audiorective
```

Or as a [Claude Code plugin](https://code.claude.com/docs/en/discover-plugins):

```sh
/plugin marketplace add rytho-ai/audiorective
/plugin install audiorective@audiorective
```

The skills' `references/` are the same files as [`docs/`](./docs), so the skills and the site say the same thing. Their test sets live in [`evals/`](./evals).

## Contributing

[Contributing to Audiorective](./CONTRIBUTING.md) explains how to report a bug, share a demo or submit a change, on your own or with an agent.

## Links

- [Documentation, examples and apps](https://audiorective.rytho.ai)
- [Packages on npm](https://www.npmjs.com/search?q=%40audiorective)
- [Changelog](./CHANGELOG.md)

## License

MIT
