# Tape Decay

Wear out a loop one pass at a time. Choose **Play tape**, let the volume fade, then switch to frequency decay. Open **Tape versions & texture** to save a version and compare it with the original.

[Open Tape Decay](https://audiorective-showroom.vercel.app/showroom/apps/tape-decay/) · [Browse all apps](https://audiorective-showroom.vercel.app/apps/)

![A reel-to-reel tape deck beside the decay display](../web/public/showroom/thumbs/app-tape-decay.jpg)

## Built with Audiorective

All packages below use the `@audiorective/` scope.

| Packages  | Role in Tape Decay                           |
| --------- | -------------------------------------------- |
| `core`    | Play the loop and control its playback rate. |
| `effects` | Set the output level of the tape mix.        |

## How it works

**Original loop → accumulated wear → sound and waveform**

[startLoop](./src/audio.js) uses Audiorective’s `BufferPlayer` for continuous playback. In [advanceTape](./src/main.js), the app updates wear across passes. `snapshot` preserves the current settings and `filterPeaks` estimates how the changed frequency response affects the display.

## Patterns to Explore

### Accumulate two kinds of wear

Amplitude decay damages the sections the playhead crosses. Frequency decay lowers a shared cutoff over successive passes. Switching modes keeps the damage already done to the same recording.

[`advanceTape()`](./src/main.js) · [Loop playback](../../docs/core-playback.md)

### Compare versions without copying the audio

Keep the original audio in one `BufferPlayer`. Tape Decay saves the wear map, pass count, mode, age and hiss separately. Restoring that state lets you compare versions at the same playback position without duplicating the recording.

[`snapshot()`](./src/main.js) · [Application state](../../docs/designing-audio-apps.md)

### Show the loss of high frequencies

The display recalculates the waveform envelope as the cutoff falls. Earlier frequency loss stays visible when the player switches back to amplitude decay.

[`filterPeaks()`](./src/main.js) · [Waveform peaks](../../docs/core-pcm.md#pcm-peak-summaries)

## Run locally

After installing dependencies, run these commands from the repository root.

```sh
pnpm -r build
pnpm --filter @audiorective/tape-decay dev
```

[Open locally](http://127.0.0.1:5418/) · [Development and testing](./DEVELOPMENT.md)
