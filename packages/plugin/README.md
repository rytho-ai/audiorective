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
    [keys.gate, env.gate],
    [env.env, osc.amp],
    [osc.out, mix.in],
    [mix.left, out.left],
    [mix.right, out.right],
  ],
  params: { bright: "osc.bright", attack: "env.attack" },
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

A cable joins two jacks, or two whole modules in stereo: `[mix, drive]` joins `left` and `right` of both. `DistortionModule` and `FeedbackDelayModule` of `@audiorective/effects/modules` are effects that can become part of a plugin.

## What a project keeps

- Every knob in `params`.
- `data`: samples the sound reads, such as a recording or a drawn wave. `start` is what it holds before the musician gives something.
- `saved`: any JSON the window wants back, such as the drawing behind a wave. The window reads it from `plugin.saved.value` and writes it with `plugin.saved.set(value)`.

## What a build needs

- VST3, AU and CLAP: cmake and a C++ compiler. The plugin SDKs are fetched once, at fixed versions, into your cache folder.
- WebCLAP: zig. Set `AUDIORECTIVE_ZIG` when it is not on the path as `zig`, for example to `python3 -m ziglang`.
- A window on Linux: WebKitGTK 4.1, on the computer that runs the plugin. Beside a `.clap`, keep the `.clap.webview` file that is built with it.

## Limits today

- Instruments only, no effects.
- Every module is a `dsp()` module, except `VoiceMix`.
- Notes, velocity and the sustain pedal arrive; pitch bend and glide do not.
- The window works on Linux. On a Mac the plugin shows the DAW's own sliders, and the AU build has not been run yet. Windows is untested.

How the C side works is in [native/README.md](native/README.md). Complete examples are `experiments/mochi` and `experiments/draw-synth`.
