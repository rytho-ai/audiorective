---
title: WebCLAP host
---

`@audiorective/host/webclap` runs one WebCLAP bundle in an `AudioWorklet`. A bundle supplies `module.wasm` and, when present, a webview editor. You own the `AudioContext`, the output route, the bundle URL and the editor's iframe. The package includes the worklet host, but no plug-in catalogue. The [studio](https://github.com/rytho-ai/audiorective/blob/main/apps/daw-studio/README.md) bundles open-webclap's MIT-licensed Oxo Synth2 as its default instrument.

```typescript
import { effect } from "@audiorective/core";
import { WebClapHost } from "@audiorective/host/webclap";

const host = await WebClapHost.load(context, {
  url: "/plugin/oxo-synth2.wclap",
  pluginId: "com.oxo.music.oxosynth2",
  // Serve the worklet copied from @audiorective/host/dist.
  workletUrl: "/assets/webclap-worklet.js",
});
host.output.connect(mixGain);
const on = host.noteOn(60, { velocity: 0.8, when: context.currentTime + 0.1 });
host.noteOff(60, context.currentTime + 0.5);
// on.cancel() revokes a future event; host.allNotesOff() releases every sounding note and clears scheduled MIDI messages.

const state = await host.saveState();
await host.loadState(state);
const detach = host.hasEditor ? await host.mountEditor(iframe) : undefined;
// On teardown: detach?.(); host.dispose();
```

The [Studio app](https://github.com/rytho-ai/audiorective/blob/main/apps/daw-studio/src/views/devices/webclap.ts) shows a working setup. `noteOn`, `noteOff` and `scheduleMidi` return a handle for Clock's `window.own(handle, when)`. The [Reference](#reference) lists the load options.

### Serve the worklet and bundles from a Vite app

The host loads the worklet module (`workletUrl`) and a bundle directory (`url`) over HTTP from the app's origin.

1. Copy the worklet into `public/`: `cp node_modules/@audiorective/host/dist/webclap-worklet.js public/webclap-worklet.js`. Do not import it through Vite.
2. Put each bundle directory in `public/`, for example `public/plugin/oxo-synth2.wclap/module.wasm` (plus its `ui/` folder when it has an editor).
3. Pass the root-relative URLs: `workletUrl: "/webclap-worklet.js"` to `WebClapHost.load` or `WorkspaceOptions`, and `url: "/plugin/oxo-synth2.wclap"` as the bundle (`bundleUrl` on `addDevice` and `addWebClapDevice`, and `resolveBundle` when opening a file). Under a Vite `base`, prefix both with `import.meta.env.BASE_URL`.
4. Serve `.wasm` as `application/wasm`, and send the cross-origin isolation headers when the module declares shared memory (in Vite, `server.headers` and `preview.headers`).

Keep the copied worklet in step with the installed package version, for example with a `predev` and `prebuild` copy script.

## Play notes

`WebClapHost` has the same note methods as a core `Sampler`, so it is an `Instrument` for [`MidiClip` and `MidiKeyboard`](./midi.md) (`new MidiClip(notes, { instrument: host })`, `MidiKeyboard.open(context, { instrument: host })`) with no adapter.

- `noteOn(note, { velocity?, when?, channel? })` plays a note and `noteOff(note, when?)` releases it.
- `scheduleMidi(bytes, when)` sends any other raw message, such as a controller, program change or pitch bend.
- `allNotesOff()` releases every sounding note and drops scheduled MIDI messages not yet played.

## Timed parameter values

`host.scheduleParam(id, value, when)` sets a CLAP parameter to a value at an exact audio time, live and in an offline render alike. `host.scheduleParams(id, points)` takes many `{ when, value }` pairs of one parameter and returns a `WebClapParamRun` with `cancel()` and `cancelFrom(when)`. An automation lane plays through it ([parameter automation](./daw-mixing.md#parameter-automation)). Neither changes `host.params[id]`.

## Parameters and state

`host.params` holds one `Param<number>` per CLAP parameter, keyed by CLAP ID as a decimal string (`host.params["7"]`). Writing `.value` sends the value to the plug-in, and the plug-in's own changes update the Param. `host.parameterInfo` lists the metadata. Use `host.param(id)` when the ID is held in a variable.

```ts
const amount = host.params["2"]; // An ID provided by the plug-in.
const detachControl = effect(() => {
  slider.valueAsNumber = amount.value;
});
slider.oninput = () => {
  amount.value = slider.valueAsNumber;
};
// On teardown: detachControl(); slider.oninput = null;
```

`saveState()` returns opaque bytes, and `loadState(bytes)` restores them and updates the Params. Show `host.cells.error` to the user when a plug-in reports an error.

## Show the plug-in's editor

`mountEditor` puts the plug-in's own page in your iframe. Give the frame the size in `host.cells.editorSize`, which the plug-in names when it opens and can change later. An editor in a smaller frame is cut off.

```ts
const unmount = await host.mountEditor(iframe);
const stopSizing = effect(() => {
  const size = host.cells.editorSize.value;
  if (size) Object.assign(iframe.style, { width: `${size.width}px`, height: `${size.height}px` });
});
// On teardown: stopSizing(); unmount();
```

## Select a device in a bundle

Pass `pluginId` (or `pluginIndex`) to `WebClapHost.load` to pick one plug-in from a bundle's `module.wasm`. Workspace uses the saved CLAP ID when it opens a project.

The host covers one plug-in per AudioWorklet, MIDI input, stereo output, CLAP state and the webview bridge. Test other layouts and extensions with your bundle before relying on them.

## Memory per plug-in

A plug-in may use up to 256 MB. Pass `maxMemoryMB` to `WebClapHost.load` for one that keeps large samples in memory. The browser sets the whole amount aside for each plug-in that imports shared memory, so a high limit leaves room for fewer plug-ins in a page, in Safari above all.

## Reference

<!-- api: host/webclap WebClapHost WebClapBundle WebClapDescriptor WebClapParameter WebClapParams WebClapParamAccess WebClapEvent WebClapParamRun -->
<!-- Generated by `node scripts/gen-api.mjs --write` from the declarations of @audiorective/host. Edit the JSDoc in packages/host/src, not this block. -->

Browser host for one WebCLAP plug-in: an AudioProcessor (`host.connect(context.destination)`) that plays notes with the `Sampler` shape (`noteOn(note, { velocity, when })`, `noteOff(note, when)`), so a `MidiClip` or `MidiKeyboard` takes it as `instrument`. Each CLAP parameter is a `Param<number>` in `params`, keyed by its CLAP id (`host.params["7"].value`); writes reach the plug-in and the plug-in's own changes update the Param. Each Param has `.value`, `$`, `label` (the CLAP name), `min`, `max` and `step`; its initial value is the plug-in's value at load. Changes the plug-in reports, such as edits in its editor or its own automation, update the Param and its observers without being echoed back. `step` is 1 when the plug-in marks the parameter stepped (a choice or switch) and absent when it is continuous. The registry holds the parameter ids reported at load; parameters the plug-in adds later do not appear in `params`. Pass `pluginId` or `pluginIndex` to `load` to choose one plug-in from a bundle. The host covers one AudioWorklet instance per plug-in, MIDI note and control input, stereo audio output, CLAP state and the webview bridge; other ports, effect input layouts, multi-bus routing and arbitrary CLAP extensions need compatibility testing. `noteOn`, `noteOff` and `scheduleMidi` take absolute `AudioContext` seconds and return a handle for Clock's `window.own(handle, when)`. `host.latency` is the plug-in's reported latency in samples; an application that uses raw `.connect()` owns any path delay compensation. `host.cells.error` holds the latest plug-in `"error"` message as an `Error` (null until one arrives), whether or not a call was waiting. A plug-in `"error"` message and `dispose()` reject the callers still waiting on `saveState()`, `loadState()` or `mountEditor()` instead of leaving them to time out. `dispose()` also calls `allNotesOff()`.

```typescript fragment: generated from the declarations
class WebClapHost extends AudioProcessor<
  WebClapParams,
  {
    parameterInfo: ReadonlyCell<readonly WebClapParameter[]>;
    error: ReadonlyCell<Error | null>;
    editorSize: ReadonlyCell<WebClapEditorSize | null>;
  }
> {
  readonly params: WebClapParamAccess;
  readonly node: AudioWorkletNode;
  readonly bundleUrl: string;
  readonly descriptor: WebClapDescriptor;
  readonly hasEditor: boolean;
  get parameterInfo(): readonly WebClapParameter[];
  param(id: number | string): Param<number> | undefined;
  static load(context: AudioContext, bundle: WebClapBundle): Promise<WebClapHost>;
  get input(): AudioNode;
  get output(): AudioNode;
  noteOn(
    note: number,
    options?: Readonly<{
      velocity?: number;
      when?: number;
      channel?: number;
    }>,
  ): WebClapEvent;
  noteOff(note: number, when?: number): WebClapEvent;
  scheduleMidi(data: Uint8Array | readonly number[], when: number): WebClapEvent;
  scheduleParam(id: number | string, value: number, when: number): WebClapEvent;
  scheduleParams(
    id: number | string,
    points: readonly Readonly<{
      when: number;
      value: number;
    }>[],
  ): WebClapParamRun;
  allNotesOff(): void;
  messagesHandled(): Promise<void>;
  saveState(): Promise<Uint8Array<ArrayBuffer>>;
  loadState(bytes: Uint8Array): Promise<void>;
  mountEditor(frame: HTMLIFrameElement): Promise<() => void>;
  dispose(): void;
}
```

| Member                | What it does                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| --------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `params`              | CLAP parameters as `Param<number>`s keyed by CLAP id (string or number); an unknown id is `undefined`.                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `node`                | The AudioWorkletNode that runs the plug-in.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `bundleUrl`           | The URL the bundle was loaded from, as passed to `load`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `descriptor`          | The loaded plug-in's identity: CLAP ID, name, vendor and version.                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `hasEditor`           | True when the plug-in has a GUI that `mountEditor` can show.                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `parameterInfo`       | Tracked frozen parameter metadata in the plug-in's order (id, name, min, max, default, text, step); `host.params[String(info.id)]` is its live Param. Last reported by the plug-in; the same value as `cells.parameterInfo`. Live values are in `params`.                                                                                                                                                                                                                                                                              |
| `param()`             | The live Param of a CLAP parameter id (a number or its decimal string), or undefined when the plug-in has no such id. A literal id such as `host.params["7"]` is typed `Param<number>`; an id held in a `number` or `string` variable is `Param<number> \| undefined`, so use `param(id)` for the checked lookup.                                                                                                                                                                                                                      |
| `load()`              | Fetches the bundle, starts the plug-in in an AudioWorklet and resolves when it is ready. Rejects with the loader's error when the bundle or worklet cannot load.                                                                                                                                                                                                                                                                                                                                                                       |
| `input`               | The node that receives audio into the plug-in (an instrument plug-in ignores it).                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `output`              | The plug-in's audio output; connect it onward like any node.                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `noteOn()`            | Plays `note` (0-127) at `when` (audio seconds, default now) with `velocity` 0..1 (default 1) on `channel` 0-15 (default 0), sent as a MIDI note-on.                                                                                                                                                                                                                                                                                                                                                                                    |
| `noteOff()`           | Releases `note` at `when` (audio seconds, default now) on every channel it was started on.                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `scheduleMidi()`      | Sends raw MIDI bytes other than notes (controllers, program change, pitch bend) at `when`; `noteOn` and `noteOff` play notes.                                                                                                                                                                                                                                                                                                                                                                                                          |
| `scheduleParam()`     | Gives CLAP parameter `id` (a number or its decimal string) `value` (the plug-in's own units, from its `min` to `max`) at `when` (audio seconds): the plug-in receives a parameter value event whose time is the sample of `when` inside its render quantum, so the change lands to the sample on a live context and in an offline render alike. The `Param` for `id` is not changed, and the plug-in's own report of the value is not mirrored to it. A time already past is applied at the next quantum. Returns a cancellable event. |
| `scheduleParams()`    | `scheduleParam` for many values of one parameter in one message, in time order: one handle withdraws them all (`cancel`) or those from a time on (`cancelFrom`), which is how an automation lane reprograms itself. A plug-in parameter is an event, not a signal, so a ramp is a staircase of these values; round a stepped parameter to its grid before scheduling. Throws a RangeError for an unknown `id`, a value outside the parameter's range, a time that is not finite and non-negative, or times out of order.               |
| `allNotesOff()`       | Releases every sounding note now (MIDI All Notes Off on every channel) and drops scheduled MIDI messages not yet played; timed parameter values (`scheduleParam`) stay scheduled.                                                                                                                                                                                                                                                                                                                                                      |
| `messagesHandled()`   | Resolves once the worklet has handled every message posted before this call, without calling into the plug-in.                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `saveState()`         | The plug-in's state as bytes; pass them to `loadState` later to restore it. It also refreshes `parameterInfo` and `params` from the plug-in, so a parameter the plug-in changed inside (loading a preset in its own editor) is in them by the time the bytes arrive; a reported value that differs from one this host wrote and the plug-in has not confirmed yet is ignored (a plug-in that has processed no audio still reports the old value). Rejects on timeout or `dispose()`.                                                   |
| `loadState()`         | Restores bytes made by `saveState`, resolves once the plug-in has applied them and matching readback is confirmed; the reported parameter values then update the existing Params so controls reflect the loaded patch. Rejects on timeout or `dispose()`.                                                                                                                                                                                                                                                                              |
| `mountEditor()`       | Shows the plug-in's GUI in `frame`; returns a function that unmounts it. Throws when `hasEditor` is false. `cells.editorSize` then holds the size to give the frame.                                                                                                                                                                                                                                                                                                                                                                   |
| `dispose()`           | Unmounts the editor, stops the worklet and rejects pending state requests; safe to call twice.                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `cells.parameterInfo` | —                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `cells.error`         | —                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `cells.editorSize`    | The size the plug-in's editor asks for while it is mounted, and again whenever the plug-in resizes it; null before that and when it names none. Give the iframe this size, or the editor is cut off.                                                                                                                                                                                                                                                                                                                                   |

```typescript fragment: generated from the declarations
type WebClapBundle = Readonly<{
  url: string;
  pluginId?: string;
  pluginIndex?: number;
  workletUrl?: string;
  maxMemoryMB?: number;
}>;
```

| Member        | What it does                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| ------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `url`         | URL of the WebCLAP bundle directory, resolved by the browser. The host fetches `<url>/module.wasm` and, for the editor, `ui/`. Serve it from the app's origin, with `.wasm` as `application/wasm`. A module that declares shared memory also needs a cross-origin isolated page (`Cross-Origin-Opener-Policy: same-origin` and `Cross-Origin-Embedder-Policy: require-corp`).                                                                                                                         |
| `pluginId`    | Optional CLAP identifier to select the exact descriptor from the bundle's `module.wasm`; takes precedence over pluginIndex. Workspace saves it and uses it when it opens a project.                                                                                                                                                                                                                                                                                                                   |
| `pluginIndex` | Zero-based plug-in slot in factory order within the bundle, used when `pluginId` is omitted; defaults to 0.                                                                                                                                                                                                                                                                                                                                                                                           |
| `workletUrl`  | Optional processor-worklet URL. When omitted, the host resolves `webclap-worklet.js` beside its published JS module. Under a bundler such as Vite that default location no longer exists, so copy `node_modules/@audiorective/host/dist/webclap-worklet.js` into the app's static files and pass its root-relative URL (prefix `import.meta.env.BASE_URL` under a Vite `base`). The worklet has no imports, so it is a plain static file. Keep the copy in step with the installed package version.   |
| `maxMemoryMB` | The most memory the plug-in may use, in MB; 256 when omitted. It applies to a module that imports shared memory, as most ported plug-ins do. The browser sets the whole amount aside when the plug-in loads, so it decides how many fit in one page: Safari's engine holds about 13 at 2048 and more than 100 at 256. Raise it for a plug-in that keeps large samples in memory: one that needs more than its limit fails with the error its own code raises. The module's own maximum still applies. |

```typescript fragment: generated from the declarations
type WebClapDescriptor = Readonly<{
  id: string;
  name: string;
  vendor: string;
  version: string;
  features: readonly string[];
}>;
```

| Member     | What it does                                                              |
| ---------- | ------------------------------------------------------------------------- |
| `id`       | Stable CLAP plug-in identifier, distinct from a bundle URL or slot index. |
| `name`     | Human-readable plug-in display text supplied by its descriptor.           |
| `vendor`   | Vendor text supplied by the plug-in descriptor; may be empty.             |
| `version`  | Plug-in-reported version text; no semantic-version parsing is imposed.    |
| `features` | CLAP feature identifiers advertised by the plug-in; may be empty.         |

The CLAP wire shape: numeric `id`, `name` and `defaultValue` differ from `ParamSpec`, so only the range is shared.

```typescript fragment: generated from the declarations
type WebClapParameter = ValueRange &
  Readonly<{
    id: number;
    name: string;
    defaultValue: number;
    value: number;
    text: string;
    flags?: number;
    step?: number;
  }>;
```

| Member         | What it does                                                                                                                         |
| -------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| `min`          | Inclusive lower bound in the value's native units.                                                                                   |
| `max`          | Inclusive upper bound in the value's native units.                                                                                   |
| `id`           | Numeric CLAP parameter identifier; registry keys use its decimal string form.                                                        |
| `name`         | Human-readable control text supplied by the plug-in.                                                                                 |
| `defaultValue` | Plug-in's initial amount in its native parameter units, within min..max.                                                             |
| `value`        | Current amount in the plug-in's native parameter units, within min..max.                                                             |
| `text`         | Plug-in-formatted current value; may include units or an enumerated choice.                                                          |
| `flags`        | Optional CLAP parameter bitmask; bit 0 marks stepped values.                                                                         |
| `step`         | Editing granularity: 1 when the plug-in marks the parameter stepped (`CLAP_PARAM_IS_STEPPED`, flag bit 0), else absent (continuous). |

CLAP parameter registry: one `Param<number>` per CLAP parameter id, keyed by the id as a decimal string.

```typescript fragment: generated from the declarations
type WebClapParams = Record<`${number}`, Param<number>>;
```

`host.params`: a literal id (`params["7"]`) is a `Param<number>`; an id held in a `string` or `number` variable (`params[info.id]`) is `Param<number> | undefined`, because the plug-in may not have it. (`WebClapParams` stays the processor's registry type: a core registry cannot carry a string index signature.)

```typescript fragment: generated from the declarations
type WebClapParamAccess = WebClapParams & {
  readonly [id: string]: Param<number> | undefined;
  readonly [id: number]: Param<number> | undefined;
};
```

```typescript fragment: generated from the declarations
type WebClapEvent = CancellableEvent;
```

| Member    | What it does                                                                                                                                                                                                            |
| --------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `cancel`  | `time` is the audio-context time, in seconds, the retraction takes effect (a scheduler's `cancelFrom(time)`, or now for a transport change or refresh); an event that is already sounding may stop at it. Omitted: now. |
| `onEnded` | Registers a notification when the owned event finishes or is cancelled.                                                                                                                                                 |

A run of timed parameter values (`scheduleParams`): `cancel()` withdraws all of them. `onEnded` fires once the last one has been given to the plug-in.

```typescript fragment: generated from the declarations
type WebClapParamRun = WebClapEvent & {
  cancelFrom(when: number): void;
};
```

| Member       | What it does                                                                                                                                                                                                            |
| ------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `cancel`     | `time` is the audio-context time, in seconds, the retraction takes effect (a scheduler's `cancelFrom(time)`, or now for a transport change or refresh); an event that is already sounding may stop at it. Omitted: now. |
| `onEnded`    | Registers a notification when the owned event finishes or is cancelled.                                                                                                                                                 |
| `cancelFrom` | Withdraws the values of the run at or after `when` (audio seconds) and keeps the earlier ones.                                                                                                                          |

<!-- /api -->

## Exports

Every name below is exported by the entry named in its heading, and nothing else is. `pnpm check:exports` fails when a list and the package's built declarations differ; `node scripts/check-exports.mjs --write` regenerates it.

### `@audiorective/host/webclap`

```text
values: WebClapHost
types: WebClapBundle, WebClapDescriptor, WebClapEditorSize, WebClapEvent, WebClapParamAccess, WebClapParamRun,
  WebClapParameter, WebClapParams
```

## Common errors

Repeated editor mounting, state requests after disposal, pending requests interrupted by disposal and MIDI scheduling after disposal use `DOMException` with `name === "InvalidStateError"`. Worklet response expiry and state-confirmation exhaustion use `name === "TimeoutError"`. Numeric MIDI limits retain `RangeError`; HTTP and plug-in failures remain ordinary `Error`. In the MIDI error row, the same message also reports an already disposed host; create a new host before scheduling.

| Message                                                                                                                                                             | Cause and fix                                                                                                                                                                                                                                               |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `WebCLAP bundle HTTP …`                                                                                                                                             | `module.wasm` was not served at `<bundle URL>/module.wasm`; check the URL and deployment assets.                                                                                                                                                            |
| `WebCLAP host response timed out.`                                                                                                                                  | The worklet or plug-in did not answer; check worklet loading, WASM compatibility and browser console errors.                                                                                                                                                |
| `WebCLAP state did not settle after load.`                                                                                                                          | The plug-in did not report the requested state; keep its original state bytes and check the bundle/version.                                                                                                                                                 |
| `WebCLAP state needs bytes.`                                                                                                                                        | Pass opaque state to `loadState()` as a `Uint8Array`.                                                                                                                                                                                                       |
| `WebCLAP plug-in has no editor.`                                                                                                                                    | The CLAP plug-in has no webview; show parameters or a generic editor instead.                                                                                                                                                                               |
| `WebCLAP editor is already mounted.`                                                                                                                                | Detach the current iframe before mounting another one.                                                                                                                                                                                                      |
| `WebCLAP note must be an integer 0-127.`                                                                                                                            | `noteOn()` or `noteOff()` got a non-integer or out-of-range note. Pass a MIDI note number 0-127.                                                                                                                                                            |
| `WebCLAP velocity must be 0..1.`                                                                                                                                    | `noteOn()` velocity is outside 0..1 (not a MIDI 0-127 byte). Pass a fraction.                                                                                                                                                                               |
| `WebCLAP channel must be an integer 0-15.`                                                                                                                          | `noteOn()` channel is outside 0-15.                                                                                                                                                                                                                         |
| `WebCLAP MIDI needs a finite non-negative audio time.`                                                                                                              | Schedule with an absolute, non-negative `AudioContext` time.                                                                                                                                                                                                |
| `WebCLAP parameter schedule needs a known id, finite values from its min to max and non-negative times in order.`                                                   | `scheduleParam` or `scheduleParams` got an id the plug-in does not have, a value outside the parameter's `min`..`max`, a time that is not finite and non-negative, times out of order, or no points. Read `host.parameterInfo` for the ids and ranges.      |
| `WebCLAP parameter schedule needs a live host.`                                                                                                                     | The host is disposed; load a new one before scheduling parameter values.                                                                                                                                                                                    |
| `WebCLAP parameter needs a finite value.`                                                                                                                           | `host.params[id].value` was set to NaN or Infinity; the Param reverts to its last good value. Pass a finite number within `min`..`max`.                                                                                                                     |
| `WebCLAP plug-in error: …`                                                                                                                                          | The plug-in reported an error while a `saveState()`, `loadState()` or `mountEditor()` call was pending; the message follows the colon. `host.cells.error` holds the same text even when no call was pending. Check the plug-in's console output and bundle. |
| `WebCLAP host is disposed.`                                                                                                                                         | Create a new host instance before requesting state or opening an editor. Pending `saveState()`/`loadState()`/`mountEditor()` calls reject with this message when `dispose()` runs.                                                                          |
| `WebCLAP bundle has no plug-in with ID …` / `WebCLAP bundle has no plug-in at index …`                                                                              | Check the bundle's descriptor IDs or the zero-based index. `load` rejects with this one-line `message`; the worklet's stack is in the error's `stack` and `cause`, so show `message` to a person and log `cause` for a bug report.                          |
| `WebCLAP supports one imported memory alongside function imports.` / `WebCLAP imported memory must use WASM32 limits.` / `WebCLAP memory import could not be read.` | Use a compatible WebCLAP WASM32 build with its supported imports.                                                                                                                                                                                           |
| `WebCLAP returned an invalid string pointer.`                                                                                                                       | The plug-in returned invalid metadata. Check the bundle and try a compatible build.                                                                                                                                                                         |
