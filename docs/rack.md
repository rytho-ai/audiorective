---
title: Rack
---

A patch as plain JSON, and a rack that keeps a live graph of [modules](./modules.md) equal to it, from `@audiorective/rack`. Use it for a modular synth, a user-routed graph, or anything where the saved state is a list of modules and the wires between them. The ready-made modules are in [`@audiorective/synth`](./synth.md), and the agent tools in `@audiorective/rack/mcp`.

## A patch

```typescript
import type { Patch } from "@audiorective/rack";

const patch: Patch = {
  version: 1,
  modules: [
    { id: "osc", type: "vco", params: { frequency: 110 } },
    { id: "amp", type: "vca", params: { level: 0.8 } },
  ],
  cables: [{ from: "osc.saw", to: "amp.in" }],
};
```

Read a patch from a file or an agent with `validatePatch` (the shape), then `checkPatch(patch, catalog)` (types, params and cables, without an engine). `layoutPatch(patch, catalog)` returns a place on the canvas for every module without writing the patch.

## App data

A patch carries what an app keeps with it and the engine never reads: cable colors, a title, a nickname per module. Put it in `Patch.app`, `PatchModule.app` or `Cable.app`, one key per concern:

```typescript
import type { Patch } from "@audiorective/rack";

const patch: Patch = {
  version: 1,
  app: { title: "Bass line", view: { zoom: 1.5 } },
  modules: [{ id: "osc", type: "vco", app: { nickname: "Sub" } }],
  cables: [{ from: "osc.saw", to: "amp.in", app: { color: "#e8a33d" } }],
};
```

Change it with `rack.setApp(target, app)`; the sound does not change.

## createRack

```typescript
import { AudioEngine, cell, createCatalog } from "@audiorective/core";
import { createRack, emptyPatch, type Patch } from "@audiorective/rack";
import { Env, Lfo, Vca, Vco } from "@audiorective/synth";

declare const context: AudioContext;
const catalog = createCatalog([Vco, Vca, Env, Lfo]);
await catalog.load(context); // every module is built synchronously after this
const engine = new AudioEngine(context);
const patch = cell<Patch>(emptyPatch());
const rack = createRack({ engine, catalog, patch, output: "vca" });

rack.add("vco", { id: "osc", params: { frequency: 110 } });
rack.add("vca", { id: "amp", params: { level: 0.8 } });
rack.connect({ from: "osc.saw", to: "amp.in" });
rack.setParam("amp.level", 0.5);
const amp = rack.module("amp", Vca); // typed as a Vca, not a bare Module
```

`createRack` builds each module with `catalog.create`, so a type given as [`catalogEntry(Type, options)`](./modules.md#construction-options-in-a-catalog) starts from its options. Name the module types that reach the speakers with `output`, or wire outputs yourself.

- **The patch is the complete saved state.** A knob moved on a module is written back into `patch`, and a change of `patch` is applied to the modules.
- **Edits** are the rack's verbs (`add`, `remove`, `connect`, `disconnect`, `setParam`, `move`, `setApp`, and `check` for a dry run). Each returns a verdict, `{ ok: true }` or `{ ok: false, reason, message }`. Nothing is clamped: a value outside a param's range is refused.
- **`rack.problems`** lists what in the patch could not be built or wired. A patch loaded from a file can hold a loop or an unknown type, and the rest of it still plays.

## Under a host

A DAW track, an app's own store or an offline render owns its patch. A rack under a host takes `host: { context, destination }` (any `BaseAudioContext`, an `OfflineAudioContext` renders it; the destination is the track's input node) and `apply` in place of `engine`:

```typescript
import { cell } from "@audiorective/core";
import { createRack, emptyPatch, type Patch } from "@audiorective/rack";
import { Vca, Vco } from "@audiorective/synth";
import { createCatalog } from "@audiorective/core";

declare const context: OfflineAudioContext;
const catalog = createCatalog([Vco, Vca]);
await catalog.load(context);
const hostPatch = cell<Patch>(emptyPatch());
const rack = createRack({
  catalog,
  host: { context, destination: context.destination },
  patch: hostPatch,
  output: "vca",
  apply: (edit, next) => {
    // the host's own command and undo go here; return a string to refuse
    hostPatch.value = next;
  },
});
```

The rack only follows the host's patch. A knob moved on a module is not written back. An edit such as `rack.connect` or an agent's tool call goes to `apply`, and a returned string refuses it.

### Audio in and out of a hosted rack

A rack that processes a host's audio (a DAW track's insert) takes it in through `AudioIn` and sends it on through `AudioOut`. Put both in the catalog, name them in `input` and `output`, and pass the node that feeds the rack as `host.input`:

```typescript
import { cell, createCatalog } from "@audiorective/core";
import { AudioIn, AudioOut, createRack, emptyPatch, type Patch } from "@audiorective/rack";

declare const context: OfflineAudioContext;
declare const trackInput: AudioNode;
const catalog = createCatalog([AudioIn, AudioOut]);
await catalog.load(context);
const patch = cell<Patch>({
  ...emptyPatch(),
  modules: [
    { id: "in", type: "audio-in" },
    { id: "out", type: "audio-out" },
  ],
  cables: [{ from: "in.out", to: "out.in" }],
});
const rack = createRack({
  catalog,
  host: { context, destination: context.destination, input: trackInput },
  patch,
  input: AudioIn.type,
  output: AudioOut.type,
  apply: (_edit, next) => void (patch.value = next),
});
```

`AudioOut` also takes a polyphonic cable on its `voices` jack, so a synth patch (`MidiToCv`, `Vco`, `Env`, `Vca`) ends in the same module. The rack's own graph does not delay one cable against another, so a host that needs the patch's delay (a DAW insert) adds up the `latency` of the modules on the path from an input to an output itself.

A host that wants the edits without a rack uses `rackEdits(catalog)`, pure functions over patch data. `createRack` runs the same ones.

## Agent tools

`rackTools(rack, options?)` from `@audiorective/rack/mcp` returns the tools an agent needs to read and edit a rack, ready for `connectMcpBridge`. Pass `notes` to state the signal convention of your modules:

```typescript
import { connectMcpBridge } from "@audiorective/mcp/page";
import { rackTools } from "@audiorective/rack/mcp";
import type { Rack } from "@audiorective/rack";

declare const rack: Rack;
const tools = [
  ...rackTools(rack, { notes: "Pitch is 1 per octave, 0 = C4. Gates are 0 or 1.", ignore: ["scope"] }),
  // your own tools: listen, save, undo...
];
connectMcpBridge(tools, "ws://127.0.0.1:7793");
```

A hosted rack can take a second signal, a key, through `SidechainIn` and `host.sidechain`. A DAW rack insert uses it for the key another track sends ([sidechains between tracks](./daw-mixing.md#sidechains-between-tracks)).

## Reference

### Patch data

<!-- api: rack Patch PatchModule Cable AppData JsonValue JackRef ParamRef ParamValue Position PatchProblem RackVerdict RefusalReason emptyPatch PATCH_VERSION validatePatch checkPatch checkCable layoutPatch panelHeight PANEL_WIDTH isModuleId splitRef -->
<!-- Generated by `node scripts/gen-api.mjs --write` from the declarations of @audiorective/rack. Edit the JSDoc in packages/rack/src, not this block. -->

A patch: the modules, their params and the cables between their jacks, as plain JSON. It is the complete saved state of a rack.

```typescript fragment: generated from the declarations
interface Patch {
  version: 1;
  modules: PatchModule[];
  cables: Cable[];
  layout?: Record<string, Position>;
  app?: AppData;
}
```

| Member    | What it does                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| --------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `version` | The version of this shape.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `modules` | The modules, in the order they were added.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `cables`  | The cables. Order does not matter for sound; it decides which of two cables that cannot both exist is the one reported.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `layout`  | Where each module sits on an editor's canvas, by module id. Optional and never part of the sound: a patch made in code or by an agent has none, and `layoutPatch` fills the missing positions. Positions of modules the patch does not have are dropped by `validatePatch`.                                                                                                                                                                                                                                                                                                                               |
| `app`     | The app's own data, which the patch carries and the engine never reads: cable colours, a title, the settings of an editor. It is a JSON object (`validatePatch` refuses anything that is not plain JSON, and copies it), kept by `validatePatch`, `createRack` (also under a host), `rackEdits`, a DAW's rack insert and patch instrument (saved, undone and redone with the song) and passed through by `rackTools`' `read_patch`. A module and a cable have an `app` of their own; `rack.setApp` changes one. Keep it small and put one key per concern, so two apps that share a patch do not collide. |

One module of a patch.

```typescript fragment: generated from the declarations
interface PatchModule {
  id: string;
  type: string;
  params?: Record<string, ParamValue>;
  app?: AppData;
}
```

| Member   | What it does                                                                                                                          |
| -------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| `id`     | Names the module in cables, in verdicts and in saved data; unique in the patch.                                                       |
| `type`   | The `type` of a module type in the catalog.                                                                                           |
| `params` | The params the patch states, by name. A param left out has the module type's default.                                                 |
| `app`    | The app's own data on this module (a nickname, a panel colour): JSON, kept by every edit and never read by the rack. See `Patch.app`. |

One cable: from an output jack to an input jack.

```typescript fragment: generated from the declarations
interface Cable {
  from: JackRef;
  to: JackRef;
  depth?: number;
  app?: AppData;
}
```

| Member  | What it does                                                                                                                                                          |
| ------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `from`  | The output jack the cable leaves.                                                                                                                                     |
| `to`    | The input jack it ends on.                                                                                                                                            |
| `depth` | A gain on the cable, default 1: 0.5 halves the signal, a negative number inverts it. A cable into a control input moves its param by the jack's own depth times this. |
| `app`   | The app's own data on this cable (its colour, a label): JSON, kept with the cable by every edit and never read by the rack. See `Patch.app`.                          |

An app's own data on a patch, a module or a cable: a JSON object (an app names its keys, such as `{ color: "#e8a33d" }`). The engine never reads it.

```typescript fragment: generated from the declarations
type AppData = {
  [key: string]: JsonValue;
};
```

JSON data: what an app may keep in a patch's `app` fields.

```typescript fragment: generated from the declarations
type JsonValue =
  | string
  | number
  | boolean
  | null
  | JsonValue[]
  | {
      [key: string]: JsonValue;
    };
```

`"moduleId.jackName"`, such as `"vco1.saw"`. A module id has no dot and no whitespace.

```typescript fragment: generated from the declarations
type JackRef = `${string}.${string}`;
```

`"moduleId.paramName"`, such as `"vcf1.cutoff"`. A jack and a param can share a name (`cutoff` is both); the place a reference is used says which it is.

```typescript fragment: generated from the declarations
type ParamRef = `${string}.${string}`;
```

The value of a param in a patch: a number, a choice or a toggle.

```typescript fragment: generated from the declarations
type ParamValue = number | string | boolean;
```

Where a module sits on a canvas, in pixels from the canvas origin: the top-left corner of its panel.

```typescript fragment: generated from the declarations
interface Position {
  x: number;
  y: number;
}
```

| Member | What it does                       |
| ------ | ---------------------------------- |
| `x`    | Pixels to the right of the origin. |
| `y`    | Pixels below the origin.           |

What a patch is wrong about, from `validatePatch` and `checkPatch`.

```typescript fragment: generated from the declarations
interface PatchProblem {
  module?: string;
  param?: string;
  cable?: Cable;
  reason: RefusalReason | "delay-free-loop" | "shape";
  message: string;
}
```

| Member    | What it does                                           |
| --------- | ------------------------------------------------------ |
| `module`  | The module the problem is about, when it is about one. |
| `param`   | The param, when it is about one.                       |
| `cable`   | The cable, when it is about one.                       |
| `reason`  | —                                                      |
| `message` | What is wrong and how to fix it.                       |

Why a rack or an edit refused something, and what to do about it. The `loop` verdict names the modules by id.

```typescript fragment: generated from the declarations
type RackVerdict =
  | {
      ok: true;
    }
  | {
      ok: false;
      reason: "delay-free-loop";
      message: string;
      modules: string[];
    }
  | {
      ok: false;
      reason: RefusalReason;
      message: string;
    };
```

The reasons other than a loop.

```typescript fragment: generated from the declarations
type RefusalReason =
  | "unknown-module"
  | "unknown-type"
  | "unknown-jack"
  | "unknown-param"
  | "unknown-cable"
  | "direction"
  | "voices"
  | "duplicate"
  | "range"
  | "id"
  | "refused";
```

An empty patch.

```typescript fragment: generated from the declarations
emptyPatch: () => Patch;
```

The version of the patch shape that `validatePatch` reads.

```typescript fragment: generated from the declarations
PATCH_VERSION = 1;
```

Checks that a value read from outside (a file, a message, an agent) has the shape of a patch, and returns a clean copy or every thing that is wrong, each naming where. It knows nothing of the catalog: types, params, jacks and loops are `checkPatch`'s.

```typescript fragment: generated from the declarations
function validatePatch(raw: unknown):
  | {
      ok: true;
      patch: Patch;
    }
  | {
      ok: false;
      problems: PatchProblem[];
    };
```

Everything wrong with a patch, at the level of data and without an engine: unknown types, unknown or out-of-range params, and each cable that cannot exist, in order (a cable is judged against the cables before it, so the one that closes a loop is the one reported). An empty list means every module and cable can be built. This is the check for a saved patch that no engine holds yet.

```typescript fragment: generated from the declarations
function checkPatch(patch: Patch, catalog: Catalog): PatchProblem[];
```

Dry run of one cable against the modules of `patch`, at the level of data: the modules and jacks exist, the cable leaves an output and ends on an input, a `voices` output does not feed a single-signal input, the cable is not already there, and it closes no loop in which every module path is declared delay-free. The rule is the one `defineGraph` runs on live nodes; this needs no engine. `without` leaves a cable out of the question (one being moved).

```typescript fragment: generated from the declarations
function checkCable(patch: Patch, catalog: Catalog, cable: Cable, without?: Cable): RackVerdict;
```

Where every module of `patch` sits: the positions the patch states, and for each module without one a place in a column by signal flow (a module nothing is patched into is in the first column, any other one column right of the deepest module that feeds it), stacked down the column. A pure function of the patch and the catalog, so the same patch is laid out the same way every time; it never writes the patch.

```typescript fragment: generated from the declarations
function layoutPatch(patch: Patch, catalog: Catalog): Record<string, Position>;
```

The height `layoutPatch` assumes for a panel: the title, a row per jack pair, a row of up to four knobs per four and a select for a choice param.

```typescript fragment: generated from the declarations
function panelHeight(description: ModuleDescription | undefined): number;
```

The width of a module panel, in pixels, that `layoutPatch` spaces columns by.

```typescript fragment: generated from the declarations
PANEL_WIDTH = 212;
```

True for a string that can be a module id (not empty, no dot, no whitespace).

```typescript fragment: generated from the declarations
isModuleId: (id: unknown) => id is string
```

Splits `"module.thing"` at its dot, or returns undefined when it is not one.

```typescript fragment: generated from the declarations
function splitRef(ref: unknown):
  | {
      module: string;
      name: string;
    }
  | undefined;
```

<!-- /api -->

### Rack

<!-- api: rack createRack Rack RackOptions RackBaseOptions StandaloneRackOptions HostedRackOptions AddResult -->
<!-- Generated by `node scripts/gen-api.mjs --write` from the declarations of @audiorective/rack. Edit the JSDoc in packages/rack/src, not this block. -->

Keeps a graph of live modules equal to a patch: a module for each entry of `patch.modules` (kept while its id and type stay), a cable for each entry of `patch.cables` that can exist (faded in and out, with its `depth` as a gain), and each param at the value the patch states. The patch is the complete saved state: standalone, every edit and every knob moved on a module is written into it; under a host (`host` and `apply` instead of `engine`) the host owns it, and the rack only follows. `problems` lists what could not be wired. The patch keeps what was written: a loaded file's `params: {}` stays empty and `1234.5678` stays `1234.5678` (the 32-bit twin an `AudioParam` reads back is never written), and only `rack.add` fills a new module's defaults. Under a host, `rack.dispose()` leaves the host's context and destination alone.

```typescript fragment: generated from the declarations
function createRack(options: RackOptions): Rack;
```

A running rack: a graph of live modules kept equal to a patch.

```typescript fragment: generated from the declarations
interface Rack {
  readonly catalog: Catalog;
  readonly patch: ReadonlyCell<Patch> | Cell<Patch>;
  readonly hosted: boolean;
  readonly output: readonly string[];
  readonly input: readonly string[];
  readonly sidechain: readonly string[];
  readonly modules: ReadonlyCell<ReadonlyMap<string, Module>>;
  readonly problems: ReadonlyCell<readonly PatchProblem[]>;
  module(id: string): Module | undefined;
  module<T extends AnyModuleClass>(id: string, type: T): InstanceType<T> | undefined;
  add(
    type: string,
    options?: {
      id?: string;
      params?: Record<string, ParamValue>;
      x?: number;
      y?: number;
      app?: AppData;
    },
  ): AddResult;
  remove(id: string): RackVerdict;
  check(
    cable: Cable,
    options?: {
      without?: Cable;
    },
  ): RackVerdict;
  connect(cable: Cable): RackVerdict;
  disconnect(cable: Pick<Cable, "from" | "to">): RackVerdict;
  move(id: string, x: number, y: number): RackVerdict;
  setApp(target: AppTarget, app: AppData | undefined): RackVerdict;
  setParam(ref: ParamRef, value: ParamValue): RackVerdict;
  rebuild(): void;
  dispose(): void;
}
```

| Member         | What it does                                                                                                                                                                          |
| -------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `catalog`      | The catalog the rack builds from.                                                                                                                                                     |
| `patch`        | The patch the rack follows. A standalone rack's edits write it; a hosted rack's host does.                                                                                            |
| `hosted`       | True under a host: the host owns the patch and edits go through its `apply`.                                                                                                          |
| `output`       | The module types whose output feeds the destination (the `output` option), as a list.                                                                                                 |
| `input`        | The module types whose input the host's signal feeds (the `input` option), as a list.                                                                                                 |
| `sidechain`    | The module types whose input the host's key signal feeds (the `sidechain` option), as a list.                                                                                         |
| `modules`      | The live modules by patch id. Tracked: it changes when a module is added or removed.                                                                                                  |
| `problems`     | What in the patch could not be built or wired (an unknown type, a value out of range, a cable that cannot exist), with the reason. Tracked.                                           |
| `module()`     | The live module with this id, or undefined. The live module with this id when it is an instance of `Type`, typed as the subclass; undefined when there is none or it is another type. |
| `add()`        | Adds a module and answers its id. Standalone, the module exists when this returns; hosted, once the host has applied the edit.                                                        |
| `remove()`     | Removes a module and its cables in one edit; the cables fade out before the module is disposed.                                                                                       |
| `check()`      | Dry run of a cable: changes nothing. `without` leaves one cable out of the question (the cable being moved).                                                                          |
| `connect()`    | Adds a cable after the checks of `check`.                                                                                                                                             |
| `disconnect()` | Removes the cable with this `from` and `to`.                                                                                                                                          |
| `move()`       | Puts a module at `x`, `y` on an editor's canvas (the patch's `layout`); the sound does not change.                                                                                    |
| `setApp()`     | Replaces the app data (`Patch.app`) of a module, a cable (by its `from` and `to`) or the patch (`{ patch: true }`); `undefined` removes it. The sound does not change.                |
| `setParam()`   | Sets a param by `"moduleId.paramName"`; refuses a value outside the param's range (nothing is clamped).                                                                               |
| `rebuild()`    | Builds every module again from the patch, so none keeps its audio state (phases, delay lines, envelopes). Modules otherwise live as long as their id and type are in the patch.       |
| `dispose()`    | Disposes the modules, the cables and what the rack made. A hosted rack leaves the host's context and destination alone.                                                               |

What `createRack` takes.

```typescript fragment: generated from the declarations
type RackOptions = StandaloneRackOptions | HostedRackOptions;
```

Options every rack takes.

```typescript fragment: generated from the declarations
interface RackBaseOptions {
  catalog: Catalog;
  voices?: number;
  fade?: number;
  owner?: AudioProcessor;
  newId?: (type: string, patch: Patch) => string;
  output?: string | readonly string[];
  input?: string | readonly string[];
  sidechain?: string | readonly string[];
}
```

| Member      | What it does                                                                                                                                                                                                                                                                                                                                            |
| ----------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `catalog`   | The module types a patch can name. `catalog.load(context)` must have resolved before `createRack`, so every module is built synchronously. The rack builds each module with `catalog.create`, so a type given as `catalogEntry(Type, options)` starts from its options (`MidiToCv`'s `scale`); the rack's own `id`, `params` and `voices` go over them. |
| `voices`    | The channels of every `voices` jack: the `voices` each module is built with (default 1). Which of them are live (`activeVoices`) is the caller's.                                                                                                                                                                                                       |
| `fade`      | Seconds a cable fades in when it is patched and out when it is pulled, and a removed module waits for before it is disposed (default 0.008; 0 patches at once).                                                                                                                                                                                         |
| `owner`     | The processor whose latency should include the rack's internal paths, when the rack sits inside another processor.                                                                                                                                                                                                                                      |
| `newId`     | Names a module added without an id (default: the type and the first free number, such as `vco1`).                                                                                                                                                                                                                                                       |
| `output`    | The module types whose first output feeds the destination (the speakers, or the host's track): a type name or a list. Default: none, and the caller wires outputs itself.                                                                                                                                                                               |
| `input`     | The module types whose first input is fed by the host's `input` (a rack under a host that has an `input` to give): a type name or a list. Default: none.                                                                                                                                                                                                |
| `sidechain` | The module types whose first input is fed by the host's `sidechain` (a rack under a host that has a key signal to give, such as a DAW insert keyed by another track): a type name or a list. Default: none.                                                                                                                                             |

A rack that owns its patch: edits write the patch cell, and a knob moved on a module is written back into it.

```typescript fragment: generated from the declarations
interface StandaloneRackOptions extends RackBaseOptions {
  engine: AudioEngine;
  patch: Cell<Patch>;
  destination?: AudioNode;
  host?: undefined;
  apply?: undefined;
}
```

| Member        | What it does                                                                                                                   |
| ------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| `engine`      | The engine that owns the modules; the rack builds on its context and the engine disposes what is left of the rack with itself. |
| `patch`       | The patch: the complete saved state. The rack keeps the audio equal to it and writes every edit and every moved knob into it.  |
| `destination` | Where the `output` modules feed (default: the engine's `context.destination`).                                                 |
| `host`        | —                                                                                                                              |
| `apply`       | —                                                                                                                              |

A rack under a host (a DAW track, an app's own store) that owns the patch: there is no write-back, and edits are handed to the host.

```typescript fragment: generated from the declarations
interface HostedRackOptions extends RackBaseOptions {
  host: {
    context: BaseAudioContext;
    destination: AudioNode;
    input?: AudioNode;
    sidechain?: AudioNode;
  };
  patch: ReadonlyCell<Patch> | Cell<Patch>;
  apply: (edit: RackEdit, next: Patch) => string | void;
  engine?: undefined;
  destination?: undefined;
}
```

| Member        | What it does                                                                                                                                                                                                                                                                                                                                                    |
| ------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `host`        | Where the rack runs: any context (an `OfflineAudioContext` renders it), the node its `output` modules feed, and optionally the node whose signal feeds the first input of each `input` module (the audio of a DAW track an insert patch processes), and likewise the node whose signal feeds the first input of each `sidechain` module (the key of an insert). |
| `patch`       | The host's patch, read only: the rack follows it. The host updates it.                                                                                                                                                                                                                                                                                          |
| `apply`       | Called for every edit a verb of the rack makes (`add`, `connect`, `setParam`...) with a description of it and the patch it would produce. The host applies it to its own patch (through its own commands and undo) and may return a string to refuse, which the verb answers as `refused`. A knob moved on a module is not an edit: the host's patch decides.   |
| `engine`      | —                                                                                                                                                                                                                                                                                                                                                               |
| `destination` | —                                                                                                                                                                                                                                                                                                                                                               |

What `Rack.add` answers.

```typescript fragment: generated from the declarations
type AddResult =
  | {
      ok: true;
      id: string;
    }
  | Exclude<
      RackVerdict,
      {
        ok: true;
      }
    >;
```

<!-- /api -->

### Edits

<!-- api: rack rackEdits RackEdits RackEditsOptions RackEdit EditResult AppTarget -->
<!-- Generated by `node scripts/gen-api.mjs --write` from the declarations of @audiorective/rack. Edit the JSDoc in packages/rack/src, not this block. -->

The edits of a rack as pure functions over patch data, for a host that owns the patch (a DAW track, an app's own store): apply the returned `patch` and the rack that follows it does the rest. `createRack` uses these same functions, so a hosted rack and a standalone one refuse alike.

```typescript fragment: generated from the declarations
function rackEdits(catalog: Catalog, settings?: RackEditsOptions): RackEdits;
```

The edits of a catalog, as functions of patch data: each takes a patch and returns the next one (or the refusal) and changes nothing.

```typescript fragment: generated from the declarations
interface RackEdits {
  check(patch: Patch, cable: Cable): RackVerdict;
  add(
    patch: Patch,
    type: string,
    options?: {
      id?: string;
      params?: Record<string, ParamValue>;
      x?: number;
      y?: number;
      app?: AppData;
    },
  ): EditResult<{
    id: string;
  }>;
  remove(patch: Patch, id: string): EditResult;
  connect(patch: Patch, cable: Cable): EditResult;
  disconnect(patch: Patch, cable: Pick<Cable, "from" | "to">): EditResult;
  setParam(patch: Patch, ref: ParamRef, value: ParamValue): EditResult;
  move(patch: Patch, id: string, x: number, y: number): EditResult;
  setApp(patch: Patch, target: AppTarget, app: AppData | undefined): EditResult;
}
```

| Member         | What it does                                                                                                                                                                                                     |
| -------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `check()`      | Dry run of a cable, as `Rack.check` answers it.                                                                                                                                                                  |
| `add()`        | Adds a module of `type`. Its id is `options.id` or the first free `type` + number; `params` are checked against the type. The new module's params are stated in full (the type's defaults under the ones given). |
| `remove()`     | Removes a module and every cable that touches it (and its place on the canvas).                                                                                                                                  |
| `connect()`    | Adds a cable after the same checks as `check`; the cable's `depth` and `app` come with it.                                                                                                                       |
| `disconnect()` | Removes the cable with this `from` and `to`.                                                                                                                                                                     |
| `setParam()`   | Sets one param; refuses a value outside the param's range (nothing is clamped).                                                                                                                                  |
| `move()`       | Puts a module at `x`, `y` on the canvas (finite pixels); the sound does not change.                                                                                                                              |
| `setApp()`     | Replaces the app data of a module, a cable or the patch with `app` (a JSON object; undefined removes it); the sound does not change.                                                                             |

Options of `rackEdits`.

```typescript fragment: generated from the declarations
interface RackEditsOptions {
  newId?: (type: string, patch: Patch) => string;
}
```

| Member  | What it does                                                                                                                        |
| ------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| `newId` | Names a module added without an id (default: the type and the first free number, such as `vco1`). The name it returns must be free. |

One edit of a patch, described: what a host receives when a rack's verb is called.

```typescript fragment: generated from the declarations
type RackEdit =
  | {
      op: "add";
      id: string;
      type: string;
      params: Record<string, ParamValue>;
      app?: AppData;
    }
  | {
      op: "remove";
      id: string;
      cables: Cable[];
    }
  | {
      op: "connect";
      cable: Cable;
    }
  | {
      op: "disconnect";
      cable: Cable;
    }
  | {
      op: "setParam";
      module: string;
      param: string;
      value: ParamValue;
    }
  | {
      op: "setApp";
      target: AppTarget;
      app: AppData | undefined;
    }
  | {
      op: "move";
      id: string;
      x: number;
      y: number;
    };
```

The result of a pure edit: the patch after it and what happened, or the reason for the refusal.

```typescript fragment: generated from the declarations
type EditResult<T = unknown> =
  | ({
      ok: true;
      patch: Patch;
      edit: RackEdit;
    } & T)
  | Exclude<
      RackVerdict,
      {
        ok: true;
      }
    >;
```

What `setApp` changes the app data of: a module by id, a cable by its ends, or the patch itself.

```typescript fragment: generated from the declarations
type AppTarget =
  | {
      module: string;
    }
  | {
      cable: Pick<Cable, "from" | "to">;
    }
  | {
      patch: true;
    };
```

<!-- /api -->

### Host input and output modules

<!-- api: rack AudioIn AudioOut SidechainIn -->
<!-- Generated by `node scripts/gen-api.mjs --write` from the declarations of @audiorective/rack. Edit the JSDoc in packages/rack/src, not this block. -->

The way a host's signal enters a patch: a stereo pass-through with a `level` param. A rack under a host (`createRack` with `host.input` and `input: AudioIn.type`) feeds the host's signal (a DAW track's audio) into the `in` jack of each of these; patch the `out` jack on. Leave `in` unpatched: the host wires it.

```typescript fragment: generated from the declarations
AudioIn: _audiorective_core0.ModuleType<
  {
    readonly level: _audiorective_core0.NumberParamSpec;
  },
  {
    readonly in: _audiorective_core0.JackSpec<"in">;
    readonly out: _audiorective_core0.JackSpec<"out">;
  }
>;
```

The way a patch leaves for its host: a stereo pass-through with a `level` param whose `out` feeds the host's destination (a rack made with `output: AudioOut.type`). `in` takes a stereo signal (an insert's audio); `voices` takes a polyphonic one (an instrument's voices) and sums them, so one module serves both. A patch with no sound to send leaves it out.

```typescript fragment: generated from the declarations
AudioOut: _audiorective_core0.ModuleType<
  {
    readonly level: _audiorective_core0.NumberParamSpec;
  },
  {
    readonly in: _audiorective_core0.JackSpec<"in">;
    readonly voices: _audiorective_core0.JackSpec<"in">;
    readonly out: _audiorective_core0.JackSpec<"out">;
  }
>;
```

The way a second signal enters a patch from its host: the key an insert is steered by, such as another track's kick under a ducking patch. A stereo pass-through with a `level` param. A rack under a host (`createRack` with `host.sidechain` and `sidechain: SidechainIn.type`) feeds the host's key signal into the `in` jack of each of these; patch the `out` jack on, usually to an envelope follower or a module's control input. The key is only for steering: it reaches the output only when you cable it there. Leave `in` unpatched: the host wires it.

```typescript fragment: generated from the declarations
SidechainIn: _audiorective_core0.ModuleType<
  {
    readonly level: _audiorective_core0.NumberParamSpec;
  },
  {
    readonly in: _audiorective_core0.JackSpec<"in">;
    readonly out: _audiorective_core0.JackSpec<"out">;
  }
>;
```

<!-- /api -->

### Agent tools

<!-- api: rack/mcp rackTools RackToolsOptions PatchView McpTool McpToolResult -->
<!-- Generated by `node scripts/gen-api.mjs --write` from the declarations of @audiorective/rack. Edit the JSDoc in packages/rack/src, not this block. -->

Agent tools generated from a rack and its catalog: `list_module_types` (every type from `describe()`: params with ranges and units, jacks with direction, signal, voices and depth, and which module paths delay), `read_patch`, and, unless `readOnly`, `add_module`, `remove_module`, `connect` (with an optional `depth`), `disconnect` and `set_param`. Every edit is the rack's own verb, so a hosted rack hands it to its host; a refusal comes back as an error result carrying the reason and the way out. Pass the tools to `connectMcpBridge` next to your own. `read_patch` returns the modules with their current params, the cables, `problems`, `hints` (such as a module with no path to an output) and the patch's `app` data as written. The tools live in `rack`, not in `mcp`, so `@audiorective/mcp` imports no other package.

```typescript fragment: generated from the declarations
function rackTools(rack: Rack, options?: RackToolsOptions): McpTool[];
```

Options of `rackTools`.

```typescript fragment: generated from the declarations
interface RackToolsOptions {
  readOnly?: boolean;
  prefix?: string;
  notes?: string;
  ignore?: readonly string[];
  decorate?: (view: PatchView) => Record<string, unknown> | void;
}
```

| Member     | What it does                                                                                                                                            |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `readOnly` | Leave out the tools that edit the patch (default false).                                                                                                |
| `prefix`   | A prefix for every tool name, such as `"rack_"` (default none).                                                                                         |
| `notes`    | Sentences about the signal convention of the catalog, put first in `list_module_types` (for example "pitch is 1 per octave, 0 = C4; gates are 0 or 1"). |
| `ignore`   | Module types `read_patch` does not warn about when nothing connects them to an output (a scope or a meter, say).                                        |
| `decorate` | Adds what the app knows to the result of `read_patch` (its own fields, its own hints in `hints`).                                                       |

What `read_patch` returns.

```typescript fragment: generated from the declarations
interface PatchView {
  app?: AppData;
  modules: Array<{
    id: string;
    type: string;
    title: string;
    params: Record<string, ParamValue>;
    app?: AppData;
  }>;
  cables: Array<{
    from: string;
    to: string;
    depth?: number;
    app?: AppData;
  }>;
  problems: Array<{
    module?: string;
    param?: string;
    from?: string;
    to?: string;
    reason: string;
    message: string;
  }>;
  hints: string[];
}
```

| Member     | What it does                                                                                             |
| ---------- | -------------------------------------------------------------------------------------------------------- |
| `app`      | The patch's own app data (`Patch.app`), passed through as written; the tools do not read it.             |
| `modules`  | Every module with its current params (defaults filled in) and voices, and its app data when it has some. |
| `cables`   | Every cable, with its app data when it has some.                                                         |
| `problems` | What could not be built or wired, with the reason.                                                       |
| `hints`    | Plain warnings: nothing reaches an output, a module that is not heard.                                   |

One thing an agent can do. Structurally the same as `McpTool` of `@audiorective/mcp/page`, so `rackTools(...)` passes straight to `connectMcpBridge`.

```typescript fragment: generated from the declarations
type McpTool = Readonly<{
  name: string;
  description: string;
  inputSchema: Readonly<Record<string, unknown>>;
  call(args: unknown): Promise<McpToolResult>;
}>;
```

| Member        | What it does                                                   |
| ------------- | -------------------------------------------------------------- |
| `name`        | Unique tool name.                                              |
| `description` | Plain-language purpose and argument guidance.                  |
| `inputSchema` | JSON Schema of the arguments.                                  |
| `call`        | Reports bad input and refusals as `{ isError: true }` results. |

What a tool hands back. Structurally the same as `McpToolResult` of `@audiorective/mcp/page`: this package takes no dependency on it, and a test keeps the two assignable.

```typescript fragment: generated from the declarations
type McpToolResult = Readonly<{
  content: string;
  isError?: boolean;
  data?: unknown;
}>;
```

| Member    | What it does                                                            |
| --------- | ----------------------------------------------------------------------- |
| `content` | The text the agent reads.                                               |
| `isError` | `true` when the call did nothing useful; `content` says why.            |
| `data`    | The same facts as a plain value, for code that calls the tool directly. |

<!-- /api -->

## Exports

Every name below is exported by the entry named in its heading, and nothing else is. `pnpm check:exports` fails when a list and the package's built declarations differ; `node scripts/check-exports.mjs --write` regenerates it.

### `@audiorective/rack`

```text
values: AudioIn, AudioOut, PANEL_WIDTH, PATCH_VERSION, SidechainIn, checkCable, checkPatch, createRack, emptyPatch,
  isModuleId, layoutPatch, panelHeight, rackEdits, splitRef, validatePatch
types: AddResult, AppData, AppTarget, Cable, EditResult, HostedRackOptions, JackRef, JsonValue, ParamRef, ParamValue,
  Patch, PatchModule, PatchProblem, Position, Rack, RackBaseOptions, RackEdit, RackEdits, RackEditsOptions, RackOptions,
  RackVerdict, RefusalReason, StandaloneRackOptions
```

### `@audiorective/rack/mcp`

```text
values: rackTools
types: McpTool, McpToolResult, PatchView, RackToolsOptions
```

## Common errors

| Message                                                                             | Cause                                                                           | Fix                                                                               |
| ----------------------------------------------------------------------------------- | ------------------------------------------------------------------------------- | --------------------------------------------------------------------------------- |
| `createRack: give …` (`engine` or `host`, not both)                                 | neither or both of `engine` and `host`                                          | Pass `engine` for a rack that owns its patch, or `host` and `apply` under a host. |
| `createRack: a rack under a host needs …`                                           | `host` without `apply`                                                          | Pass the function that applies each edit to the host's patch.                     |
| `Module "…" is not loaded for this context: await …`                                | a patch names a worklet module before `catalog.load(context)` resolved          | `await catalog.load(context)` before `createRack`.                                |
| `Refused: … would close a loop with no delay in it …` (a `delay-free-loop` verdict) | a cable closes a loop in which no module path is declared `delays: true`        | Put a module with a delaying path in the loop, or leave the cable out.            |
| `Refused: … must be from … to …; got …` (a `range` verdict)                         | a param value outside its range, or a wrong kind (a choice that is not offered) | Use a value inside the range `list_module_types` gives; nothing is clamped.       |
