# Glass Bass

A glass bassist stands with a four-string electric bass on her shoulder and really plays it. The sound is computed from string physics while you listen. Choose **Play melody** to hear the bass part of "When the Saints Go Marching In", or pick **Slow Lantern** for slides, hammer-ons and muted notes. Click a string to pluck it, press on the neck and drag to slide, or press **A**, **S**, **D**, **F** and hold a number key to fret.

[Open Glass Bass](https://audiorective.rytho.ai/showroom/apps/glass-bass/) · [Browse all apps](https://audiorective.rytho.ai/apps/)

![A glass bassist with an electric bass beside a small valve combo](../web/public/showroom/thumbs/app-glass-bass.jpg)

## Built with Audiorective

All packages below use the `@audiorective/` scope.

| Packages  | Role in Glass Bass                                                      |
| --------- | ----------------------------------------------------------------------- |
| `clock`   | Play one MIDI clip per string in time.                                  |
| `core`    | Run the string model as a module with a generated worklet.              |
| `effects` | Shape the pickup signal through cabinet filters, compressor and room.   |
| `mcp`     | Let an agent hand the bassist a line of its own.                        |
| `midi`    | Turn each string's notes into gate, pitch and velocity; read keyboards. |
| `threejs` | Connect the drawn player and instrument to the audio engine.            |

## How it works

**Clip per string → MidiToCv → string model → cabinet → speakers**

[The graph](./src/audio.ts) gives every string its own one-voice `MidiToCv`, wired to that string's gate, pitch and velocity inputs of one module. [The model](./src/bass-model.js) is a plain file: the worklet receives it as text and the tests run the same code in Node.

[The string model](./src/bass-model.js) gives the index and middle fingers different contact points and widths. Each clip uses the note’s timbre signal to tell the string about a short stroke at the attack. For live playing, the time the finger held the string determines how quickly it stops.

## Patterns to Explore

### One voice per string

Each string has a `MidiToCv` with one voice, so the string a note is on is never in doubt. A slid or hammered note does not pluck again: it is a `pitch` curve in the `expression` of the note that rings, and the gate stays up. The model hears a jump as a hammer-on and a glide as a slide.

[Notes as signals](../../docs/midi.md#turn-notes-into-control-signals) · [`strokes()`](./src/score.ts) · [`control()`](./src/bass-model.js)

### Move the hand before the note

The picture is a function of song time. A finger leaves for its fret early, has settled when the note sounds, and the plucking finger slips off the string on the beat.

[Page and audio time](../../docs/core-time.md) · [`createPlayer()`](./src/player.ts)

### The body follows the fingers

The plan says where the two hands are; [the bassist](./src/bassist.ts) works outwards from the hips: the bass moves with them, each wrist is put where the knuckles need to be, every finger pad is bent onto its point, and the eyes go to the fretting hand before it travels. In a piece the whole pose is a function of song time.

[Connect three.js](../../docs/threejs.md) · [`createBassist()`](./src/bassist.ts)

### Choose fingers from the whole line

A small dynamic program picks string, fret and finger for every note so the hand shifts early and then stays.

[MIDI clips](../../docs/midi.md) · [`fingering()`](./src/fingering.ts)

## Run locally

After installing dependencies, run these commands from the repository root.

```sh
pnpm -r build
pnpm --filter @audiorective/glass-bass dev
```

[Open locally](http://127.0.0.1:5426/) · [Development and testing](./DEVELOPMENT.md)

## Credits

Body shape and skeleton: [MakeHuman](https://github.com/makehumancommunity/mpfb2) (CC0).
