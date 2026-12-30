# Glass Drum

Play a drum kit whose skins, wires and cymbals are computed while you listen, or watch a glass drummer play a piece. Choose **Play the drums**, then strike any drum: the centre and the rim sound different. Keys play every piece; hold **V** to lift the hi-hat foot.

[Open Glass Drum](https://audiorective.rytho.ai/showroom/apps/glass-drum/) · [Browse all apps](https://audiorective.rytho.ai/apps/)

![A glass drummer at the kit](../web/public/showroom/thumbs/app-glass-drum.jpg)

## Built with Audiorective

All packages below use the `@audiorective/` scope.

| Packages  | Role in Glass Drum                                                   |
| --------- | -------------------------------------------------------------------- |
| `clock`   | Keep the song position and tempo.                                    |
| `midi`    | Turn a clip, keys and drum pads into control signals.                |
| `core`    | Run the kit model as a module and time the picture to what is heard. |
| `effects` | Compress, add a small room and limit the output.                     |
| `mcp`     | Let an agent hand the drummer a part of its own.                     |
| `threejs` | Connect the kit and the drummer to the audio engine.                 |

## How it works

**Clock → MidiClip → MidiToCv → kit model → Channel → Compressor → Reverb → Limiter**

[The kit model](./src/kit-model.js) is plain JavaScript: circular membranes, snare wires, cymbal plates and a hi-hat pedal. [The audio graph](./src/audio.ts) puts it in the prelude of a `dsp()` module. The picture is a function of the song: [the sticking](./src/sticking.ts) gives each note a limb, and [the movement](./src/motion.ts) places sticks and pedals at any instant, so a stick rises before the note and lands on it. [The drummer](./src/drummer.ts) hangs a glass person's hands on the sticks and feet on the pedals: the back, head and eyes follow smooth curves read from the score.

[The kit](./src/kit-model.js) gives the kick and snare separate shell resonances. The hi-hat alternates stick tip and edge strokes as the pedal changes its decay. A cymbal hit has a short stick sound and a longer wash of reflections through the metal.

## Patterns to Explore

### One shared model behind several voices

A drum kit is one object whose parts feel each other, while `MidiToCv` hands notes to voices. Each instance owns one kit in `shared`. At each sample the pedal moves, all voices deliver their hits, then `body` renders the kit once, with no block of waiting.

[Per-voice DSP](../../docs/modules.md#per-voice-dsp) · [`DrumKit`](./src/audio.ts)

### Carry a second value with a note

Where the stick lands is the note's `timbre`, one free value from 0 to 1 in its `expression`. `MidiToCv` gives it on a jack of its own, on the same sample as the pitch and the velocity.

[Turn notes into control signals](../../docs/midi.md#turn-notes-into-control-signals) · [`place()`](./src/audio.ts)

### Draw what the listener hears

The picture reads `engine.time.heard`, which includes the latency of the graph and of the output, and converts it to a beat.

[Page and audio time](../../docs/core-time.md) · [`heardBeat()`](./src/audio.ts)

## Credits

Body shape and skeleton: [MakeHuman](https://github.com/makehumancommunity/mpfb2) (CC0).

## Run locally

After installing dependencies, run these commands from the repository root.

```sh
pnpm -r build
pnpm --filter @audiorective/glass-drum dev
```

[Open locally](http://127.0.0.1:5425/) · [Development and testing](./DEVELOPMENT.md)
