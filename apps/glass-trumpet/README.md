# Glass Trumpet

Play a brass melody by combining breath pressure and valve fingering. Choose **Play melody** to hear the range. For manual control, hold **Space**, adjust breath with **↑ / ↓**, and press **1**, **2**, or **3** together or separately.

[Open Glass Trumpet](https://audiorective.rytho.ai/showroom/apps/glass-trumpet/) · [Browse all apps](https://audiorective.rytho.ai/apps/)

![Transparent player holding a brass trumpet](../web/public/showroom/thumbs/app-glass-trumpet.jpg)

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

[Page and audio time](../../docs/core-time.md) · [`changeBreath()`](./src/main.js)

### Glide between registers

Load the recorded roots with `loadAudioBuffer`. The trumpet adjusts gain for each recording and interpolates between open notes as breath pressure rises. Those register positions belong to the instrument model.

[Voice control](../../docs/core-playback.md#voices) · [`pitch()`](./src/main.js)

### Bend a note without a second attack

Use `playSound` to begin a note. The app subtracts valve offsets from the breath pitch and converts the change from the original note to cents. Calling `express` on the same voice bends it over 45 ms without another attack.

[Voice control](../../docs/core-playback.md#voices) · [`sync()`](./src/main.js)

### Let the player follow the music

A `Clock` queues each note of a piece with its breath pressure and its release. The breath meter moves through `atHeard`, when the listener hears the note, and the player is drawn from the song second being heard (`timeMapOf`). The tempo slider moves the notes still waiting.

The player is a standing woman in blue glass from the private glass kit. The rim stays on her closed lips, both hands hold the horn, each finger goes down with its valve before the note, and she breathes in before every phrase, also in the short time between pressing Play and hearing the first note: her jaw drops under the rim, her shoulders and the horn come up, and both settle as the note begins. In a rest her right hand loosens and her eyes come up.

[Your own code on every step](../../docs/clock.md#run-your-own-code-on-every-step) · [`schedule()`](./src/main.js) · [`createPerformer()`](./src/motion.js)

## Run locally

After installing dependencies, run these commands from the repository root.

```sh
pnpm -r build
pnpm --filter @audiorective/glass-trumpet dev
```

[Open locally](http://127.0.0.1:5420/) · [Development and testing](./DEVELOPMENT.md)
