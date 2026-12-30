---
title: DAW plugins
---

`@audiorective/plugin` builds an instrument as VST3, AU, CLAP and WebCLAP from the definition that plays it in a web page. The sound is [`dsp()` modules](./modules.md), which the build turns into C, and the window is your web page. To run other people's plug-ins in a page, see the [WebCLAP host](./host.md).

The package is experimental. Install it with `npm install @audiorective/plugin@next`. [Mochi](https://github.com/rytho-ai/audiorective/blob/main/apps/mochi/README.md) is an app and a plugin from one definition.

## Process an audio track

Use `kind: "effect"` for a stereo VST3. Connect the track input to a stereo module with `cables: ({ input, drive, out }) => [[input, drive], [drive, out]]`. The host supplies the audio in the DAW. For an offline browser render, connect a source to the input returned by `wirePlugin`.

The optional signals `input.tempo` and `input.beat` carry BPM and the quarter-note position modulo four. A nonpositive tempo or negative position indicates that the corresponding clock is unavailable. See the [Color](https://github.com/rytho-ai/audiorective/blob/main/apps/mochi-color/src/plugin.ts) and [Play](https://github.com/rytho-ai/audiorective/blob/main/apps/mochi-play/src/plugin.ts) definitions.

## Define an instrument

`definePlugin` takes the modules, the cables between them and the knobs the DAW shows. `openPlugin` opens it for its page, in a browser and in a DAW alike.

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

## Build it

The command checks a definition and builds the files a DAW loads.

```sh
audiorective-plugin check plugin.ts                          # can it become a plugin? needs no compiler
audiorective-plugin build plugin.ts                          # VST3, and an AU too on a Mac
audiorective-plugin build plugin.ts --formats vst3,webclap   # vst3, au, clap, webclap
audiorective-plugin build plugin.ts --formats vst3,clap --installer --out release
```

`buildPlugin` and `checkPlugin` of `@audiorective/plugin/build` do the same from Node.

## Modules and cables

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

- `keys.glide`: seconds from note to note while the key before is still down or kept by the pedal, 0 to 1. Default 0.
- `keys.bend`: how far the wheel reaches, 0 to 12 semitones. Default 2.
- `keys.voices`: how many of `voices` play. With 1, or `voices: 1`, the synth plays one note at a time and goes back to a key still held; glide is heard best there.

## What a project keeps

- Every knob in `params`.
- `data`: samples the sound reads, such as a recording or a drawn wave. `start` is what it holds before the musician gives something.
- `saved`: any JSON the window wants back, such as the drawing behind a wave. The window reads it from `plugin.saved.value` and writes it with `plugin.saved.set(value)`.

## What a build needs

- VST3, AU and CLAP: cmake and a C++ compiler. The plugin SDKs are fetched once, at fixed versions, into your cache folder.
- WebCLAP: use Zig 0.17.1. Zig 0.14.1 and 0.15.2 reject the required `--growable-table` linker flag. Set `AUDIORECTIVE_ZIG` when it is not on the path as `zig`, for example to `python3 -m ziglang`.
- Windows x64: run the build in an x64 Native Tools Command Prompt for Visual Studio 2022 with the Windows SDK, Ninja, CMake and LLVM (clang-cl) on PATH. A window uses the Microsoft Edge WebView2 Runtime on the musician’s computer. The build fetches the pinned WebView2 SDK and links the loader statically.
- A window on Linux: WebKitGTK 4.1, on the computer that builds the plugin and on the one that runs it. Without it the build makes a plugin without a window, and says so. Beside a `.clap`, keep the `.clap.webview` file that is built with it.

## Build an installer for your plugin

Add `--installer` to the build command above. From Node, use `await buildPlugin({ entry: "plugin.ts", formats: ["vst3", "clap"], installer: true, outDir: "release" })`. The last returned path is the installer. Only this plugin’s selected desktop formats and notices go into it. WebCLAP stays separate. Serve the whole `.wclap` directory, including `ui/index.html` when the instrument defines a window. A [WebCLAP host](./host.md) with `clap.webview/3` support can mount that page and exchange notes, levels and knob changes with the instrument.

- On macOS, `<name>-<version>-macOS.pkg` installs in the current user’s `~/Library/Audio/Plug-Ins`. Include `au` in the formats if you have set the AU codes.
- On Windows x64, install NSIS 3 in its default location or put `makensis.exe` on PATH. `<name>-<version>-Windows-x64.exe` installs for all users under Common Files in the VST3 and/or CLAP folders. A plugin with a window needs internet during packaging to fetch Microsoft’s WebView2 setup program. Setup also needs internet if the runtime is missing.

Keep the plugin ID stable across releases. It identifies the macOS receipt and Windows uninstall entry. Both installers are unsigned. Authors handle signing and notarization for distribution with their own credentials.

### Build both installers

Use GitHub Actions to build the installer for the other operating system in your own repository. Install GitHub CLI, sign in with `gh auth login` and make sure you can push branches to `origin` on github.com and read Actions runs. The remote runner uses your repository’s minutes. In a public repository, builds and artifacts are public.

1. Install `@audiorective/plugin@next` in the project root. Commit your npm lockfile or a pnpm lockfile with a pinned pnpm version in `package.json`’s `packageManager` field.
2. On Windows run `audiorective-plugin setup-macos`. On Mac run `audiorective-plugin setup-windows`. Review and commit the generated file under `.github/workflows/` with all your sources and assets. Push the branch to GitHub. This repository already includes both workflows.
3. After pushing each revision, run the following command on your computer.

```sh
audiorective-plugin build plugin.ts --installer --target all
```

The Mac builds VST3 and adds AU when the plugin defines AU codes. Windows builds VST3. Pass `--formats vst3,clap,au` to include CLAP on both systems. AU is built only on macOS. WebCLAP builds locally and stays outside the installers. Both installers land in the same output folder.

The command pushes a temporary branch under `audiorective-windows/` or `audiorective-macos/` pointing at the same commit. Other workflows listening to all pushes may also run. Untracked files stay local. The Windows runner installs the package and compares the files. The Mac runner expands the package and checks its contents, signatures and both CPU architectures. The command prints the run URL, downloads the installer and deletes the temporary branch. If interrupted, check the run URL and remove the printed branch if it remains. GitHub keeps the installer for seven days.

## Install Mochi and Draw Synth

Close audio applications first. These are unsigned test installers. They can trigger operating system warnings. There is no notarization or publisher signature.

- **macOS** — Open `Audiorective-macOS.pkg`. It installs Apple silicon and Intel builds for your account under `~/Library/Audio/Plug-Ins`. GarageBand uses the Audio Units in `Components`. Hosts such as Live and REAPER can use `VST3`. CLAP hosts can use `CLAP`. To remove the instruments, delete only the Mochi and Draw Synth bundles in these three folders.
- **Windows x64** — Run `Audiorective-Windows-x64.exe` as administrator. It installs the instruments and notices under `Rytho` in both `%CommonProgramFiles%\VST3` and `%CommonProgramFiles%\CLAP`. If the machine lacks WebView2 Runtime, setup uses Microsoft's bootstrapper and needs internet access. Uninstall **Audiorective Instruments** in Windows Settings. The shared WebView2 Runtime stays installed.

Reopen the host, rescan plugins if needed, and add the instrument to a MIDI track. Look for **Rytho**. Use one format per instance. When updating, close the host and rerun the installer. If you previously installed loose test copies in other scan paths, remove those copies to avoid duplicates.

### Build the installers

From the repository root after the workspace packages are built, on a Mac:

```sh
node packages/plugin/dist/cli.js build apps/mochi/src/plugin.ts --formats vst3,au,clap --out out
node packages/plugin/dist/cli.js build apps/draw-synth/plugin/plugin.ts --formats vst3,au,clap --out out
packages/plugin/installers/mac.sh out release
```

The Mac script checks both architectures, the local bundle signatures required for loading, and the notices. It creates a package for the current user's home folder. The installer itself is unsigned.

For Windows, the Windows plugins workflow builds both instruments, checks the Microsoft bootstrapper signature and compiles `packages/plugin/installers/windows.nsi` with NSIS 3. It installs twice, compares every file to the build, plays the installed instruments through their WebView2 editors, validates VST3 and CLAP, then checks removal. Download the **windows-installer** artifact. The **playback-evidence** artifact contains screenshots and stereo recordings.

## When you give a plugin to others

A plugin contains the work of others: parts of this package, the plugin SDKs, the npm packages its window uses, and modules under a license of their own, such as `DynamicsCompressorModule`. Their licenses allow it as long as their text goes along. The build writes it for you: `Contents/Resources/LICENSES.txt` in a bundled VST3, an AU and, on a Mac, a `.clap`; `<name>.clap.LICENSES.txt` beside a `.clap` elsewhere, `<name>.vst3.LICENSES.txt` beside a Windows VST3; and `LICENSES.txt` in a WebCLAP. Leave it there.

The build cannot know what else you took from others. Tell it, and it goes into the file too:

- A font, picture or sound in the window: put its license beside it, under the name the files begin with. `saira-LICENSE.txt` is for `saira-500.woff2` and `saira-700.woff2`.
- A kernel you copied: put its notice into the `prelude`, in a comment that begins with `/*!`.

## Limits today

- Instruments only, no effects.
- Every module is a `dsp()` module, except `VoiceMix`.
- [One body for all voices](./modules.md#one-body-for-all-voices) works in the generated C. Use a plain object for `shared` with numbers, booleans or numeric arrays. For fields that depend on the host rate, return an object literal such as `shared: ({ sampleRate }) => ({ line: new Float32Array(Math.round(sampleRate / 100)) })`. Class instances and nested objects require a rewrite before export.
- Aftertouch and other controllers do not arrive, and there is no legato: a new note always starts the envelope again.
- On Windows the host must embed the editor on a Win32 UI thread with a message loop and single-threaded COM. After opening a WebView2 editor, restart the host to load an updated plugin binary.

## Reference

<!-- api: plugin definePlugin openPlugin PluginHandle PluginDefinition wirePlugin -->
<!-- Generated by `node scripts/gen-api.mjs --write` from the declarations of @audiorective/plugin. Edit the JSDoc in packages/plugin/src, not this block. -->

Describes an instrument once: its modules, how they are wired, the knobs a DAW sees and its window. `openPlugin` plays it in a page, and `@audiorective/plugin/build` makes a VST3, an AU and a WebCLAP of it. Checks everything at once and throws `PluginDefinitionError` with all it found.

```typescript fragment: generated from the declarations
function definePlugin<
  const M extends Record<string, AnyModuleType>,
  const P extends Record<string, ParamPath<M> | PluginParamOptions<ParamPath<M>>>,
  const D extends Record<string, PluginDataSpec> = {},
  S extends Json | undefined = undefined,
>(
  definition: PluginDefinition<M, P> & {
    data?: D;
    saved?: S;
  },
): Plugin<
  PluginParams<M, P>,
  {
    [K in keyof M]: Record<string, unknown>;
  },
  keyof D & string,
  S
>;
```

Opens a plugin for its page. In a browser it plays the plugin's own modules; in a DAW it talks to the running plugin. The page does not need to know which.

```typescript fragment: generated from the declarations
function openPlugin<Params, Reports, Data extends string, Saved = undefined>(
  plugin: Plugin<Params, Reports, Data, Saved>,
  options?: OpenPluginOptions,
): PluginHandle<Params, Reports, Data, Saved>;
```

A plugin that is open: the same in a browser, where the page makes the sound, and in a DAW, where the plugin does.

```typescript fragment: generated from the declarations
interface PluginHandle<Params, Reports, Data extends string, Saved = undefined> {
  readonly where: "browser" | "daw";
  readonly params: Params;
  set(
    values: Partial<{
      [K in keyof Params]: Params[K] extends Param<infer T> ? T : never;
    }>,
  ): void;
  hold(...knobs: (keyof Params & string)[]): PluginHold;
  noteOn(note: number, velocity?: number): void;
  noteOff(note: number): void;
  readonly notes: ReadonlyCell<readonly number[]>;
  readonly level: ReadonlyCell<number>;
  readonly reports: {
    readonly [K in keyof Reports]: ReadonlyCell<Readonly<Record<string, unknown>>>;
  };
  readonly data: {
    readonly [K in Data]: PluginData;
  };
  readonly saved: PluginSaved<Saved>;
  record(options?: { maxSeconds?: number }): PluginRecording;
  start(): Promise<void>;
  dispose(): void;
}
```

| Member      | What it does                                                                                                                                           |
| ----------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `where`     | `"browser"`: this page plays it. `"daw"`: the page is the window of the plugin.                                                                        |
| `params`    | The knobs, as ordinary `Param`s: bind them to widgets or React as any other. The DAW's automation moves them too.                                      |
| `set()`     | Sets several knobs together, as a preset does.                                                                                                         |
| `hold()`    | Call when a drag on these knobs begins, and `release()` when it ends: the DAW then writes it as one gesture and does not pull the knob away meanwhile. |
| `noteOn()`  | Plays a note from the page. In a browser the first one starts the audio, so call it from a click or a key.                                             |
| `noteOff()` | —                                                                                                                                                      |
| `notes`     | The notes sounding, the DAW's included.                                                                                                                |
| `level`     | The loudest sample of the last thirtieth of a second.                                                                                                  |
| `reports`   | What each module's kernel has `report`ed, merged.                                                                                                      |
| `data`      | —                                                                                                                                                      |
| `saved`     | —                                                                                                                                                      |
| `record()`  | Records what the plugin puts out.                                                                                                                      |
| `start()`   | Starts the audio in a browser, from a click or a key; does nothing in a DAW.                                                                           |
| `dispose()` | —                                                                                                                                                      |

What `definePlugin` takes.

```typescript fragment: generated from the declarations
interface PluginDefinition<M extends Record<string, AnyModuleType>, P extends Record<string, ParamPath<M> | PluginParamOptions<ParamPath<M>>>> {
  kind: "instrument" | "effect";
  id: string;
  name: string;
  vendor?: string;
  description?: string;
  version?: string;
  voices: number;
  modules: M;
  settings?: {
    [K in keyof M]?: Partial<ValuesOf<ParamSpecs<M[K]>>>;
  } & {
    keys?: Partial<Record<keyof KeyParamSpecs, number>>;
  };
  cables: (
    jacks: {
      readonly [K in keyof M]: Jacks<M[K]>;
    } & {
      readonly keys: KeyJacks;
      readonly input: OutJacks & {
        tempo: JackRef;
        beat: JackRef;
      };
      readonly out: OutJacks;
    },
  ) => readonly PluginCable[];
  params: P;
  data?: Record<string, PluginDataSpec>;
  saved?: Json;
  window?: PluginWindowSpec;
  au?: {
    manufacturer: string;
    subtype: string;
  };
}
```

| Member        | What it does                                                                                                                                                                                                                                                                                                                                                                                                          |
| ------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `kind`        | An instrument takes notes. An effect receives stereo audio from the track.                                                                                                                                                                                                                                                                                                                                            |
| `id`          | A name of your own in reverse-domain form, `"com.example.mochi"`. DAW projects point at it: never change it after a release.                                                                                                                                                                                                                                                                                          |
| `name`        | What the DAW lists.                                                                                                                                                                                                                                                                                                                                                                                                   |
| `vendor`      | Who made it.                                                                                                                                                                                                                                                                                                                                                                                                          |
| `description` | One line about it.                                                                                                                                                                                                                                                                                                                                                                                                    |
| `version`     | `"1.2.3"`. Default `"0.0.1"`.                                                                                                                                                                                                                                                                                                                                                                                         |
| `voices`      | Notes that can sound at once, 1 to 16.                                                                                                                                                                                                                                                                                                                                                                                |
| `modules`     | The module types, by the name each has in the plugin.                                                                                                                                                                                                                                                                                                                                                                 |
| `settings`    | Starting values that differ from a module's own.                                                                                                                                                                                                                                                                                                                                                                      |
| `cables`      | Effects receive stereo audio at input.left and input.right. input.tempo and input.beat carry host BPM and quarter notes modulo four. The wiring. Each cable goes from an output jack to an input jack; cables into one jack add up, and one signal can go to a jack that takes one per voice; or in stereo from a whole module to the next, `[drive, echo]`; `keys` is where notes arrive and `out` is what is heard. |
| `params`      | The knobs the DAW sees, by the name projects remember. Add new ones at the end; never rename or reorder after a release.                                                                                                                                                                                                                                                                                              |
| `data`        | Samples saved with the project.                                                                                                                                                                                                                                                                                                                                                                                       |
| `saved`       | What the window keeps with the project beside knobs and data, such as a drawing before it is smoothed: any JSON value, given here as it is at the start. The sound does not see it.                                                                                                                                                                                                                                   |
| `window`      | The window. Without it the DAW shows its own sliders.                                                                                                                                                                                                                                                                                                                                                                 |
| `au`          | The two four-letter codes of an Audio Unit, each with a capital letter. Needed only for an AU; never change them after a release.                                                                                                                                                                                                                                                                                     |

Makes the plugin's modules in `context` and wires them, for a render or a graph of your own. A page uses `openPlugin` instead.

```typescript fragment: generated from the declarations
function wirePlugin(plugin: Plugin, context: BaseAudioContext, destination?: AudioNode): Promise<WiredPlugin>;
```

<!-- /api -->

## Exports

Every name below is exported by the entry named in its heading, and nothing else is. `pnpm check:exports` fails when a list and the package's built declarations differ; `node scripts/check-exports.mjs --write` regenerates it.

### `@audiorective/plugin`

```text
values: PluginDefinitionError, definePlugin, openPlugin, wirePlugin
types: JackRef, Json, KeyJacks, OpenPluginOptions, OutJacks, ParamPath, Plugin, PluginCable, PluginData, PluginDataSpec,
  PluginDefinition, PluginHandle, PluginHold, PluginParamInfo, PluginParamOptions, PluginParams, PluginRecording,
  PluginSamples, PluginSaved, PluginWindowSpec, StereoRef, WiredPlugin
```

### `@audiorective/plugin/build`

```text
values: KernelError, buildPlugin, checkPlugin, generateSynth, inlinePage, loadPlugin
types: BuildPluginOptions, PluginFormat
```

## Common errors

A definition with faults throws one `PluginDefinitionError` that lists them all, each with the place and what to write instead. `audiorective-plugin check` does the same for kernels that have no C version (`KernelError`).

| Message                                                                                     | Cause                                                                           | Fix                                                                                                          |
| ------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| `cables: … -> …: … carries … voices and … takes one signal; mix them with a VoiceMix first` | A jack with one signal per voice goes into a jack that takes one                | Put a `VoiceMix` between them                                                                                |
| `cables: … is a loop; a plugin cannot have one yet`                                         | Cables lead back to where they began                                            | Put the feedback inside one `dsp()` module                                                                   |
| `…: … is not a dsp() module, so it has no plugin version. Use a module defined with dsp`    | The module is made of browser nodes or a worklet of its own                     | Write it with [`dsp()`](./modules.md), or use one of `@audiorective/effects/modules`                         |
| `…: "…" stays outside the page, and a plugin window cannot fetch it. …`                     | The page names a file by an address, such as a font or a script of another site | Use a relative script or stylesheet, or a `data:` URL                                                        |
| `…: shared() must return a plain object of numbers, booleans or numeric arrays`             | The shared model uses a class or another unsupported value.                     | Store numeric fields directly on an object and move methods to prelude functions.                            |
| `openPlugin: a recording is already running; stop it first`                                 | `record()` while the last take runs                                             | Call `stop()` on it, or wait for `done`                                                                      |
| `openPlugin: maxSeconds must be above 0 and at most 120; got …`                             | A longer or empty recording                                                     | Pass 120 at most                                                                                             |
| `The plugin was closed.`                                                                    | An `AbortError`: `done` of a recording when `dispose()` came first              | Nothing to do; the page is gone                                                                              |
| `…: its default export is not a plugin; write "export default definePlugin({ ... })"`       | The file has no default export, or another one                                  | Export the definition as the default                                                                         |
| `audiorective-plugin check <plugin.ts> …`                                                   | The command got no file, or a word other than `check` and `build`               | Run one of the two lines it prints                                                                           |
| `Unknown or empty option …`                                                                 | Unknown flag or missing value                                                   | Give `--formats` and `--out` a value. Use `--installer` alone on build.                                      |
| `Use build --installer --target all on a Mac or Windows`                                    | Unsupported target or missing installer flag                                    | Use both flags together on macOS or Windows                                                                  |
| `Windows needs vst3 or clap in --formats`                                                   | No Windows format selected                                                      | Include vst3 or clap                                                                                         |
| `Remote build needs …`                                                                      | Missing format, project setup or pushed sources                                 | Set AU codes if using AU, set up the other platform and push all inputs to origin                            |
| `Remote build failed at …`                                                                  | The runner did not succeed                                                      | Open the printed run and inspect the failed step                                                             |
| `Remote build timed out. Check GitHub Actions …`                                            | The workflow did not start or finish in time                                    | Check Actions permissions and the run before retrying                                                        |
| `Remote build returned an invalid installer`                                                | Unexpected package header                                                       | Check the workflow and its output                                                                            |
| `An installer needs at least one desktop format`                                            | No desktop format selected                                                      | Include VST3, AU or CLAP                                                                                     |
| `Installers require macOS or Windows`                                                       | Unsupported build system                                                        | Build on macOS or Windows x64                                                                                |
| `The installer needs a reverse-domain plugin id and a numeric x.y.z version`                | Invalid receipt details                                                         | Use e.g. `com.example.beep` and `1.0.0`                                                                      |
| `The plugin name or vendor contains unsupported installer characters`                       | Unsafe filename or installer text                                               | Remove path separators, double quotes, dollar signs, backticks and control characters                        |
| `There is no format "…"; there is …`                                                        | A name `--formats` does not know                                                | Use `vst3`, `au`, `clap` or `webclap`, with commas and no spaces                                             |
| `An AU can only be built on a Mac`                                                          | `au` on another system                                                          | Leave it out there                                                                                           |
| `An AU needs its two codes: …`                                                              | The definition has no `au`                                                      | Add `au: { manufacturer: "Abcd", subtype: "Efgh" }` and never change them after a release                    |
| `… needs …, which did not start: …`                                                         | cmake, or zig for a WebCLAP, is not installed or not on the path                | Install it; for zig, `AUDIORECTIVE_ZIG` can name it                                                          |
| `The build ended without …`                                                                 | The compiler made no file of that name                                          | Delete the folder of compiled files (`audiorective-plugin` in the system's temporary folder) and build again |
