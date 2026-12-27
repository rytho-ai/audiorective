# Glass Trumpet

<!-- Generated from apps/glass-trumpet/README.md by pnpm gen:app-index. -->

## Built with Audiorective

All packages below use the `@audiorective/` scope.

| Packages  | Role in Glass Trumpet                                        |
| --------- | ------------------------------------------------------------ |
| `clock`   | Time the notes, breath and valves of the pieces.             |
| `core`    | Load and play trumpet samples and bend a sounding note.      |
| `effects` | Route the instrument through a shared output channel.        |
| `threejs` | Connect the animated player and trumpet to the audio engine. |

## How it works

**Breath and valves → target pitch → sounding voice**

In [the playing controls](./src/main.js), `changeBreath` updates pressure. `sync` combines the register and valve offsets, then bends the current sample through `express`. For a new note, `sound` sends core’s `playSound` through a filter and gain to the `Channel` created by [channel](./src/audio.js). Pressure also changes that channel’s input gain.

## Patterns to Explore

### Make breath a continuous control

Holding an arrow changes pressure according to elapsed time. Capping each time step prevents a long pause between frames from turning a gentle breath into a sudden leap.

[Page and audio time](../../core-time.md) · [`changeBreath()`](./src/main.js)

### Glide between registers

Load the recorded roots with `loadAudioBuffer`. The trumpet adjusts gain for each recording and interpolates between open notes as breath pressure rises. Those register positions belong to the instrument model.

[Voice control](../../core-playback.md#voices) · [`pitch()`](./src/main.js)

### Bend a note without a second attack

Use `playSound` to begin a note. The app subtracts valve offsets from the breath pitch and converts the change from the original note to cents. Calling `express` on the same voice bends it over 45 ms without another attack.

[Voice control](../../core-playback.md#voices) · [`sync()`](./src/main.js)

### Let the player follow the music

A `Clock` queues each note of a piece with its breath pressure and its release. The breath meter moves through `atHeard`, when the listener hears the note, and the player is drawn from the song second being heard (`timeMapOf`). The tempo slider moves the notes still waiting.

The player is a standing woman in blue glass from the private glass kit. The rim stays on her closed lips, both hands hold the horn, each finger goes down with its valve before the note, and she breathes in before every phrase, also in the short time between pressing Play and hearing the first note: her jaw drops under the rim, her shoulders and the horn come up, and both settle as the note begins. In a rest her right hand loosens and her eyes come up.

[Your own code on every step](../../clock.md#run-your-own-code-on-every-step) · [`schedule()`](./src/main.js) · [`createPerformer()`](./src/motion.js)
