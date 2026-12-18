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

Use the scratch controls on `LivePlayer` for variable-speed playback. The ARC-2 controller translates the angle traveled between pointer events into a signed speed. Moving backward reverses the sound.

[`jog()`](./src/features/arc/controller.ts) · [LivePlayer scratching](../../docs/player.md#scratch)

### Show what the EQ controls

In Frequency mode, the blue layer shows the bass that the LOW knob can cut. DJ Booth uses the same three-band filter design to analyze the waveform and to process the live mix.

[`analyseBands()`](./src/engine/bands.ts) · [Frequency-colored waveform](../../docs/effects-builtin.md#frequency-coloured-waveform)

### Preview the next track privately

For a complete mixer, create a `Channel` from `@audiorective/effects` for each deck. Connect the filtered signal to both the channel input and a separate cue gain. Put the crossfader after the channel. A send that follows channel gain will go silent at zero.

If the mixer already supplies that tap, reuse it. DJ Booth connects the cue mix to a browser media stream and switches only the headphone element with `setSinkId`. Disconnect the cue sends, pause the element and release the stream tracks on close.

[`Strip`](./src/engine/strip.ts) · [`createDjEngine()`](./src/engine/engine.ts) · [`createPhones()`](./src/engine/phones.ts) · [Headphone routing](../../docs/effects-mixing.md#headphone-cue-a-second-output-device)

### Record a long set in chunks

Stream the post-limiter mix with `AudioRecorder.record({ onChunk })`. Encode each chunk with `encodeWavData` and finish with `await recorder.stop({ result: "span" })`. Use the final frame count for one `encodeWavHeader`. DJ Booth stores each encoded chunk’s `ArrayBuffer` and batches those buffers into blobs so it can keep the entire set without holding all the floating-point samples.

[`MixRecorder`](./src/features/record/recorder.ts) · [Long takes](../../docs/recorder.md#long-takes)

## Run locally

From the repository root after installing dependencies, run the following commands.

```sh
pnpm -r build
pnpm --filter @audiorective/dj-booth dev
```

[Open ARC-2 locally](http://127.0.0.1:5391/?controller) · [Development and testing](./DEVELOPMENT.md) · [Source map](./src/README.md)
