# @audiorective/launcher

A headless clip launcher in the style of Ableton's session view: tracks of clips launched on bar or beat boundaries of a `Clock`. Use it for live, loop-based performance, where you bring your own UI.

## Install

Not on npm yet (`npm view @audiorective/launcher` is a 404; only `core`, `clock`, `effects`, `react`, `threejs`, `playcanvas` and `devtools` are published). Use it from a checkout of the repository, where `pnpm install && pnpm --filter @audiorective/launcher... build` builds it with the packages it needs. Once published, install it with:

```sh
npm install @audiorective/launcher @audiorective/clock @audiorective/core
```

## Example

```ts
import { Clock } from "@audiorective/clock";
import { ClipLauncher } from "@audiorective/launcher";

const launcher = new ClipLauncher(
  { drums: [drumsA, drumsB], bass: [bassA, null, bassC] }, // audio buffers; null leaves a slot empty
  { context, quantize: "1m" },
);
const clock = new Clock({ context, bpm: 120 });
clock.attach(launcher);
clock.play(); // from a user gesture

launcher.tracks.drums.clips[0]?.launch(); // starts on the next bar
launcher.launchScene(1); // clips[1] of every track on one shared boundary
launcher.stopAll();
```

## What's inside

- `ClipLauncher`: tracks of clips (audio buffers, source factories or step-sequencer patterns) attached to a `Clock`.
- `Track`, `Clip` and `Scene`: launch, stop and configure (`quantize`, `loop`, `gainDb`, `pitch`) per clip, track or scene.
- `ClipEvent`: what a clip reports as it starts and stops, for driving your UI.

## Docs

- [Launcher guide](https://audiorective-showroom.vercel.app/docs/launcher/)
- [Launcher: advanced](https://audiorective-showroom.vercel.app/docs/launcher-advanced/)

Part of [audiorective](https://github.com/audiorective/audiorective).
