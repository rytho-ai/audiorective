# PLUCK

Pull up to raise the pitch, drag left to play backward and let go to bounce back. Scratch back and forth quickly to spring a leak. Choose a droplet for a different sound or drag an audio file onto the page. You can also choose **Tracks → Open your own song**.

[Open PLUCK](https://audiorective.rytho.ai/showroom/apps/pluck/) · [Browse all apps](https://audiorective.rytho.ai/apps/)

![A pixel face inside a bent tube filled with a song](../web/public/showroom/thumbs/app-pluck.jpg)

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

### Distinguish scratches from pointer jitter

[The leak detector](./src/spray.js) counts substantial strokes in alternating directions. Three quick strokes start a short spray. The liquid refills while the recording keeps playing.

[Player guide](../../docs/player.md) · [Stroke detection](./src/spray.js)

## Run locally

From the repository root after installing dependencies:

```sh
pnpm --filter '@audiorective/pluck^...' build
pnpm --filter @audiorective/pluck dev
pnpm --filter @audiorective/pluck test
```

[Open locally](http://127.0.0.1:5441/). Press H for instructions. Switch between English and Traditional Chinese in the guide or toolbar.

Development opens on Sample This and uses the first ten local [DJ Booth excerpts](../dj-booth/public/album/NOTICE.md). The standard build ships Stems Groove instead. Only use `VITE_PLUCK_ALBUM=1` for a private preview or a distribution authorized for these recordings. Local uploads stay in the browser.
