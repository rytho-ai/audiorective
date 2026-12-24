# @audiorective/core

The base of audiorective. It holds the audio engine, the processors that own Web Audio nodes, and the state your UI reads. It also wires the audio graph, plays sounds and renders offline. Start here: almost every other package builds on it.

## Install

The 3.0 line is a prerelease on npm. Install every `@audiorective/*` package with the `next` tag, so they all have the same version:

```sh
npm install @audiorective/core@next
```

## Example

```ts
import { createEngine, Sampler } from "@audiorective/core";

const engine = createEngine((context) => {
  const buffer = context.createBuffer(1, context.sampleRate * 0.4, context.sampleRate);
  const samples = buffer.getChannelData(0);
  for (let i = 0; i < samples.length; i++) samples[i] = Math.sin((2 * Math.PI * 440 * i) / context.sampleRate);
  return { tone: new Sampler(context, { sound: buffer, volume: 0.15, release: 0.05 }) };
});
engine.core.defineGraph(() => [[engine.tone, engine.core.context.destination]]);

button.onclick = async () => {
  await engine.core.resume(); // from a user gesture
  engine.tone.trigger();
};
```

## What's inside

- `AudioProcessor`, `param`, `cell`, `computed`, `effect`: processors with reactive, schedulable state.
- `createEngine`, `defineGraph`, `defineModule` and jacks: engine setup and graph wiring with latency compensation.
- `Sampler`, `BufferPlayer`, `FilePlayer`, `Spatial`, `Meter`: ready-made sound playback, panning and metering.
- `renderOffline`, `encodeWav`, `resamplePCM`: offline rendering and PCM helpers.
- `/automation` (curves and transport-driven automation) and `/peaks` (waveform summaries).

## Docs

- [Core guide](https://audiorective.rytho.ai/docs/core/)
- [Automation](https://audiorective.rytho.ai/docs/automation/)
- [Authoring processors](https://audiorective.rytho.ai/docs/authoring-processors/)

Part of [audiorective](https://github.com/rytho-ai/audiorective).
