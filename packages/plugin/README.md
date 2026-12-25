# @audiorective/plugin

Describe an instrument once and it plays in a web page and builds as a VST3, an AU and a WebCLAP. The sound is `dsp()` modules, which the build turns into C; the window is your web page.

Experimental and not on npm yet.

## Example

```ts fragment: osc.ts is yours
// plugin.ts
import { VoiceMix } from "@audiorective/core";
import { definePlugin } from "@audiorective/plugin";
import { Env } from "@audiorective/synth";
import { Osc } from "./osc"; // a module of your own, defined with dsp()

export default definePlugin({
  kind: "instrument",
  id: "com.example.beep",
  name: "Beep",
  voices: 8,
  modules: { env: Env, osc: Osc, mix: VoiceMix },
  cables: ({ keys, env, osc, mix, out }) => [
    [keys.pitch, osc.pitch],
    [keys.bend, osc.pitch], // the pitch wheel; without this cable it does nothing
    [keys.gate, env.gate],
    [env.env, osc.amp],
    [osc.out, mix.in],
    [mix.left, out.left],
    [mix.right, out.right],
  ],
  params: { bright: "osc.bright", attack: "env.attack", glide: "keys.glide" },
  window: { page: "ui/index.html", width: 640, height: 400 },
});
```

```ts fragment: goes with the plugin.ts above
// ui/main.ts: the same page in a browser and in a DAW
import { openPlugin } from "@audiorective/plugin";
import plugin from "../plugin";

const beep = openPlugin(plugin);
beep.params.bright.subscribe((v) => draw(v), { immediate: true });
button.onpointerdown = () => beep.noteOn(60);
```

```sh
audiorective-plugin check plugin.ts                          # can it become a plugin? needs no compiler
audiorective-plugin build plugin.ts                          # VST3, and an AU too on a Mac
audiorective-plugin build plugin.ts --formats vst3,webclap   # vst3, au, clap, webclap
```

A cable joins two jacks, or two whole modules in stereo: `[mix, drive]` joins `left` and `right` of both. `DistortionModule`, `FeedbackDelayModule`, `FilterModule`, `ChannelModule` (level and pan) and `DynamicsCompressorModule` (the browser's compressor) of `@audiorective/effects/modules` can become part of a plugin; `VoiceFilterModule` and `VoicePanModule` do the same for every voice of a synth. They sound as the classes of the same names do, so an app that uses those keeps its sound. `DynamicsCompressorModule` sounds as the browser's `DynamicsCompressorNode`, not as `Compressor`, which is another compressor.

Cables that end in one jack add up. A signal there is one of, such as the wheel, reaches every voice.

## What the player sends

`keys` has these jacks:

| Jack       | Signal                                                             |
| ---------- | ------------------------------------------------------------------ |
| `pitch`    | per voice, 1 per octave, 0 at C4                                   |
| `gate`     | per voice, 1 while the key is down or the sustain pedal keeps it   |
| `velocity` | per voice, 0 to 1                                                  |
| `trig`     | per voice, 1 for 5 ms at every new note                            |
| `bend`     | the pitch wheel in octaves; cable it to every jack `pitch` goes to |
| `mod`      | the mod wheel, 0 to 1                                              |

It is set and turned like a module, in `settings: { keys: { … } }` and as knobs in `params`:

- `keys.glide`: seconds from note to note while the voice still sounds, 0 to 1. Default 0.
- `keys.bend`: how far the wheel reaches, 0 to 12 semitones. Default 2.
- `keys.voices`: how many of `voices` play. With 1, or `voices: 1`, the synth plays one note at a time and goes back to a key still held; glide is heard best there.

## What a project keeps

- Every knob in `params`.
- `data`: samples the sound reads, such as a recording or a drawn wave. `start` is what it holds before the musician gives something.
- `saved`: any JSON the window wants back, such as the drawing behind a wave. The window reads it from `plugin.saved.value` and writes it with `plugin.saved.set(value)`.

## What a build needs

- VST3, AU and CLAP: cmake and a C++ compiler. The plugin SDKs are fetched once, at fixed versions, into your cache folder.
- WebCLAP: zig. Set `AUDIORECTIVE_ZIG` when it is not on the path as `zig`, for example to `python3 -m ziglang`.
- A window on Linux: WebKitGTK 4.1, on the computer that runs the plugin. Beside a `.clap`, keep the `.clap.webview` file that is built with it.

## When you give a plugin to others

A plugin contains the work of others: parts of this package, the plugin SDKs, the npm packages its window uses, and modules under a license of their own, such as `DynamicsCompressorModule`. Their licenses allow it as long as their text goes along. The build writes it for you: `Contents/Resources/LICENSES.txt` in a VST3, an AU and, on a Mac, a `.clap`; `<name>.clap.LICENSES.txt` beside a `.clap` elsewhere; and `LICENSES.txt` in a WebCLAP. Leave it there.

The build cannot know what else you took from others. Tell it, and it goes into the file too:

- A font, picture or sound in the window: put its license beside it, under the name the files begin with. `saira-LICENSE.txt` is for `saira-500.woff2` and `saira-700.woff2`.
- A kernel you copied: put its notice into the `prelude`, in a comment that begins with `/*!`.

## Limits today

- Instruments only, no effects.
- Every module is a `dsp()` module, except `VoiceMix`.
- Aftertouch and other controllers do not arrive, and there is no legato: a new note always starts the envelope again.
- The window works on Linux. On a Mac the plugin shows the DAW's own sliders, and the AU build has not been run yet. Windows is untested.

How the C side works is in [native/README.md](native/README.md). Complete examples are `experiments/mochi` and `experiments/draw-synth`.
