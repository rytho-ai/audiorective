# Glass Trumpet

<!-- Generated from apps/glass-trumpet/README.md by pnpm gen:app-index. -->

## Built with Audiorective

All packages below use the `@audiorective/` scope.

| Packages  | Role in Glass Trumpet                                        |
| --------- | ------------------------------------------------------------ |
| `clock`   | Time the notes, breath and valves of the pieces.             |
| `core`    | Run the lip, valve and bore model in an AudioWorklet.        |
| `effects` | Route the instrument through a shared output channel.        |
| `threejs` | Connect the animated player and trumpet to the audio engine. |

## How it works

**Breath and valves → target pitch → sounding voice**

[The playing controls](./src/main.js) combine the breath slider and valve positions to find the written note. [The voice](./src/voice.js) lowers it by two semitones for a B-flat trumpet. [The model](./src/model.js) uses air pressure to drive vibrating lips. Pressure waves travel through the tube and radiate from the bell. The resulting audio goes through a shared [channel](./src/audio.js).

## Patterns to Explore

### Make breath a continuous control

Holding an arrow changes pressure according to elapsed time. Capping each time step prevents a long pause between frames from turning a gentle breath into a sudden leap.

[Page and audio time](../../core-time.md) · [`changeBreath()`](./src/main.js)

### Glide between registers

Interpolate between open notes as breath pressure rises. Send the fractional pitch and breath to the audio thread through two control inputs. Moving the tuning slide covers the space between semitones.

[Audio modules](../../modules.md) · [`pitch()`](./src/main.js) · [`LiveTrumpet`](./src/model.js)

### Bend a note without a second attack

Keep the lips vibrating as the player changes fingering. Each moving valve splits the air between two paths. As the valve settles, the tube resonates at the new pitch. Releasing the breath lets the remaining sound die away.

[Audio modules](../../modules.md) · [Voice controls](./src/voice.js) · [`sync()`](./src/main.js)

### Let the player follow the music

A `Clock` queues each note of a piece with its breath pressure and its release. The breath meter moves through `atHeard`, when the listener hears the note, and the player is drawn from the song second being heard (`timeMapOf`). The tempo slider moves the notes still waiting.

The player is a standing woman in blue glass from the private glass kit. The rim stays on her closed lips, both hands hold the horn, each finger goes down with its valve before the note, and she breathes in before every phrase, also in the short time between pressing Play and hearing the first note: her jaw drops under the rim, her shoulders and the horn come up, and both settle as the note begins. In a rest her right hand loosens and her eyes come up.

[Your own code on every step](../../clock.md#run-your-own-code-on-every-step) · [`schedule()`](./src/main.js) · [`createPerformer()`](./src/motion.js)
