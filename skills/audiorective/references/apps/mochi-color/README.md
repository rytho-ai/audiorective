# Mochi Color

<!-- Generated from apps/mochi-color/README.md by pnpm gen:app-index. -->

## Built with Audiorective

The shared [loop deck](https://github.com/rytho-ai/audiorective/blob/main/apps/mochi-fx/src/audio.ts) uses BufferPlayer from @audiorective/core to loop a decoded buffer. AudioRecorder from @audiorective/recorder captures the output after the limiter. Pass the take to encodeWav from core to save it.

## How it works

[The panel](./src/panel.ts) supplies eight presets and its own [stereo worklet](./src/processor.js) to the shared panel. The worklet keeps the two channels on one sample counter so pitch drift and vinyl clicks line up across the stereo image.

## Patterns to Explore

### Keep the dry signal in time

The processor adds saturation and noise, then reads a moving delay tap. Mix blends that result with the current input sample. Turn Mix all the way down to hear the source without the tape delay.

[Recording a take](../../recorder.md) · [Processor](./src/processor.js)
