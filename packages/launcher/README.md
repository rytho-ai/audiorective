# @audiorective/launcher

A headless clip launcher in the style of Ableton's session view: tracks of clips launched on bar or beat boundaries of a `Clock`. Use it for live, loop-based performance, where you bring your own UI.

## Install

The 3.0 line is a prerelease on npm. Install every `@audiorective/*` package with the `next` tag, so they all have the same version:

```sh
npm install @audiorective/launcher@next @audiorective/clock@next @audiorective/core@next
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

- `ClipLauncher`: tracks of clips (audio buffers, source factories or step-sequencer patterns) attached to a `Clock`. Tracks and scenes can be added and removed while it plays.
- `Track`, `Clip` and `Scene`: launch, stop and configure (`quantize`, `loop`, `gainDb`, `pitch`) per clip, track or scene.
- `ClipEvent`: what a clip reports as it starts and stops, for driving your UI.

## Docs

- [Launcher guide](https://audiorective.rytho.ai/docs/launcher/)
- [Launcher: advanced](https://audiorective.rytho.ai/docs/launcher-advanced/)

Part of [audiorective](https://github.com/rytho-ai/audiorective).
