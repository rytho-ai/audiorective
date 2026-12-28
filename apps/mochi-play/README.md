# Mochi Play

Pull the long ear and let it spring back. Hold 1, 2 or 3 for Freeze, Repeat or Reverse. Pick a quarter, half or whole bar for Repeat and Reverse.

Start a built-in loop or drop an audio file onto the page. Tap the power button to hear the original. Press Record to start a take, then Save to download a stereo WAV. A take ends after two minutes.

On a phone in portrait orientation, tap the current sound to pick another one. Open Controls for the knobs, recording, loop length, tempo and other settings.

[Open Mochi Play](https://audiorective.rytho.ai/showroom/apps/mochi-play/) · [Browse all apps](https://audiorective.rytho.ai/apps/)

![Mochi Play with its effect controls](../web/public/showroom/thumbs/app-mochi-play.jpg)

## Built with Audiorective

The shared [loop deck](https://github.com/rytho-ai/audiorective/blob/main/apps/mochi-fx/src/audio.ts) uses BufferPlayer from @audiorective/core to loop a decoded buffer. AudioRecorder from @audiorective/recorder captures the output after the limiter. Pass the take to encodeWav from core to save it.

## How it works

[The page](./src/main.ts) supplies eight presets and its own [stereo worklet](./src/processor.js) to the shared panel. The worklet keeps the two channels on one sample counter so both playheads can read a captured beat at the same offset.

## Patterns to Explore

### Return to the live beat

The source keeps running during a gesture. A second read head slows down or repeats a slice of recent audio. Releasing the gesture fades back to the live input, so the next beat falls where it would have without the effect.

[Recording a take](../../docs/recorder.md) · [Processor](./src/processor.js)

## Run locally

From the repository root after installing dependencies, run `pnpm --filter @audiorective/mochi-play... build`, then `pnpm --filter @audiorective/mochi-play dev`.

[Open locally](http://127.0.0.1:5453/)
