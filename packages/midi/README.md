# @audiorective/midi

MIDI notes that play in time with a clock: an editable note clip, plus recording and live play from Web MIDI keyboards. Use it to play, edit or record notes into any instrument.

## Install

Not on npm yet (`npm view @audiorective/midi` is a 404; only `core`, `clock`, `effects`, `react`, `threejs`, `playcanvas` and `devtools` are published). Use it from a checkout of the repository, where `pnpm install && pnpm --filter @audiorective/midi... build` builds it with the packages it needs. Once published, install it with:

```sh
npm install @audiorective/midi @audiorective/clock @audiorective/core
```

## Example

```ts
import { Sampler } from "@audiorective/core";
import { Clock } from "@audiorective/clock";
import { MidiClip } from "@audiorective/midi";

const context = new AudioContext();
const sampler = new Sampler(context, { sound: "C4" });
sampler.output.connect(context.destination);

const clip = new MidiClip(
  [
    { pitch: 60, velocity: 0.8, start: 0, duration: 1 },
    { pitch: 64, velocity: 0.8, start: 1, duration: 1 },
    { pitch: 67, velocity: 0.8, start: 2, duration: 2 },
  ],
  { instrument: sampler, loop: true, length: "1m" },
);
const clock = new Clock({ context });
clock.attach(clip);
clock.start();
clip.edit((notes) => {
  notes[0].pitch = 62; // edit while it plays
});
```

## What's inside

- `MidiClip`: the note model and a clock scheduler (`clock.attach(clip)`); the root entry needs no DOM or Web Audio.
- `parseMidi`, `writeMidi`, `midiGrid` and `compileMidiPlaybackEvents`: standard MIDI files, grids and playback events.
- `/web`: `MidiRecorder` (record a take), `MidiKeyboard` (play every Web MIDI input live) and `MidiToCv` (notes as control signals).

## Docs

- [MIDI and piano roll guide](https://audiorective-showroom.vercel.app/docs/midi/)

Part of [audiorective](https://github.com/audiorective/audiorective).
