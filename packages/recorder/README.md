# @audiorective/recorder

Headless audio take capture: record a microphone or any connected node into PCM and get back exact sample positions. Reach for it for voice-over, overdub and punch-in recording; you keep control of permission, monitoring and where a take lands.

## Install

```sh
npm install @audiorective/recorder @audiorective/core
```

## Example

```ts
import { AudioRecorder, MicrophoneInput } from "@audiorective/recorder";

const context = new AudioContext();
const mic = await MicrophoneInput.open(context); // from a click: asks for permission now
const recorder = new AudioRecorder(context, { channels: 1 });
mic.connect(recorder);
await context.resume();

const recording = recorder.record(); // settles when the take ends
// Later, from the stop control:
const take = await recorder.stop(); // the same take `recording` resolves with
// take.channels and take.sampleRate are ready for the clip owner.

mic.dispose(); // releases the device
recorder.dispose();
```

## What's inside

- `AudioRecorder`: captures takes through an `AudioWorklet` and returns channels, sample rate and start/end frames.
- `MicrophoneInput`: opens `getUserMedia` and connects it as a recorder source.
- `overdub` and `punch`: helpers for recording over existing material and punching in a range.

## Docs

- [Recorder guide](https://audiorective-showroom.vercel.app/docs/recorder/)

Part of [audiorective](https://github.com/audiorective/audiorective).
