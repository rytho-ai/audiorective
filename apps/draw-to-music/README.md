# Draw to Music

Draw a score in crayon or ink. Choose **Play drawing** and watch the scan line cross each stroke. Draw a second line higher on the page, then erase part of it to hear a gap.

[Open Draw to Music](https://audiorective.rytho.ai/showroom/apps/draw-to-music/) · [Browse all apps](https://audiorective.rytho.ai/apps/)

![Painted mountains and a red sun on the musical canvas](../web/public/showroom/thumbs/app-draw-to-music.jpg)

## Built with Audiorective

All packages below use the `@audiorective/` scope.

| Packages  | Role in Draw to Music                             |
| --------- | ------------------------------------------------- |
| `clock`   | Move the scan line and time its notes.            |
| `core`    | Play the notes triggered by the moving scan line. |
| `effects` | Set the drawing’s output level with a channel.    |

## How it works

**Brush stroke → playhead crossing → pitch and timbre**

The scan line is the position of a `Clock`. In [`crossings`](./src/main.js), the app finds the strokes under it, for the sound and for the picture. The playhead reads height for pitch and brush type for the envelope and waveform. [tone](./src/stage.js) plays the resulting partials on the [Audiorective engine](./src/audio.js).

## Patterns to Explore

### Read a melody from a curve

The app interpolates stroke height where the scan line crosses a segment. Follow [the local tone helper](./src/stage.js) to see how a brush turns that pitch into an oscillator and gain envelope on the engine’s audio clock.

[Your own code on every step](../../docs/clock.md#run-your-own-code-on-every-step) · [`crossings()`](./src/main.js)

### Erase part of a phrase

The eraser tests points along the path between pointer events. It keeps the surviving pieces as separate strokes, so the scan can skip the erased space.

[Application state](../../docs/designing-audio-apps.md) · [`rub()`](./src/main.js)

### Keep a drawing stable during edits

A textured brush uses randomness to scatter marks. Seeding it from the stroke lets the canvas redraw after an edit without making every untouched crayon mark flicker.

[Application state](../../docs/designing-audio-apps.md) · [`paint()`](./src/main.js)

## Run locally

After installing dependencies, run these commands from the repository root.

```sh
pnpm -r build
pnpm --filter @audiorective/draw-to-music dev
```

[Open locally](http://127.0.0.1:5411/) · [Development and testing](./DEVELOPMENT.md)
