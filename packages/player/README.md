# @audiorective/player

Headless range playback: load audio, select a range, then audition, loop and seek it. Use it for sample editors and loop browsers, alone or behind the waveform widgets.

## Install

Not on npm yet (`npm view @audiorective/player` is a 404; only `core`, `clock`, `effects`, `react`, `threejs`, `playcanvas` and `devtools` are published). Use it from a checkout of the repository, where `pnpm install && pnpm --filter @audiorective/player... build` builds it with the packages it needs. Once published, install it with:

```sh
npm install @audiorective/player @audiorective/core
npm install signalsmith-stretch   # optional peer, for LivePlayer keylock and the default TimeStretch
```

## Example

```ts
import { WavePlayer } from "@audiorective/player";

const context = new AudioContext();
const player = new WavePlayer(context);
player.output.connect(context.destination);

try {
  await player.load("/audio/loop.wav");
  if (player.duration >= 2) player.setSelection({ start: 1, end: 2 });
} catch (error) {
  console.error(player.cells.error.value, error);
}

// From a user gesture:
// await player.audition(); // loop the selection
// player.pause();
// player.dispose(); // leaves context open
```

## What's inside

- `WavePlayer`: loads and decodes audio, selects ranges, plays, seeks and loops, with load progress in `player.cells`.
- Offline stretch: pass a processor such as `TimeStretch` from `@audiorective/effects/time-stretch` and call `setStretch(ratio)`.
- `LivePlayer`: a live seekable player with rate scheduling, keylock and scratch.
- `clock.attach(player)` starts playback on a bar line with `play({ quantize: "1m" })`.

## Docs

- [Player guide](https://audiorective-showroom.vercel.app/docs/player/)
- [Choosing playback](https://audiorective-showroom.vercel.app/docs/choosing-playback/)

Part of [audiorective](https://github.com/audiorective/audiorective).
