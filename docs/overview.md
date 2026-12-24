---
title: Get Started
---

Audiorective is a modular toolkit for Web Audio applications: instruments, sequencers, spatial scenes, visualizers, DAWs and audio tools.

Pick what you need. Most packages solve one problem and work on their own with `core`, so an app installs and loads only the packages it uses. Plain Web Audio nodes mix in freely.

The audio engine owns its state. Your interfaces read parameters, change values and call methods. React components and canvas or 3D views all control the same engine. None of them keeps its own copy of that state.

## Start with your coding agent

Paste this into Claude Code, Codex, Cursor or another coding agent, and replace the last line with what you want to build:

```text
Install the audiorective agent skills by running:
npx skills add rytho-ai/audiorective --skill '*' -y
Then read .agents/skills/audiorective/SKILL.md and follow it while you work.
Build: a 16-step drum machine with a React UI.
```

The skill tells the agent which packages to use and which mistakes to avoid. To write the code yourself, continue with the next section. [Use the agent skills](#use-the-agent-skills) covers other ways to install them.

## Play your first sound

Install core in a browser application:

```sh
npm install @audiorective/core@next
```

Add a button to your page:

```html
<button id="play">Play tone</button>
```

Run this TypeScript in the browser, after the button mounts. It generates a short tone, so you do not need an audio file.

```typescript
import { createEngine, Sampler } from "@audiorective/core";

const engine = createEngine((context) => {
  const buffer = context.createBuffer(1, context.sampleRate * 0.4, context.sampleRate);
  const samples = buffer.getChannelData(0);
  for (let i = 0; i < samples.length; i++) {
    samples[i] = Math.sin((2 * Math.PI * 440 * i) / context.sampleRate);
  }
  return { tone: new Sampler(context, { sound: buffer, volume: 0.15, release: 0.05 }) };
});

engine.core.defineGraph(() => [[engine.tone, engine.core.context.destination]]);

document.querySelector<HTMLButtonElement>("#play")!.onclick = async () => {
  await engine.core.resume();
  engine.tone.trigger();
};
```

The click starts the audio context. `Sampler` plays the buffer as a voice and fades it out over `release` when it is stopped. Change `engine.tone.params.volume.value` to adjust its level. When your application unmounts, call `engine.core.dispose()` to release the engine and its processors.

For Astro, Next.js, or another server-rendered framework, keep audio code behind a [client-only boundary](./client-boundary.md).

## Find what you need

Start with `core`. The table below points to the page for each job.

| I want to…                                         | Start with                                                                                                                                                       |
| -------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Play one-shots, loops or long tracks               | [Choosing Playback](./choosing-playback.md): `Sampler`, `BufferPlayer`, `FilePlayer` in [Core](./core.md); [Player](./player.md) for range playback and DJ decks |
| Write my own instrument or effect                  | [Authoring Processors](./authoring-processors.md)                                                                                                                |
| Route, compensate latency, render offline          | [Core](./core.md): `defineGraph`, `renderOffline`, `renderTimeline`                                                                                              |
| Keep time: transport, tempo, look-ahead scheduling | [Clock](./clock.md), then [Sequencer](./sequencer.md) or [Launcher](./launcher.md)                                                                               |
| Automate parameters                                | [Automation](./automation.md)                                                                                                                                    |
| Add effects, mixing and dynamics                   | [Effects](./effects.md)                                                                                                                                          |
| Build a synth or a modular patch                   | [Synth modules](./synth.md), [Modules](./modules.md), [Rack](./rack.md)                                                                                          |
| Bind the engine to a UI                            | [React](./react.md), [Three.js](./threejs.md), [PlayCanvas](./playcanvas.md), [PixiJS](./pixijs.md)                                                              |
| Show a waveform or piano roll                      | [Widgets](./widgets.md), [MIDI and Piano Roll](./midi.md)                                                                                                        |
| Analyze beats, key, chords, loudness or pitch      | [Analysis](./analysis.md)                                                                                                                                        |
| Record audio or MIDI                               | [Recorder](./recorder.md), [MIDI](./midi.md)                                                                                                                     |
| Build a DAW, or read and write `.dawproject` files | [DAW](./daw.md)                                                                                                                                                  |
| Let an AI agent drive my page                      | [MCP](./mcp.md)                                                                                                                                                  |
| Plan a whole app with several sources and UIs      | [Designing Audio Apps](./designing-audio-apps.md)                                                                                                                |

[Installation](./installation.md) lists every package by layer, with its peer dependencies and environment requirements.

Try a single technique in [Examples](/examples/), such as launching loops in [Clip Launcher](/showroom/launcher/). For a complete project, open [DAW Studio with a demo song](/showroom/apps/daw-studio/?project=demo) or search [Apps](/apps/) by package. Both galleries link to source code.

## Use the agent skills

The skills give your coding assistant API guidance and application patterns.

```sh
npx skills add rytho-ai/audiorective
```

For the Claude Code plugin:

```sh
/plugin marketplace add rytho-ai/audiorective
/plugin install audiorective@audiorective
```
