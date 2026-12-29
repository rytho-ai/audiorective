# Mochi Play

Pull the long ear and let it spring back. Hold 1, 2 or 3 for Freeze, Repeat or Reverse. Pick a quarter, half or whole bar for Repeat and Reverse.

Start a built-in loop or drop an audio file onto the page. Tap the power button to hear the original. Press Record to start a take, then Save to download a stereo WAV. A take ends after two minutes.

On a phone in portrait orientation, tap the current sound to pick another one. Open Controls for Curves, the knobs, recording, loop length and tempo.

## Draw a rhythm

Open Curves and choose a preset to start listening. Drag across the graph or use the arrow keys. Left and right select a point. Up and down move it.

- Time reads further back in the sound as the line falls. Try Half speed, Stutter, Reverse (the second half plays backward) or Tape stop.
- Volume turns the sound down as the line falls. Pick Pump and a quarter bar for a dip on every beat in 4/4. This follows BPM, so set it to match an imported loop.

Both curves share the length selected on the main panel. Switch each on or off separately. Done keeps them running while you play. Release a pad to return to the current point in the pattern.

[Open Mochi Play](https://audiorective.rytho.ai/showroom/apps/mochi-play/) · [Browse all apps](https://audiorective.rytho.ai/apps/)

![Mochi Play with its effect controls](../web/public/showroom/thumbs/app-mochi-play.jpg)

## Build the plugin

Run `pnpm --filter @audiorective/mochi-play... build`, then `pnpm --filter @audiorective/mochi-play build:plugin` from the repository root. The [plugin build prerequisites](../../docs/plugin.md) apply. Copy the whole bundle in `apps/mochi-play/dist-plugin` into your VST3 folder. On macOS the build also creates an Audio Unit. Copy the `.component` bundle to `~/Library/Audio/Plug-Ins/Components/`.

Insert Mochi Play after a stereo instrument or on an audio track. The DAW supplies the sound, playback and recording. The curves use the host tempo and quarter-note position when available. Without tempo, set Fallback BPM in the host parameter list. The tape stores up to 524288 frames per channel for a held slice.

## Built with Audiorective

The shared [loop deck](https://github.com/rytho-ai/audiorective/blob/main/apps/mochi-fx/src/audio.ts) uses BufferPlayer from @audiorective/core to loop a decoded buffer. AudioRecorder from @audiorective/recorder captures the output after the limiter. Pass the take to encodeWav from core to save it.

## How it works

[The panel](./src/panel.ts) supplies eight presets and its own [stereo worklet](./src/processor.js) to the shared panel. The worklet keeps the two channels on one sample counter so both playheads can read a captured beat at the same offset.

## Patterns to Explore

### Return to the live beat

The source keeps running during a gesture. A second read head slows down or repeats a slice of recent audio. Releasing the gesture fades back to the live input, so the next beat falls where it would have without the effect.

[Recording a take](../../docs/recorder.md) · [Processor](./src/processor.js)

## Run locally

From the repository root after installing dependencies, run `pnpm --filter @audiorective/mochi-play... build`, then `pnpm --filter @audiorective/mochi-play dev`.

[Open locally](http://127.0.0.1:5453/)
