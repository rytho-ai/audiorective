# DJ Booth

Mix two tracks in your browser with the ARC-2 controller. Start **Low Tide** on deck A (120 BPM). Press **Sync** on deck B, start **Neon Relay** (126 BPM), then slide the crossfader toward B to hear the transition.

[Open ARC-2](https://audiorective-showroom.vercel.app/showroom/apps/dj-booth/?controller) · [Open the mixer](https://audiorective-showroom.vercel.app/showroom/apps/dj-booth/) · [Browse all apps](https://audiorective-showroom.vercel.app/apps/)

![ARC-2 with two jog wheels, stacked waveforms and a central mixer](../web/public/showroom/thumbs/app-dj-booth.jpg)

## Built with Audiorective

All packages below use the `@audiorective/` scope.

| Packages         | Role in DJ Booth                                                                            |
| ---------------- | ------------------------------------------------------------------------------------------- |
| `core`, `player` | Run both decks on one audio clock and control playback speed, pitch, loops, and scratching. |
| `analysis`       | Find beats, key, chords, and loudness in imported tracks.                                   |
| `effects`        | Shape each deck with EQ and filters, mix in delay and reverb, and limit the master output.  |
| `recorder`       | Capture the master mix as the set plays.                                                    |
| `midi`, `mcp`    | Map hardware controls to commands and let agents operate the decks.                         |

## How it works

**Deck → EQ and filter → split before the fader**

Read [Strip](./src/engine/strip.ts) first. It connects the same pre-fader node to two paths. Follow both in [createDjEngine](./src/engine/engine.ts) and [createPhones](./src/engine/phones.ts).

    pre ┬→ Channel → crossfader → master Channel → Limiter → speakers
        └→ cueSend → cue sum → cue level → media stream → headphones

Use `createEngine` and `defineGraph` from `@audiorective/core` with `Channel` from `@audiorective/effects` for the mixer. The app creates the branch upstream of `Channel`. Changing crossfader gain leaves the cue audible. The browser selects the device with `setSinkId` on the headphone element alone.

## Patterns to Explore

### Line up the downbeats

Two tracks can run at the same tempo while the kick drums land a beat apart. In phase sync mode, DJ Booth uses each track’s beat grid to find its position in the bar, then moves the following deck by the shortest distance that aligns them.

[`syncPress()`](./src/core/app.ts) · [`DeckCtl.alignTo()`](./src/state/deckctl.ts) · [Beat grid](../../docs/analysis-music.md#beat-grid)

### Scratch at the speed of your hand

Drag a jog wheel backward to reverse the sound. ARC-2 calculates playback speed from the angle traveled and the time between pointer events. Using event timestamps keeps the wheel responsive when events arrive in batches. Scratch speed tops out at 3.5× in either direction.

[`jog()`](./src/features/arc/controller.ts) · [LivePlayer scratching](../../docs/player.md#scratch)

### Show what the EQ controls

In Frequency mode, the blue layer shows the bass that the LOW knob can cut. DJ Booth uses the same three-band filter design to analyze the waveform and to process the live mix.

[`analyseBands()`](./src/engine/bands.ts) · [Frequency-colored waveform](../../docs/effects-builtin.md#frequency-coloured-waveform)

### Preview the next track privately

With deck B faded out, you can still hear it in headphones. DJ Booth takes the cue signal before the channel fader and routes it to a second output device or one side of a stereo splitter.

When closing a standalone cue, disconnect its sends, pause the headphone element, clear its stream and stop the stream tracks. Leave the shared context and main output running.

[`Strip`](./src/engine/strip.ts) · [`createDjEngine()`](./src/engine/engine.ts) · [`createPhones()`](./src/engine/phones.ts) · [Headphone routing](../../docs/effects-mixing.md#headphone-cue-a-second-output-device)

### Record a long set in chunks

DJ Booth records the master after the limiter so the file captures what the audience hears. It converts each incoming chunk to 16-bit samples and adds the WAV header when recording stops, keeping memory use down during long sets.

[`MixRecorder`](./src/features/record/recorder.ts) · [Long takes](../../docs/recorder.md#long-takes)

## Run locally

From the repository root after installing dependencies, run the following commands.

```sh
pnpm -r build
pnpm --filter @audiorective/dj-booth dev
```

[Open ARC-2 locally](http://127.0.0.1:5391/?controller) · [Development and testing](./DEVELOPMENT.md) · [Source map](./src/README.md)
