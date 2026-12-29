# Glass Singer

<!-- Generated from apps/glass-singer/README.md by pnpm gen:app-index. -->

## Built with Audiorective

All packages below use the `@audiorective/` scope.

| Packages  | Role in Glass Singer                                                         |
| --------- | ---------------------------------------------------------------------------- |
| `clock`   | Keep one transport that the finished parts and the picture follow.           |
| `core`    | Run the voice as a module with a generated worklet; play the computed parts. |
| `effects` | Place both voices on the stage with tone, compression and a hall.            |
| `mcp`     | Let an agent hand the singers a piece of its own.                            |
| `midi`    | Turn keys into gate, pitch and velocity; read keyboards.                     |
| `threejs` | Connect the stage to the audio engine.                                       |

## How it works

**Keys → MidiToCv → simulated voice → tone → hall → speakers**

An agent can hand them ordinary lyrics in English, Mandarin or Japanese kana with a melody: [the front ends](./src/voice/lyrics/index.js) turn the words into sounds.

[The voice](./src/voice/singer.js) is one plain file: air pressure drives two vocal folds, and the sound travels through a tube whose shape is set by jaw, lips, tongue and soft palate. [The module](./src/voice/module.ts) hands that file to a worklet for live singing. A song is [planned](./src/voice/plan.js) as gestures, computed ahead a breath at a time in [workers](./src/voice.worker.ts), and [played with the clock](./src/audio.ts).

[The song planner](./src/voice/plan.js) gives quick English syllables more room for the vowel and joins matching stop consonants across words. Connected pitches glide between voiced sounds. Each singer eases the exhale when the next phrase starts soon.

## Patterns to Explore

### Draw the shape that makes the sound

The mouth is not animated. Jaw, lips and tongue of [the singer on stage](./src/performer.ts) are the ones the simulation uses at that instant, and [the light](./src/air.ts) in the throat has the width of the simulated tube at every place.

[Modules and `dsp()`](../../modules.md) · [`faceCurves()`](./src/voice/face.js)

### Breathe before the phrase

The picture is a function of song time, so it can know what comes: the chest fills before the first word, a hand rises before the long note, the one who listens turns to the one who sings.

[Page and audio time](../../core-time.md) · [`perform()`](./src/performer.ts)

### Let finished sound follow the transport

A `BufferPlayer` has no notes for a clock to schedule. A scheduler with only a `transport` hook starts, stops and resumes it with everything else.

[Clock](../../clock.md) · [`createAudio()`](./src/audio.ts)
