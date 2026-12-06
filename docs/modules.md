---
title: Modules
---

A module is a processor declared as data: its params, its jacks (named inputs and outputs) and the paths between them. Declaring it gives a type that describes itself as plain JSON (for a UI, a saved patch or an agent), builds instances synchronously, and wires into [`defineGraph`](./core.md#graph-helpers-definegraph) by jack, so the graph can solve its latency, refuse a loop that cannot sound, and fade cables in and out.

Use a module when one thing has several named inputs and outputs, or when the same description must drive more than a class (a catalog, a patch file, agent tools). Use an [`AudioProcessor`](./authoring-processors.md) subclass for a single-input, single-output unit written once.

## Define a module

`defineModule` takes `type` (a stable id for saved data), `title`, `params`, `jacks`, optional `paths`, and exactly one of `worklet` (one `AudioWorkletNode`) or `build` (native nodes). It returns a class.

```typescript
import { createCatalog, defineModule, jack, param } from "@audiorective/core";

const gainSource = `
class Gain extends AudioWorkletProcessor {
  static get parameterDescriptors() {
    return [{ name: "level", defaultValue: 1 }];
  }
  process(inputs, outputs, parameters) {
    const level = parameters.level;
    const input = inputs[0][0];
    const output = outputs[0][0];
    for (let i = 0; i < output.length; i++) output[i] = (input ? input[i] : 0) * level[level.length > 1 ? i : 0];
    return true;
  }
}
registerProcessor("amp", Gain);
`;

export const Amp = defineModule({
  type: "amp",
  title: "Amp",
  description: "Scales its input.",
  params: { level: param.number({ default: 1, min: 0, max: 2, label: "Level" }) },
  jacks: {
    in: jack.audioIn({ label: "In" }),
    cv: jack.controlIn({ label: "Level CV", moves: "level" }),
    out: jack.audioOut({ label: "Out" }),
  },
  worklet: { name: "amp", source: gainSource },
});

export const Echo = defineModule({
  type: "echo",
  title: "Echo",
  params: {
    time: param.number({ default: 0.25, min: 0.02, max: 1, unit: "s", scale: "log" }),
    feedback: param.number({ default: 0.4, min: 0, max: 0.9 }),
  },
  jacks: { in: jack.audioIn(), out: jack.audioOut() },
  // every path from In to Out passes the delay, so a feedback loop through an Echo is legal
  paths: [{ from: "in", to: "out", delays: true }],
  build: ({ context, signals, jacks }) => {
    const delay = new DelayNode(context, { maxDelayTime: 1 });
    const feedback = new GainNode(context, { gain: 0 });
    signals.time.connect(delay.delayTime);
    signals.feedback.connect(feedback.gain);
    jacks.in.connect(delay).connect(jacks.out);
    delay.connect(feedback).connect(delay);
  },
});

export const catalog = createCatalog([Amp, Echo]);
```

- **`Type.load(context)`** loads what the type needs once per context (a worklet module registers its worklet) and is safe to call again. After it resolves, `new Type(context)` is synchronous. A worklet module constructed before `load` throws; a `build` module needs no `load`. `catalog.load(context)` loads every type. `ModuleDefinition.load` adds preparation of your own (a `build` function that creates a worklet with `env.worklet` loads it there).
- **`Type.describe()`** returns plain JSON from the definition alone: no instance and no `AudioContext`. It lists each param (`kind`, `label`, `default`, `min`, `max`, `step`, `unit`, `scale`, `choices`), each jack (`label`, `description`, `direction`, `signal`, and for a control input `moves` and the resolved `depth`) and the `paths` (`from`, `to`, `delays`).
- **`createCatalog(types)`** returns `{ types, get(type), load(context), describe() }` so data (a saved patch, an agent's request) names a type: `catalog.get("echo")`. Two types with one `type` throw.

## Params

| Spec                                                                            | Instance            | Notes                                                                                        |
| ------------------------------------------------------------------------------- | ------------------- | -------------------------------------------------------------------------------------------- |
| `param.number({ default, min, max, step?, label?, unit?, scale?, smoothing? })` | `SchedulableParam`  | `unit`, `scale`, `position`, `format` and `check` work as on any [`Param`](./core.md#paramt) |
| `param.choice({ default, choices, label? })`                                    | `Param<"a" \| "b">` | Plain state: a worklet does not see it unless the module forwards it                         |
| `param.toggle({ default, label? })`                                             | `Param<boolean>`    | Plain state, like a choice                                                                   |

In a **worklet** module a number param is bound to the worklet's `AudioParam` of the same name (the worklet must declare it in `parameterDescriptors`). In a **`build`** module a number param is backed by a constant signal, handed to `build` as `signals.<name>`: connect it to a native `AudioParam` whose own value is 0 (a `DelayNode`'s `delayTime` or a `GainNode`'s `gain` are 0 until you set them). `build` also gets `context`, `jacks`, the instance's `id` (a noise source can seed itself from it) and `worklet(name, options?)`. `new Type(context, { id, params })` takes starting values; each is checked like `param.check` and a bad one throws.

## Jacks

`jack.audioIn()`, `jack.audioOut()`, `jack.controlIn({ moves?, depth? })` and `jack.controlOut()` each take `label`, `description` and `port`. **Every jack is a unity `GainNode` the module owns** (`module.jacks.out.node`): a cable is always a wire between two nodes, so the graph can solve, diff, fade and check it. A bare `AudioParam` cannot be an endpoint with the same guarantees, and an edge into one is invisible to loop detection, which is why a control input is a gain and not a param.

- **`audioIn` and `audioOut` of a worklet module** are wired to the worklet's input and output ports: by `port`, or by order of declaration among the inputs (or outputs), not counting `moves` jacks. Two jacks on one port throw.
- **One rule for a control input: `moves`.** `jack.controlIn({ moves: "cutoff" })` makes the library feed the jack's signal, multiplied by `depth`, into the param named `cutoff`, where it **adds** to the knob value: in a worklet module that is the worklet's `AudioParam` of that name, in a `build` module it is the param's own signal. The worklet reads the param, not a separate input. `moves` names a number param of the module, and `port` and `moves` never go on one jack. A control input without `moves` is a plain input the DSP reads itself (a worklet port).
- **`depth`** is a number in the param's own unit: a signal of +1 adds that much. The default is **half the param's range**, `(max - min) / 2`, so a full-scale signal sweeps the whole range around its middle (a cutoff from 20 Hz to 20 kHz moves by about 10 kHz, not by 1 Hz). It is linear in the param's unit also for a `scale: "log"` param. `{ octaves }` is not supported: `defineModule` throws, and a module that needs an exponential law reads a plain control input in its DSP.
- **`jack.signal`** (`"audio"` or `"control"`) tells a UI or an agent how to offer the jack; the graph treats both as signal.

## Paths

`paths` lists which input jack reaches which output jack and whether that route **delays** by at least one render quantum:

```text
paths: [{ from: "in", to: "out", delays: true }]
```

The default is every input reaching every output, delay-free. The graph uses the paths twice: the latency solve (a module with two independent routes does not make one wait for the other) and the loop check below. Declare `delays: true` only for a route that really holds the signal, such as one through a `DelayNode`: it makes a feedback loop through it legal.

## An instance

```typescript fragment: continues the Amp and Echo definitions above, imported from the module that holds them
import { defineGraph } from "@audiorective/core";
import { Amp, Echo, catalog } from "./modules";

await catalog.load(context);
const amp = new Amp(context, { id: "amp1", params: { level: 0.5 } });
const echo = new Echo(context, { id: "echo1" });

console.log(amp.type, amp.title, amp.id); // "amp" "Amp" "amp1"
console.log(amp.params.level.format()); // "0.5"
console.log(amp.jack("in")?.label, amp.jacks.out.direction); // "In" "out"
console.log(amp.describe().params.level?.value); // 0.5: the type's description plus current values

const graph = defineGraph(
  () => [
    [amp.jacks.out, echo.jacks.in],
    [echo.jacks.out, context.destination],
  ],
  { context },
);
```

An instance is an `AudioProcessor` with `type`, `title`, optional `id`, `params`, `jacks` (typed by key), `jack(name)` (`undefined` for a name the module lacks, for data-driven code), `paths`, `describe()` (the type's description plus `id` and each param's current `value`), `reset()`, and for a worklet module `worklet` (the `AudioWorkletNode`, to listen to its port). `reset()` clears audio state: a worklet module's processor receives `{ reset: true }` on its port, and a `build` module runs the `reset` its `build` returned; params keep their values. `build` may also return `latency` (samples) and `dispose`. `ModuleOf<typeof Amp>` is the instance type, and a subclass keeps its own. A `Module` typed without its definition (`Module`) iterates `params` and `jacks` without casts.

A subclass of a module class (an app's own methods and observable state on top of the definition) can create further owned worklets with `this.createWorklet(name, options?)`, which `dispose()` closes like the module's own, and reads `module.jacks.<name>.node` to configure or tap a jack.

`module.dispose()` disconnects the jacks, closes the worklet's port, removes the module's `connect` edges and leaves every engine it was registered with. An instance as a plain endpoint (`[amp, echo]` or `amp.connect(echo)`) uses its first input jack and its first output jack.

## Loops

A feedback loop sounds only when something in it delays by a render quantum or more; a loop in which every hop passes signal at once is silent in Web Audio. `defineGraph` therefore treats a loop as **delay-free only when every hop is known to be**: wires between native nodes other than a `DelayNode`, and module paths not declared `delays: true`. A loop through a `DelayNode`, a delaying path or a plain `AudioProcessor` (whose inside is unknown) is allowed.

```typescript fragment: continues the Amp and Echo definitions above, imported from the module that holds them
import { defineGraph } from "@audiorective/core";
import { Amp, Echo } from "./modules";

const amp = new Amp(context, { id: "amp1" });
const echo = new Echo(context, { id: "echo1" });
const graph = defineGraph(() => [[amp.jacks.out, echo.jacks.in]], { context });

// ask before you wire: nothing is connected and nothing is heard
const verdict = graph.check([echo.jacks.out, amp.jacks.in]);
if (!verdict.ok && verdict.reason === "delay-free-loop") {
  console.log(
    verdict.message,
    verdict.loop.map((m) => m.id),
  );
}
```

- **`graph.check(edge, { without })`** is a dry run (`without` lists edges to treat as removed, such as the cable being moved): `{ ok: true }`, or `{ ok: false, reason, message }` with `reason` one of `"delay-free-loop"` (with `loop`, the modules on the loop in order, by `id`), `"direction"` (an edge from an input jack or into an output jack) and `"duplicate"`. The loop above is allowed because it passes Echo's delaying path.
- **`graph.refused`** is a tracked `ReadonlyCell` of the edges the graph left out of its last solve, each `{ edge, reason, message, loop? }`. `defineGraph` accepts edges in list order and leaves out the one that would close a delay-free loop, so a wrong cable never silences a patch; show `refused` to the user or the agent.

## Fade and compensation, per edge

Edge options `fade` (seconds) and `compensate`, and graph options `fade` and `compensate`, shape each cable:

```typescript fragment: continues the Amp and Echo definitions above, imported from the module that holds them
import { defineGraph } from "@audiorective/core";
import { Amp, Echo } from "./modules";

const amp = new Amp(context);
const echo = new Echo(context);
defineGraph(
  () => [
    [amp.jacks.out, echo.jacks.in, { fade: 0.01 }],
    [echo.jacks.out, context.destination, { fade: 0.01, compensate: false }],
  ],
  { context },
);
```

- **`fade`** makes a cable that is added ramp in from silence over `fade` seconds, and a cable that is removed decay to silence over `fade` seconds before its nodes are released, so patching while sound plays does not click. The graph's `fade` is the default for edges that give none; `fade: 0` on an edge connects at once. A fading edge runs through its own gate `GainNode`, also when the edge is uncompensated or ends at an `AudioParam`. A graph built with a default `fade` fades its first edges in too. The options of an edge that stays in the list take effect when the edge is added again.
- **`compensate: false`** keeps one edge out of latency compensation: no compensating delay, no gate for compensation, and no part in the join-point arrival math (it still counts for loops and `reaches`). Use it for control cables, where a delay would shift the control signal against the audio it moves, and where a join of control signals would otherwise get a compensating `DelayNode` per cable.

## Keep nodes equal to a list

`engine.keyed(list, { key, create })` keeps one value per item, the node counterpart of what `defineGraph` does for edges:

```typescript fragment: continues the Amp and Echo definitions above, imported from the module that holds them
import { AudioEngine, cell, type GraphEdge } from "@audiorective/core";
import { catalog } from "./modules";

const engine = new AudioEngine();
await catalog.load(engine.context);
const patch = cell({
  modules: [
    { id: "amp1", type: "amp" },
    { id: "echo1", type: "echo" },
  ],
  cables: [{ from: "amp1.out", to: "echo1.in" }],
});

const modules = engine.keyed(() => patch.value.modules, {
  key: (m) => m.id,
  create: (m) => new (catalog.get(m.type)!)(engine.context, { id: m.id }),
});

engine.defineGraph(
  () => {
    const edges: GraphEdge[] = [];
    for (const cable of patch.value.cables) {
      const [fromId, fromJack] = cable.from.split(".");
      const [toId, toJack] = cable.to.split(".");
      const from = modules.get(fromId!)?.jack(fromJack!);
      const to = modules.get(toId!)?.jack(toJack!);
      if (from && to) edges.push([from, to]);
    }
    return edges;
  },
  { fade: 0.01 },
);
```

`keyed` runs `create` once for each new key (untracked, so what `create` reads does not subscribe it), keeps the value of a key that stays, and disposes the value of a key that vanished. A created `AudioProcessor` is registered with the engine. When an engine graph has a `fade`, a vanished value is disposed once the edges touching it have faded out. `get(key)` and `values()` are tracked, so an effect or a graph that reads them follows the list; `dispose()` disposes every value now (the engine calls it on its own `dispose()`). Two items with one key throw.

`engine.resources()` returns `{ processors, edges }`: the processors registered with the engine and the edges held by its graphs and by `connect` calls on its context. Assert it is unchanged after a cycle of adding and removing modules to catch a leak. Native node counts are not available from Web Audio, so they are not there.

## Common errors

| Message                                                                                                                                                                           | Cause                                                                                                                                           | Fix                                                                                      |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| `defineModule: needs a type, a non-empty string such as "vcf"`                                                                                                                    | `type` is missing or empty.                                                                                                                     | Give the module a stable `type`.                                                         |
| `defineModule "<type>": needs a title`                                                                                                                                            | `title` is missing or empty.                                                                                                                    | Give the module a display `title`.                                                       |
| `defineModule "<type>": give exactly one of worklet or build`                                                                                                                     | Neither or both of `worklet` and `build` were given.                                                                                            | Keep one: a worklet module or a native `build`.                                          |
| `defineModule "<type>": jack "<key>" is an output and cannot move a param`                                                                                                        | `moves` on an output jack.                                                                                                                      | `moves` belongs to `jack.controlIn`.                                                     |
| `defineModule "<type>": jack "<key>" has both port and moves; a moves jack feeds a param, not a worklet port`                                                                     | One jack has `port` and `moves`.                                                                                                                | Keep one: `moves` feeds a param, `port` picks a worklet port.                            |
| `defineModule "<type>": jack "<key>" moves "<param>", which is not a number param; number params: <list>`                                                                         | `moves` names a param that does not exist or is a choice or a toggle.                                                                           | Name a `param.number` of the module.                                                     |
| `defineModule "<type>": jack "<key>" depth must be a finite number in the param's unit; { octaves } is not supported`                                                             | `depth` is `{ octaves }`, `NaN` or not a number.                                                                                                | Give a finite number in the param's unit, or read a plain control input in the DSP.      |
| `defineModule "<type>": jack "<key>" has a depth but moves no param`                                                                                                              | `depth` without `moves`.                                                                                                                        | Add `moves`, or remove `depth`.                                                          |
| `defineModule "<type>": jack "<key>" needs a port that is a whole number from 0; got <port>`                                                                                      | `port` is negative or not an integer.                                                                                                           | Use 0, 1, 2 …                                                                            |
| `defineModule "<type>": jacks "<a>" and "<b>" both use input port <n>` (or `output port`)                                                                                         | Two jacks of one worklet module are wired to the same port.                                                                                     | Give each jack its own `port`.                                                           |
| `defineModule "<type>": path <from> -> <to>: "<jack>" is not an input jack; inputs: <list>` (or `an output jack; outputs: <list>`)                                                | A path starts at an output jack, ends at an input jack, or names a jack the module lacks.                                                       | A path goes from an input jack key to an output jack key.                                |
| `Module "<type>" is not loaded for this context: await the module class's load(context) once before constructing it …`                                                            | A worklet module was constructed before `Type.load(context)` (or `catalog.load(context)`) resolved for that context.                            | `await Type.load(context)` once per context, then construct.                             |
| `Module "<type>": worklet "<name>" has no AudioParam "<key>"; its AudioParams: <list>`                                                                                            | A number param has no `AudioParam` of the same name in the worklet's `parameterDescriptors`.                                                    | Declare the param in the worklet, or rename it.                                          |
| `Module "<type>" has no param "<key>"; it has: <list>`                                                                                                                            | `new Type(context, { params })` names a param the module lacks.                                                                                 | Use one of the listed keys.                                                              |
| `Module "<type>": param "<key>": <message>`                                                                                                                                       | A starting value in `params` is refused (wrong type, outside `min`..`max`, not a choice). The message is `param.check`'s.                       | Pass a value the param accepts.                                                          |
| `createCatalog: two module types are named "<type>"`                                                                                                                              | Two types in one catalog share a `type`.                                                                                                        | Give each type its own `type`.                                                           |
| `defineGraph: fade must be a finite number of seconds, 0 or more; got <n>`                                                                                                        | An edge's or the graph's `fade` is negative, `NaN` or infinite.                                                                                 | Use 0 or a positive number of seconds.                                                   |
| `defineGraph: <edge> would close a delay-free loop (<a> -> <b> -> <a>). A feedback loop needs a DelayNode, a module path declared with delays: true, or an AudioProcessor in it.` | Reported in `graph.refused` and by `graph.check` (not thrown): the edge closes a loop in which no hop is known to delay, so it would be silent. | Break the loop with a `DelayNode`, a module path with `delays: true`, or drop the cable. |
| `defineGraph: <edge>: <jack> is an input jack, and an edge starts at an output jack` (or `an output jack, and an edge ends at an input jack`)                                     | Reported in `graph.refused` and by `graph.check` (not thrown): an edge from an input jack or into an output jack.                               | Start edges at output jacks and end them at input jacks.                                 |
| `defineGraph: <edge> is already in the graph`                                                                                                                                     | Reported by `graph.check` (not thrown): the identical edge exists.                                                                              | Skip the duplicate.                                                                      |
| `AudioEngine.keyed: two items have the key "<key>"; keys must be unique`                                                                                                          | The list given to `engine.keyed` has two items with one `key`.                                                                                  | Make `key(item)` unique per item.                                                        |
