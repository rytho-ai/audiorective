---
title: Installation
---

Which `@audiorective/*` packages to install, what they pull in, and how to keep them in step with each other and with the agent skill.

## Packages

The packages stack in layers. A package imports only the layers below it. The capabilities in layer 2 never import each other, so installing one never loads another. [Architecture](./architecture.md#layers-and-dependency-direction) explains the layers.

Start with `core`, then add what your app needs.

**Install the 3.0 prerelease.** Every package in the table is on npm. This documentation and the agent skill describe 3.0, which is published under the `next` tag. Add `@next` to every `@audiorective/*` package, as the commands below do. Without the tag, `core`, `clock`, `effects`, `react`, `threejs`, `playcanvas` and `devtools` can install as 2.3.2, which lacks 3.0 APIs and puts two versions of `core` in one app.

| Package                               | Install when you need…                                                                                                                        | Peer dependency                  |
| ------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------- |
| **1 · Foundation**                    |                                                                                                                                               |                                  |
| `@audiorective/core`                  | Reactive audio state — `AudioProcessor`, `Param`, `Cell`, `createEngine`, `defineGraph`, the players                                          | —                                |
| **2 · Capabilities: time & notes**    |                                                                                                                                               |                                  |
| `@audiorective/clock`                 | Transport, tempo, look-ahead scheduling, rulers (sequencers, drum machines, loopers)                                                          | —                                |
| `@audiorective/sequencer`             | Headless `StepSequencer`: lanes of steps from one-line patterns                                                                               | —                                |
| `@audiorective/launcher`              | Headless `ClipLauncher`: tracks of clips on quantized boundaries                                                                              | —                                |
| `@audiorective/midi`                  | MIDI file parsing, shared note data, playback event projection and browser MIDI take recording                                                | —                                |
| `@audiorective/score`                 | Notation rules as pure functions: staff layout, keys, marks, repeats; `/musicxml` reads and writes MusicXML                                   | —                                |
| **2 · Capabilities: sound**           |                                                                                                                                               |                                  |
| `@audiorective/effects`               | DSP effects, channel strips, send buses, offline rendering of an effects chain                                                                | `signalsmith-stretch` (optional) |
| `@audiorective/synth`                 | Ready-made modules in the `MidiToCv` signal convention: `Vco`, `Lfo`, `Env`, `Vca`, `Noise`                                                   | —                                |
| `@audiorective/pads`                  | Headless `PadBank`: sample hits with choke groups                                                                                             | —                                |
| `@audiorective/rack`                  | A `Patch` as plain JSON and `createRack`, a live module graph kept equal to it; `/mcp` agent tools                                            | —                                |
| `@audiorective/host`                  | WebCLAP plug-in hosting through the `./webclap` entry                                                                                         | —                                |
| `@audiorective/plugin`                | Build an instrument for a browser or DAW as VST3, AU, CLAP or WebCLAP (experimental)                                                          | —                                |
| **2 · Capabilities: media**           |                                                                                                                                               |                                  |
| `@audiorective/player`                | Headless `WavePlayer`: range playback, selection, loading and offline stretch                                                                 | —                                |
| `@audiorective/recorder`              | Headless `AudioRecorder` and `MicrophoneInput`: AudioWorklet PCM take capture                                                                 | —                                |
| `@audiorective/samples`               | Headless `SampleLibrary`: imported sample storage and previews                                                                                | —                                |
| **2 · Capabilities: analysis**        |                                                                                                                                               |                                  |
| `@audiorective/analysis`              | Analysis by category: `Analyzer` socket, `catalog`, `/onsets` `/beats` `/key` `/chords` `/tags` `/loudness` `/pitch`, `/live`, `/dsp`         | `onnxruntime-web` (optional)     |
| **3 · App layer**                     |                                                                                                                                               |                                  |
| `@audiorective/widgets`               | Waveform/MIDI piano-roll display, range selection and audio audition without a UI framework                                                   | —                                |
| `@audiorective/daw`                   | Audio/MIDI project (`daw/project`), DAWproject codec (`daw/dawproject`), browser playback (`daw/runtime`), score data in a song (`daw/score`) | —                                |
| `@audiorective/mcp`                   | A Node MCP server that relays an agent's tool calls to your page, and the page side (`/page`) that serves them                                | —                                |
| **Beside core: bindings and tooling** |                                                                                                                                               |                                  |
| `@audiorective/react`                 | React hooks and an engine context                                                                                                             | `react` `^18 \|\| ^19`           |
| `@audiorective/threejs`               | Spatial audio that follows three.js objects                                                                                                   | `three` `>=0.150.0`              |
| `@audiorective/playcanvas`            | A shared `AudioContext` and spatial sound bound to PlayCanvas entity transforms                                                               | `playcanvas` `>=2.18.1`          |
| `@audiorective/devtools`              | Latency, exact levels and clicks (dev dependency for tests)                                                                                   | —                                |

Every package except `mcp` depends on `@audiorective/core`; installing any of them installs core. `core` brings `alien-signals` (the reactive primitive) and `immer` (for `Cell.update`) along with it — you do not install those yourself unless you call `signal`/`computed`/`effect` from `alien-signals` directly in your own code.

## Optional peer dependencies

`@audiorective/effects` lists `signalsmith-stretch` as an optional peer. Install it (`npm i signalsmith-stretch`) only when you construct `PitchShift` with `engine: "stretch"`; it is loaded lazily at that point. Without it, every other effect and the granular pitch engine work, and the stretch engine rejects `ready` with an install hint.

`@audiorective/analysis` lists `onnxruntime-web` as an optional peer. Install it only to run a model-backed analyzer; your app imports it and passes it in, so the root, `/dsp`, `/loudness` and the catalogs never load it. See [Analysis](./analysis.md).

## Install

Pick the packages for your stack. A React synth:

```sh
npm install @audiorective/core@next @audiorective/react@next
# pnpm add …  /  yarn add …  work the same way
```

A React drum machine with effects:

```sh
npm install @audiorective/core@next @audiorective/clock@next @audiorective/effects@next @audiorective/react@next
```

Spatial audio in a three.js scene, no React:

```sh
npm install @audiorective/core@next @audiorective/threejs@next
```

Browser waveform display and selection:

```sh
npm install @audiorective/widgets@next
```

Use `@audiorective/widgets` for the complete selector or `@audiorective/widgets/waveform` for audio-independent rendering and plugins. See [Widgets](./widgets.md). For MIDI parsing/shared note state use `@audiorective/midi`; for browser recording use `@audiorective/midi/web`; for audio-independent piano-roll rendering use `@audiorective/widgets/piano-roll`. See [MIDI and Piano Roll](./midi.md). Check the [changelog](https://github.com/rytho-ai/audiorective/blob/main/CHANGELOG.md) against the installed package: APIs listed under Unreleased require a repository build or packed artifact until a release includes them.

The headless capabilities are one package each (`@audiorective/player`, `recorder`, `samples`, `pads`, `analysis`, `sequencer`, `launcher`), and each depends only on core. A drum machine needs only `clock`, `sequencer`, `pads` and `core`. See [Architecture](./architecture.md) and the [shared contracts](./core-engine.md#shared-contracts).

For a small persistent audio/MIDI arrangement, install `@audiorective/daw@next` and see [DAW project, runtime and DAWproject](./daw.md). `@audiorective/daw/project` and `@audiorective/daw/dawproject` work in Node.js without an AudioContext; the browser `Workspace` in `@audiorective/daw/runtime` borrows one from the app and uses `@audiorective/host` for WebCLAP devices. See [WebCLAP host](./host.md) for serving its worklet and bundle assets.

Latency tests for your own processors:

```sh
npm install -D @audiorective/devtools@next
```

Install the framework peer (`react`, `three`, `playcanvas`) yourself if the project doesn't have it already; the binding packages don't bundle it.

## Keep versions aligned

All `@audiorective/*` packages are released together under one version number. Install and upgrade them as a set so their internal types agree:

```sh
npm install @audiorective/core@next @audiorective/clock@next @audiorective/react@next
```

To see what is actually installed (the resolved version, not the range in `package.json`):

```sh
node -p "require('@audiorective/core/package.json').version"
```

Compare that against `CHANGELOG.md` when an API described in the docs is missing or has a different shape — the package is probably older than the docs. Upgrade rather than reimplementing the missing API.

## Environment requirements

- **A browser with the Web Audio API.** `createEngine` constructs a real `AudioContext` eagerly. There is no server-side mode; in Next.js, Remix, or Astro, mount the audio subtree behind a client-only boundary. See [Server-rendered Frameworks](./client-boundary.md).
- **TypeScript 5.4 or later.** The published type declarations use `NoInfer`.
- **TypeScript projects need the DOM lib** (`"lib": ["DOM", …]` in `tsconfig.json`) so `AudioContext`, `GainNode`, and `AudioParam` types resolve. Most front-end templates already have it.
- **Node.js and jsdom** have no `AudioContext`. Headless tests run in a real browser (the packages themselves use vitest browser mode), or pass a context you construct or mock: `createEngine(setup, { context })`.
- **AudioWorklet-backed effects** (`Compressor`, `Limiter`, `PitchShift` with the `stretch` engine) load their worklet module from a Blob URL at first construction, so they need no bundler configuration or copied assets. They throw `WorkletUnavailableError` on a context without `audioWorklet`.

## One reactive graph, one copy of `alien-signals`

An `effect()` from one copy of `alien-signals` cannot track a signal created by another, so a duplicated copy makes the UI silently stop updating with no error thrown. This happens with linked or vendored packages and with lockfiles that failed to dedupe. Check with `npm ls alien-signals` (or `pnpm why alien-signals`); if two versions appear, deduplicate or alias the package in your bundler — alias the entry file, not the directory, since the package is exports-only.

## Don't reach for a second audio framework

audiorective covers state, scheduling, effects, and framework bindings. Adding Tone.js alongside it for effects or transport puts two schedulers and two `AudioContext` owners in one app; use `@audiorective/effects` and `@audiorective/clock` instead. Plain Web Audio nodes are always fine to mix in — a processor is just a class that owns them.

## The agent skill

The skill in `skills/` installs separately from the npm packages:

```sh
npx skills add rytho-ai/audiorective
```

or as a Claude Code plugin from the [Audiorective marketplace](https://github.com/rytho-ai/audiorective/blob/main/.claude-plugin/marketplace.json). Because the two install through different channels they can drift; the skill's own "Version mismatches" section explains how to detect that from inside a session.
