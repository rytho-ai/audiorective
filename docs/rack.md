---
title: Rack
---

A patch as plain JSON, and a rack that keeps a live graph of [modules](./modules.md) equal to it, from `@audiorective/rack`. The patch lists modules (`id`, `type`, `params`) and cables (`from`, `to`, `depth`); the rack builds a module for each entry, wires a cable for each cable and keeps every param at the value the patch states. Use it for a modular synth, a user-routed graph, or anything where the saved state is a list of modules and the wires between them. The package depends on `@audiorective/core` only; the ready-made modules are in [`@audiorective/synth`](./synth.md), and the agent tools in `@audiorective/rack/mcp`.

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

An optional `layout` maps a module id to `{ x, y }`, where the module sits on an editor's canvas in pixels; it never changes the sound. A patch made in code or by an agent has none: `layoutPatch(patch, catalog)` returns a place for every module (the stated ones kept, the others in columns by signal flow), the same way every time, without writing the patch. `validatePatch` checks `layout` and drops the places of modules the patch lacks.

A jack is written `"moduleId.jackName"`, a param `"moduleId.paramName"`; a module id has no dot and no whitespace. A cable's optional `depth` is a gain on the cable (0.5 halves it, a negative number inverts); a cable into a control input moves its param by the jack's own depth times it. A param left out of a module has the type's default.

`validatePatch(raw)` checks the shape of a value read from a file or an agent and returns a clean copy, or every problem with the place it is. `checkPatch(patch, catalog)` checks it against the catalog without an engine: unknown types and params, values outside their range, and each cable that cannot exist (a missing jack, the wrong direction, a duplicate, a `voices` output into a single-signal input, a loop with no delay), judged in order so the cable that closes a loop is the one reported. An empty list means everything can be built. Both return `PatchProblem`s with a `message` that says what to do.

## App data

A patch carries what an app keeps with it and the engine never reads: cable colours, a title, a nickname per module, the settings of an editor. `Patch.app`, `PatchModule.app` and `Cable.app` are each a plain JSON object (an app names its keys, one per concern, so two apps that share a patch do not collide):

```typescript
import type { Patch } from "@audiorective/rack";

const patch: Patch = {
  version: 1,
  app: { title: "Bass line", view: { zoom: 1.5 } },
  modules: [{ id: "osc", type: "vco", app: { nickname: "Sub" } }],
  cables: [{ from: "osc.saw", to: "amp.in", app: { color: "#e8a33d" } }],
};
```

`validatePatch` checks it is JSON (objects, arrays, strings, finite numbers, booleans, null; no `undefined`, function, date or loop) and returns a copy, with a problem that names the place when it is not. Everything that holds a patch keeps it: `checkPatch` ignores it, `createRack` leaves it in the patch cell through every verb and every knob moved on a module (also under a host, where the host's patch is what it is), `rackEdits` copies it into the patch each edit returns (`add` takes `options.app`, `connect` keeps the cable's `app`), a DAW's rack insert and patch instrument save it with the song and undo it with the edit that changed it, and `rackTools`' `read_patch` passes it through at the patch, each module and each cable, uninterpreted. `rack.setApp(target, app)` (and `rackEdits(...).setApp`) replaces the app data of `{ module: id }`, `{ cable: { from, to } }` or `{ patch: true }`, and `undefined` removes it; the sound does not change, and a hosted rack hands the edit (`op: "setApp"`) to its host like any other. Removing a module or a cable removes its `app` with it.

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

`createRack({ catalog, patch, engine })` builds on the engine's context, and builds each module with `catalog.create`, so a type given as [`catalogEntry(Type, options)`](./modules.md#construction-options-in-a-catalog) starts from its options (`MidiToCv`'s `scale`) with the patch's `id`, `params` and the rack's `voices` over them. `output` names the module types whose first output feeds the destination (`engine.context.destination`, or `destination`); without it nothing is routed and you wire outputs yourself. `input` names the module types whose first input the host's `input` feeds ([under a host](#audio-in-and-out-of-a-hosted-rack)), and `sidechain` those the host's `sidechain` feeds. `voices` is the channel count of every `voices` jack (which of them are live, `activeModule.activeVoices`, is yours to set). `newId(type, patch)` names a module added without an id (default: the type and the first free number, `vco1`). `fade` is the seconds a cable fades in or out and a removed module waits before it is disposed (default 0.008). `owner` is the processor whose latency should include the rack's internal paths.

- **Modules** follow `patch.modules` by id and type: a change of params keeps the module and its audio state, a new id builds one, a removed one is disposed after its cables have faded. `rack.rebuild()` builds all of them again. `rack.modules` is a tracked map by id; `rack.module(id)` and `rack.module(id, Type)` read one (the second keeps the subclass type and returns `undefined` for another type).
- **Cables** are the patch's cable list handed to `defineGraph` (so the graph solves latency, refuses a loop that cannot sound and fades cables); a cable with a `depth` runs through a gain.
- **The patch is the complete saved state.** A knob moved on a module (`rack.module("amp", Vca)!.params.level.value = 0.3`) is written back into `patch`, and a change of `patch` is applied to the modules. Automating a param writes its readings into the patch the same way. The patch keeps what was written: a loaded file's `params: {}` stays empty and `1234.5678` stays `1234.5678` (the 32-bit twin an `AudioParam` reads back is never written), and only `rack.add` fills a new module's defaults.
- **Edits** are `add` (`options.x` and `options.y` place the module, `options.app` gives it app data), `remove`, `check`, `connect` (the cable's `depth` and `app` come with it), `disconnect`, `setParam`, `move` (a module's place on the canvas) and `setApp` (see [App data](#app-data)). Each returns a verdict: `{ ok: true }` or `{ ok: false, reason, message }`; a loop carries `modules`, the ids on it in order. `add` answers `{ ok: true, id }`. `check(cable)` is a dry run (`without` leaves out the cable being moved). Nothing is clamped: a value outside a param's range is refused with the range.
- **`problems`** is a tracked list of what in the patch could not be built or wired, each with its `reason` and `message`: a patch loaded from a file can hold a loop or a type the catalog lacks, and the rest of it still plays.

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

The rack only follows the host's patch: a knob moved on a module is not written back, and an edit (`rack.connect`, an agent's tool call) is handed to `apply` with a description (`edit.op` is `add`, `remove`, `connect`, `disconnect` or `setParam`) and the patch it would make; a returned string is the refusal, which the verb answers as `refused`. `rack.hosted` is true; `rack.dispose()` leaves the host's context and destination alone.

### Audio in and out of a hosted rack

A rack that processes a host's audio (a DAW track's insert) gets it through `AudioIn` and sends it on through `AudioOut`, two stereo pass-through modules with a `level` param, exported by the package (`audio-in` and `audio-out`; put them in the catalog). `host.input` is the node whose signal feeds the `in` jack of every module of the `input` types, and `output` names the types whose `out` feeds `host.destination`:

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

`AudioOut` has a second input, `voices`, that takes a polyphonic cable and sums its voices, so a synth patch (`MidiToCv`, `Vco`, `Env`, `Vca`) ends in the same module. The rack's own graph does not delay one cable against another, so a host that needs the patch's delay (a DAW insert) adds up the `latency` of the modules on the path from an input to an output itself.

A host that wants the edits themselves, without a rack, takes them as pure functions over patch data: `rackEdits(catalog, { newId? })` has `check`, `add`, `remove`, `connect`, `disconnect`, `setParam`, `move` and `setApp`, each taking a patch and returning `{ ok: true, patch, edit }` or the refusal. `createRack` runs the same ones, so a hosted rack and a standalone one refuse alike. `checkCable(patch, catalog, cable)` is the dry run on its own.

## Agent tools

`rackTools(rack, options?)` from `@audiorective/rack/mcp` returns tools generated from the catalog and the rack, ready for `connectMcpBridge`: `list_module_types` (every type from `describe()`: params with range, unit and scale, jacks with direction, signal, voices and depth, and which paths delay), `read_patch` (modules with current params, cables, `problems`, `hints` such as a module with no path to an output, and the patch's `app` data as written), and, unless `readOnly`, `add_module`, `remove_module`, `connect` (with `depth`), `disconnect` and `set_param`. A refusal is an error result with the reason and the way out; edits are the rack's own verbs, so a hosted rack hands them to its host.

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

`prefix` namespaces the names, `notes` goes first in `list_module_types` (state the signal convention there), `ignore` lists module types `read_patch` does not warn about, and `decorate(view)` adds an app's own fields and `hints` to `read_patch`. The tools live in `rack`, not `mcp`, so `mcp` keeps importing no other package (as `daw/mcp` does); their `McpTool` type is structurally the same as the page's, and a test keeps the two assignable.

A hosted rack can take a second signal, a key, the same way. `SidechainIn` (`sidechain-in`) is a stereo pass-through with a `level` param like `AudioIn`; `host.sidechain` is the node whose signal feeds the `in` jack of every module of the `sidechain` types. A DAW rack insert uses it for the key another track sends it ([sidechains between tracks](./daw-mixing.md#sidechains-between-tracks)); patch its `out` on to an envelope follower or a control input. The key reaches the output only if you cable it there.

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
