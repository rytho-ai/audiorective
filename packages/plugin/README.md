# @audiorective/plugin

Describe an instrument once and it plays in a web page and builds as VST3, AU, CLAP and WebCLAP. The sound is `dsp()` modules, which the build turns into C; the window is your web page.

Experimental. Install the prerelease and the packages used in the example.

```sh
npm install @audiorective/plugin@next @audiorective/core@next @audiorective/synth@next
```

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
button.onpointerup = button.onpointercancel = () => beep.noteOff(60);
```

```sh
audiorective-plugin check plugin.ts                          # can it become a plugin? needs no compiler
audiorective-plugin build plugin.ts                          # VST3, and an AU too on a Mac
audiorective-plugin build plugin.ts --formats vst3,webclap   # vst3, au, clap, webclap
# WebCLAP uses Zig 0.17.1. Serve the entire .wclap folder, including ui/ when present.
audiorective-plugin build plugin.ts --formats vst3,clap --installer --out release
```

Add `--installer` to build an unsigned installer alongside your plugin on macOS or Windows x64 (requires NSIS 3 on Windows).

On Windows, run `audiorective-plugin setup-macos` once. On a Mac, run `audiorective-plugin setup-windows` once. Commit and push the workflow with your project. Run `audiorective-plugin build plugin.ts --installer --target all` to build locally and download the other installer beside it. This uses your GitHub repository’s Actions minutes. See [setup and requirements](https://audiorective.rytho.ai/docs/plugin/#build-both-installers).

The [guide](https://audiorective.rytho.ai/docs/plugin/) says what the player sends, what a project keeps, what a build needs and what to give along with a plugin. How the C side works is in [native/README.md](native/README.md). [Mochi](https://github.com/rytho-ai/audiorective/tree/main/apps/mochi) is an app and a plugin from one definition.

Part of [audiorective](https://github.com/rytho-ai/audiorective).
