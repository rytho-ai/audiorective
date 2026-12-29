# Glass Bass

<!-- Generated from apps/glass-bass/README.md by pnpm gen:app-index. -->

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

[Notes as signals](../../midi.md#turn-notes-into-control-signals) · [`strokes()`](./src/score.ts) · [`control()`](./src/bass-model.js)

### Move the hand before the note

The picture is a function of song time. A finger leaves for its fret early, has settled when the note sounds, and the plucking finger slips off the string on the beat.

[Page and audio time](../../core-time.md) · [`createPlayer()`](./src/player.ts)

### The body follows the fingers

The plan says where the two hands are; [the bassist](./src/bassist.ts) works outwards from the hips: the bass moves with them, each wrist is put where the knuckles need to be, every finger pad is bent onto its point, and the eyes go to the fretting hand before it travels. In a piece the whole pose is a function of song time.

[Connect three.js](../../threejs.md) · [`createBassist()`](./src/bassist.ts)

### Choose fingers from the whole line

A small dynamic program picks string, fret and finger for every note so the hand shifts early and then stays.

[MIDI clips](../../midi.md) · [`fingering()`](./src/fingering.ts)
