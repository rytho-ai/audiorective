# Glass Singer

A glass man and a glass woman stand at one microphone and sing. There are no recordings inside: lungs, vocal folds, throat and lips are computed. Choose **Play the duet** for "When the Saints Go Marching In", "Amazing Grace", the Chinese "Jasmine Flower" or the Japanese "Sakura Sakura" and follow the light, which is their breath. To sing yourself, press a singer and move: up is a higher note, sideways changes the vowel. The keys **A** to **L** sing too, **1** to **5** choose the vowel.

[Open Glass Singer](https://audiorective.rytho.ai/showroom/apps/glass-singer/) · [Browse all apps](https://audiorective.rytho.ai/apps/)

![A glass man and a glass woman singing at one microphone before a red curtain](../web/public/showroom/thumbs/app-glass-singer.jpg)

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

[Modules and `dsp()`](../../docs/modules.md) · [`faceCurves()`](./src/voice/face.js)

### Breathe before the phrase

The picture is a function of song time, so it can know what comes: the chest fills before the first word, a hand rises before the long note, the one who listens turns to the one who sings.

[Page and audio time](../../docs/core-time.md) · [`perform()`](./src/performer.ts)

### Let finished sound follow the transport

A `BufferPlayer` has no notes for a clock to schedule. A scheduler with only a `transport` hook starts, stops and resumes it with everything else.

[Clock](../../docs/clock.md) · [`createAudio()`](./src/audio.ts)

## Run locally

After installing dependencies, run these commands from the repository root.

```sh
pnpm -r build
pnpm --filter @audiorective/glass-singer dev
```

[Open locally](http://127.0.0.1:5427/) · [Development and testing](./DEVELOPMENT.md)

## Credits

- [CHIMERA](https://github.com/jamesondh/chimera-vocal-synth) by Jameson Hodge (MIT): the method of the voice. `src/voice` is a port of it to JavaScript; its license is in the ported files and in [NOTICE.txt](./public/NOTICE.txt).
- The [CMU Pronouncing Dictionary](https://github.com/cmusphinx/cmudict) (BSD) and [pinyin-data](https://github.com/mozillazg/pinyin-data) with [phrase-pinyin-data](https://github.com/mozillazg/phrase-pinyin-data) (MIT): the readings of English and Chinese words, in the files CHIMERA ships.
- [ICU](https://icu.unicode.org) (Unicode License): which simplified character a traditional one is.
- [Glassvoice](https://github.com/nicholaslocascio/glassvoice) by Nicholas LoCascio (MIT): the idea of showing the voice inside a glass person in 3D. No code or model of it is used.
- [MakeHuman](https://github.com/makehumancommunity/mpfb2) (CC0): body shape, skeleton and face shapes.
