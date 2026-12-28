# PLUCK

Pull the glass tube to bend pitch. Drag sideways to scratch.

Pull up to speed up, pull down to slow down and release to bounce back. Hold still to pause, then drag left to rewind or right to play forward. Choose one of five liquids to change the sound. Drag an audio file onto the page or choose **Tracks → Open your own song**.

[Open PLUCK](https://audiorective.rytho.ai/showroom/apps/pluck/) · [Browse all apps](https://audiorective.rytho.ai/apps/)

![PLUCK with a waveform flowing through a bent glass tube and five liquid controls](../web/public/showroom/thumbs/app-pluck.jpg)

## Built with Audiorective

| Package   | Role in PLUCK                                                  |
| --------- | -------------------------------------------------------------- |
| `core`    | Own the audio graph and decode bundled tracks.                 |
| `player`  | Loop a recording, change speed and scratch in both directions. |
| `effects` | Filter, echo, distort and crossfade the five liquids.          |
| `synth`   | Modulate delay time with sine waves.                           |

## How it works

[The player](./src/main.js) feeds [five effects paths](./src/fx.js). The selected path fades in while the others fade out. The song's amplitude forms the surface of the liquid. A spring simulation moves the tube, and the player supplies the position of the bright line.

## Patterns to Explore

### Scratch and bend one playhead

[Gesture handling](./src/scratch.js) turns horizontal travel into a target time. Each frame calls `LivePlayer.scrub` with the rate needed to approach it. A vertical pull bends the rate, and release returns to normal playback with `scrub(null)`.

[Player guide](../../docs/player.md) · [Scratch controller](./src/scratch.js)

### Change liquid without restarting playback

[The effects graph](./src/fx.js) connects two slow oscillators to delay times after the effects are ready. The short modulated delay makes Honey wobble. Plasma uses longer echoes.

[Effects guide](../../docs/effects.md) · [Material routing](./src/fx.js)

## Run locally

From the repository root after installing dependencies:

```sh
pnpm --filter '@audiorective/pluck^...' build
pnpm --filter @audiorective/pluck dev
pnpm --filter @audiorective/pluck test
```

[Open locally](http://127.0.0.1:5441/). Press H for instructions. Switch between English and Traditional Chinese in the guide or toolbar.

Bundled tracks start at a vocal phrase each time you select them. The full recording remains available for scratching and looping. Your own files start at 0:00.

Development opens at 0:28 in Sample This and uses all eleven local [DJ Booth excerpts](../dj-booth/public/album/NOTICE.md). The standard build opens Stems Groove at 1:11. Only use `VITE_PLUCK_ALBUM=1` for a private preview or a distribution authorized for these recordings. Local uploads stay in the browser.
