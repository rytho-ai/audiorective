# Mochi Color

Choose Tape, Vinyl or Dust, then drag the rabbit to adjust warmth and pitch drift. The settings stay when you let go.

Start a built-in loop or drop an audio file onto the page. Tap the power button to hear the original. Press Record to start a take, then Save to download a stereo WAV. A take ends after two minutes.

On a phone in portrait orientation, tap the current sound to pick another one. Open Controls for the knobs, recording, tempo and other settings.

[Open Mochi Color](https://audiorective.rytho.ai/showroom/apps/mochi-color/) · [Browse all apps](https://audiorective.rytho.ai/apps/)

![Mochi Color with its effect controls](../web/public/showroom/thumbs/app-mochi-color.jpg)

## Build the plugin

Run `pnpm --filter @audiorective/mochi-color... build`, then `pnpm --filter @audiorective/mochi-color build:plugin` from the repository root. The [plugin build prerequisites](../../docs/plugin.md) apply. Copy the whole bundle in `apps/mochi-color/dist-plugin` into your VST3 folder. On macOS the build also creates an Audio Unit. Copy the `.component` bundle to `~/Library/Audio/Plug-Ins/Components/`.

Insert Mochi Color after a stereo instrument or on an audio track. The DAW supplies the sound, playback and recording. Use the power button to compare with the original track.

## Built with Audiorective

The shared [loop deck](https://github.com/rytho-ai/audiorective/blob/main/apps/mochi-fx/src/audio.ts) uses BufferPlayer from @audiorective/core to loop a decoded buffer. AudioRecorder from @audiorective/recorder captures the output after the limiter. Pass the take to encodeWav from core to save it.

## How it works

[The panel](./src/panel.ts) supplies eight presets and its own [stereo worklet](./src/processor.js) to the shared panel. The worklet keeps the two channels on one sample counter so pitch drift and vinyl clicks line up across the stereo image.

## Patterns to Explore

### Keep the dry signal in time

The processor adds saturation and noise, then reads a moving delay tap. Mix blends that result with the current input sample. Turn Mix all the way down to hear the source without the tape delay.

[Recording a take](../../docs/recorder.md) · [Processor](./src/processor.js)

## Run locally

From the repository root after installing dependencies, run `pnpm --filter @audiorective/mochi-color... build`, then `pnpm --filter @audiorective/mochi-color dev`.

[Open locally](http://127.0.0.1:5452/)
