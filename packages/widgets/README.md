# @audiorective/widgets

Framework-independent browser widgets: player controls, waveform selection, piano roll, step grid, mixer parts and arrangement clip gestures. Use it when you want ready UI for audiorective players and projects without adopting a UI framework.

## Install

Not on npm yet (`npm view @audiorective/widgets` is a 404; only `core`, `clock`, `effects`, `react`, `threejs`, `playcanvas` and `devtools` are published). Use it from a checkout of the repository, where `pnpm install && pnpm --filter @audiorective/widgets... build` builds it with the packages it needs. Once published, install it with:

```sh
npm install @audiorective/widgets @audiorective/core
```

## Example

```ts
import { FilePlayer } from "@audiorective/core";
import { fromFilePlayer, mountPlayer } from "@audiorective/widgets/player";

const context = new AudioContext();
const player = new FilePlayer(context, { src: "/music/track.mp3" });
player.output.connect(context.destination);
const controls = mountPlayer(document.querySelector<HTMLElement>("#player")!, {
  player: fromFilePlayer(player),
});
// controls.dispose() removes this view; playback and the caller-owned player continue.
```

## What's inside

- `/player`: `mountPlayer` with adapters for `FilePlayer`, `WavePlayer` and `BufferPlayer`.
- `/waveform` and the root's `mountWaveformSelector`: waveform display and range selection.
- `/piano-roll`: `mountPianoRoll` for MIDI clips.
- `/clip` and `/arrangement`: clip move and trim gestures, timeline zoom and a bar ruler.
- The root also holds the step grid, mixer, pad grid, clip grid, automation lanes and the clip envelope editor.

## Docs

- [Widgets guide](https://audiorective-showroom.vercel.app/docs/widgets/)
- [Widgets: advanced](https://audiorective-showroom.vercel.app/docs/widgets-advanced/)

Part of [audiorective](https://github.com/audiorective/audiorective).
