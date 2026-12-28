# Mochi Play

<!-- Generated from apps/mochi-play/README.md by pnpm gen:app-index. -->

## Built with Audiorective

The shared [loop deck](https://github.com/rytho-ai/audiorective/blob/main/apps/mochi-fx/src/audio.ts) uses BufferPlayer from @audiorective/core to loop a decoded buffer. AudioRecorder from @audiorective/recorder captures the output after the limiter. Pass the take to encodeWav from core to save it.

## How it works

[The panel](./src/panel.ts) supplies eight presets and its own [stereo worklet](./src/processor.js) to the shared panel. The worklet keeps the two channels on one sample counter so both playheads can read a captured beat at the same offset.

## Patterns to Explore

### Return to the live beat

The source keeps running during a gesture. A second read head slows down or repeats a slice of recent audio. Releasing the gesture fades back to the live input, so the next beat falls where it would have without the effect.

[Recording a take](../../recorder.md) · [Processor](./src/processor.js)
