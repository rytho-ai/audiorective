# @audiorective/pads

A headless bank of trigger pads with choke groups, such as an open hi-hat that a closed hi-hat cuts off. Use it for drum pads and one-shot instruments, where you bring your own UI.

## Install

Not on npm yet (`npm view @audiorective/pads` is a 404; only `core`, `clock`, `effects`, `react`, `threejs`, `playcanvas` and `devtools` are published). Use it from a checkout of the repository, where `pnpm install && pnpm --filter @audiorective/pads... build` builds it with the packages it needs. Once published, install it with:

```sh
npm install @audiorective/pads @audiorective/core
```

## Example

```ts
import { PadBank } from "@audiorective/pads";

// openHat and closedHat are sounds you loaded: an AudioBuffer or a sound factory
const instruments = new PadBank(context, [
  { id: "open-hat", sound: openHat, group: "hat" },
  { id: "closed-hat", sound: closedHat, group: "hat" },
]);
instruments.connect(context.destination);

const manual = instruments.trigger("open-hat"); // you own this voice
const queued = instruments.trigger("closed-hat", { when: context.currentTime + 0.2 });
queued?.stop(); // removes the hit and its future choke; manual keeps sounding
// Later: manual?.stop(); instruments.dispose();
```

## What's inside

- `PadBank`: pads that play a buffer or a sound factory, with `trigger` returning a stoppable voice.
- Choke groups: triggering one pad of a `group` stops the others.
- Per-pad routing (`routePad`) to your own nodes, and held pads with `loop` and `release`.

## Docs

- [Pads guide](https://audiorective-showroom.vercel.app/docs/pads/)

Part of [audiorective](https://github.com/audiorective/audiorective).
