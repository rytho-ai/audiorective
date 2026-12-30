---
title: Modules
---

A module is a processor declared as data: its params, its jacks (named inputs and outputs) and the paths between them. Declaring it gives a type that describes itself as plain JSON (for a UI, a saved patch or an agent), builds instances synchronously, and wires into [`defineGraph`](./core-processors.md#graph-helpers-definegraph) by jack, so the graph can solve its latency, refuse a loop that cannot sound, and fade cables in and out.

Use a module when one thing has several named inputs and outputs, or when the same description must drive more than a class (a catalog, a patch file, agent tools). Ready-made oscillators and envelopes are in [Synth modules](./synth.md), the song position as signals is in [Clock](./clock.md#the-song-position-as-signals), and a patch saved as JSON with a live graph kept equal to it is [Rack](./rack.md). Use an [`AudioProcessor`](./authoring-processors.md) subclass for a single-input, single-output unit written once.

## Define a module

`defineModule` declares a module from its params, jacks and paths, around exactly one of `worklet`, `build` or `dsp`. It returns a class.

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

Call `await Type.load(context)` once per context before `new Type(context)`, or `catalog.load(context)` for every type in a catalog. Name types in a catalog with `createCatalog(items)` so data, such as a saved patch or an agent's request, can ask for one: `catalog.get("echo")`. Use `Type.describe()` to read a type as plain JSON, without an instance or an `AudioContext`.

## Params

A param is a knob the module owns. Declare it with `param.number`, `param.choice` or `param.toggle`. A number param is bound to the worklet's `AudioParam` of the same name in a `worklet` module, and is handed to `build` as `signals.<name>` in a `build` module. Connect that signal to a native `AudioParam` whose own value is 0, such as a `DelayNode`'s `delayTime` or a `GainNode`'s `gain`. A choice or toggle is plain state: a worklet does not see it unless the module forwards it.

## Jacks

A jack is a named input or output of a module, declared with `jack.audioIn`, `jack.audioOut`, `jack.controlIn` or `jack.controlOut`. A `worklet` module wires its audio jacks to the worklet's ports by order, or by `port`.

To let a control input drive a param, declare it with `moves` and optionally `depth`: `jack.controlIn({ moves: "cutoff" })`. The library adds the signal to the knob value. A control input without `moves` is a plain input that the DSP reads itself. See [Control depth in octaves](#control-depth-in-octaves).

## Paths

`paths` lists which input jack reaches which output jack, and whether that route delays by at least one render quantum:

```text
paths: [{ from: "in", to: "out", delays: true }]
```

The default is every input reaching every output, delay-free. Declare `delays: true` only for a route that really holds the signal, such as one through a `DelayNode`.

## Voices

A module instance carries a voices count, and a jack made with `voices: true` carries one channel per voice. Set the count with `new Type(context, { voices: 8 })`.

```typescript
import { defineModule, jack } from "@audiorective/core";

/** Folds the voices of its input into one mono signal: `sum` is exact for any voice count. */
export const Fold = defineModule({
  type: "fold",
  title: "Fold",
  params: {},
  jacks: { in: jack.audioIn({ voices: true }), out: jack.audioOut() },
  build: ({ jacks, sum }) => {
    sum(jacks.in).connect(jacks.out);
  },
});
```

The edge rules, applied by [`defineGraph`](./core-processors.md#graph-helpers-definegraph):

| From                        | Into                                             | Result                                                                                                            |
| --------------------------- | ------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------- |
| a `voices` output           | a `voices` input                                 | One channel per voice. A receiver with fewer voices drops the extra ones; with more, the extra voices are silent. |
| a mono output (or any node) | a `voices` input                                 | Copied to every voice.                                                                                            |
| a mono output               | a mono input                                     | As before.                                                                                                        |
| a `voices` output           | a mono input, a plain node, a processor, a param | **Refused** with `reason: "voices"`: fold the voices down first.                                                  |

Fold voices down with a [`VoiceMix`](#fold-voices-down-with-voicemix), or give the receiving jack `voices: true`. A module that folds its own voices declares the input `voices: true, copy: false` and reads it with `sum(jack)` in `build`. A control input that `moves` a param on a `voices` jack needs a `dsp` module.

## Per-voice DSP

`dsp(kernel)` declares the DSP of a module as mono code written once. The library generates the `AudioWorklet`, calls `sample` once per sample frame for every active voice and keeps one `state` per voice.

```typescript
import { defineModule, dsp, jack, param } from "@audiorective/core";

export const Vcf = defineModule({
  type: "vcf",
  title: "VCF",
  params: {
    cutoff: param.number({ default: 1000, min: 20, max: 20000, unit: "Hz", scale: "log" }),
    reso: param.number({ default: 0.7, min: 0.5, max: 10 }),
  },
  jacks: {
    in: jack.audioIn({ voices: true }),
    cutoff: jack.controlIn({ moves: "cutoff", depth: { octaves: 2 }, voices: true }),
    lp: jack.audioOut({ voices: true }),
  },
  dsp: dsp({
    state: () => ({ low: 0, band: 0 }),
    sample({ inputs, outputs, params, state, sampleRate }) {
      const f = 2 * Math.sin((Math.PI * Math.min(params.cutoff, sampleRate * 0.45)) / sampleRate);
      state.low += f * state.band;
      const high = inputs.in - state.low - state.band / params.reso;
      state.band += f * high;
      outputs.lp = state.low;
    },
  }),
});
```

`sample` gets `inputs`, `outputs`, `params`, `state`, `shared`, `connected`, `voice`, `report`, `tables` and `sampleRate`; the generated reference below lists each. The kernel functions are copied into the worklet as text, so they cannot use variables from the code around them. Put constants and helpers in the kernel's `prelude`. A kernel that breaks this makes `defineModule` throw with the name it used.

### One body for all voices

A piano's strings can drive one soundboard and feel it move on the next sample. Give each voice its own `state` and the instrument one `shared` object. At every sample frame, `sample` runs for active voices in index order, then `body` runs once. Here each voice sends a pulse on a rising gate and reads the previous vibration.

```typescript
import { defineModule, dsp, jack, param } from "@audiorective/core";

const Soundboard = defineModule({
  type: "soundboard",
  title: "Soundboard",
  params: { gain: param.number({ default: 0.25, min: 0, max: 1 }) },
  jacks: {
    gate: jack.controlIn({ kind: "gate", voices: true }),
    tap: jack.audioOut({ voices: true }),
    out: jack.audioOut(),
  },
  dsp: dsp({
    state: () => ({ held: false }),
    shared: ({ sampleRate }) => ({ sum: 0, vibration: 0, decay: Math.exp(-40 / sampleRate) }),
    sample({ inputs, outputs, state, shared }) {
      const down = inputs.gate > 0.5;
      if (down && !state.held) shared.sum += 1;
      state.held = down;
      outputs.tap = shared.vibration;
    },
    body({ shared, outputs, params }) {
      shared.vibration = shared.vibration * shared.decay + shared.sum;
      shared.sum = 0;
      outputs.out = shared.vibration * params.gain;
    },
  }),
});
```

`sample` writes the `voices` outputs. With a `body`, only it writes mono outputs. It sees the knob values without `moves` modulation, plus `shared`, `tables`, `connected`, `sampleRate` and `report`. Each instance makes its own shared object on construction and again on `reset()`. Reducing `activeVoices` clears only the dropped voices' state.

Either field selects this order. Without `body` the first voice still supplies mono outputs. Without either field the worklet processes a block per voice. For one-way mixing a `VoiceMix` followed by a separate module also works.

### Tables

A kernel cannot take an array as a param, so a block of data (a wavetable, an impulse response, a curve) is declared with `tables`, read with `io.tables.<name>`, and replaced from the page with `module.tables.<name>.set`.

```typescript
import { createEngine, defineModule, dsp, jack, param } from "@audiorective/core";

/** A wavetable oscillator: one cycle of 2048 samples, replaced from the page while notes sound. */
const Wavetable = defineModule({
  type: "wavetable",
  title: "Wavetable",
  params: { freq: param.number({ default: 220, min: 20, max: 4000, unit: "Hz", scale: "log" }) },
  jacks: {
    pitch: jack.controlIn({ moves: "freq", depth: { octaves: 1 }, kind: "pitch", voices: true }),
    out: jack.audioOut({ voices: true }),
  },
  dsp: dsp({
    tables: { wave: { length: 2048, init: (i, n) => Math.sin((2 * Math.PI * i) / n) } },
    state: () => ({ phase: 0 }),
    sample({ outputs, params, state, tables, sampleRate }) {
      outputs.out = tables.wave.read(state.phase);
      state.phase = (state.phase + params.freq / sampleRate) % 1;
    },
  }),
});

const app = createEngine(() => ({}));
await Wavetable.load(app.core.context);
const osc = new Wavetable(app.core.context, { voices: 4 });
osc.output!.connect(app.core.context.destination);

// the user draws a cycle: here, a sine with a 3rd and 5th harmonic
const drawn = Float32Array.from({ length: osc.tables.wave.length }, (_, i) => {
  const x = (2 * Math.PI * i) / osc.tables.wave.length;
  return 0.6 * Math.sin(x) + 0.25 * Math.sin(3 * x) + 0.15 * Math.sin(5 * x);
});
await osc.tables.wave.set(drawn); // crossfades over 5 ms while the voices keep playing
await osc.tables.wave.set(
  drawn.map((x) => -x),
  { at: app.core.context.currentTime + 1, fade: 0.05 },
); // starts on that frame, 50 ms fade
```

Before an offline render, `await module.settled()` so the render hears a `set`.

### Know the inputs, report state

A kernel runs in the worklet and cannot ask the page anything. `io.connected.<jack>` tells it whether a cable reaches an input, and `io.report({ ... })` sends small state to the page as `module.state`.

```typescript
import { createEngine, defineModule, dsp, effect, jack, param } from "@audiorective/core";

/** A step sequencer in miniature: free-running on `rate` until a cable is patched to `clock`, then one step per rising edge. */
const Seq = defineModule({
  type: "seq",
  title: "Seq",
  params: { rate: param.number({ default: 4, min: 0.1, max: 40, unit: "Hz" }) },
  jacks: { clock: jack.controlIn({ kind: "gate" }), cv: jack.controlOut() },
  dsp: dsp({
    state: () => ({ phase: 0, last: 0, step: 0 }),
    sample({ inputs, outputs, params, state, sampleRate, connected, voice, report }) {
      let edge = false;
      if (connected.clock) {
        edge = inputs.clock > 0.5 && state.last <= 0.5;
        state.last = inputs.clock;
      } else {
        state.phase += params.rate / sampleRate;
        if (state.phase >= 1) {
          state.phase -= 1;
          edge = true;
        }
      }
      if (edge) state.step = (state.step + 1) % 8;
      outputs.cv = state.step / 10;
      if (voice === 0) report({ step: state.step, clocked: connected.clock });
    },
  }),
});

const app = createEngine(() => ({}));
await Seq.load(app.core.context);
const seq = new Seq(app.core.context, { id: "seq1" });
seq.output!.connect(app.core.context.destination);
effect(() => {
  console.log("step", seq.state.value.step, "clocked", seq.state.value.clocked);
});
```

A custom `worklet` module can speak the same port protocol: the library posts `{ connected, linkSeq }` when a cable is patched or pulled, and a processor that posts `{ state: { ... } }` sets `module.state`. `Jack.connected` is the same flag as a tracked cell on the page.

## Control depth in octaves

Use `depth: { octaves }` on a control input that moves a pitch or a filter cutoff: `jack.controlIn({ moves: "freq", depth: { octaves: 2 } })` makes a signal of +1 multiply the param by `2 ** 2`. It applies per voice on a `voices` jack of a `dsp` module. A custom `worklet` module cannot take an octave depth: use `dsp` or `build`.

## Fold voices down with `VoiceMix`

`VoiceMix` takes a `voices` input and gives a stereo pair on its `left` and `right` outputs.

```typescript
import { VoiceMix } from "@audiorective/core";

declare const context: AudioContext;
await VoiceMix.load(context);
const mix = new VoiceMix(context, { voices: 8, params: { level: 0.7, spread: 0.4 } });
console.log(mix.jacks.left.direction, mix.params.spread.format());
```

Voices are summed, never averaged. A mono cable into `in` is copied to every voice first, so it sums to `n` times its level.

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

An instance is an `AudioProcessor` that also has `params`, `jacks`, `jack(name)`, `describe()` and `reset()`. `ModuleOf<typeof Amp>` is its type. Use an instance as a plain endpoint (`[amp, echo]` or `amp.connect(echo)`) to join its first input jack and first output jack. A custom `worklet` module must answer `{ dispose: true }` on its port by returning `false` from `process()`, or its node stays alive after `module.dispose()`.

## Construction options in a catalog

A class that extends a module type can take constructor options that a patch cannot state, such as `MidiToCv`'s `scale`. `catalogEntry(Type, options)` carries the options every instance a catalog builds starts from:

```typescript
import { catalogEntry, createCatalog } from "@audiorective/core";
import { MidiToCv } from "@audiorective/midi/web";
import { Vco } from "@audiorective/synth";

// a 10 V gate and 0.2 per octave: stated once, where the type enters the catalog
export const catalog = createCatalog([Vco, catalogEntry(MidiToCv, { scale: { pitch: 0.2, gate: 10 } })]);
declare const context: AudioContext;
await catalog.load(context);
const keys = catalog.create("midi-to-cv", context, { id: "keys", voices: 8 });
console.log(keys.voices);
```

`createRack` passes `id`, the patch's `params` and its `voices`, so those win and everything else (`scale`) comes from the entry. `catalog.get(type)` is still the bare class.

## Loops

A feedback loop sounds only when something in it delays by a render quantum or more. `defineGraph` leaves out an edge that would close a loop in which every hop is delay-free, and lists it in `graph.refused`. A loop through a `DelayNode`, a path declared `delays: true` or a plain `AudioProcessor` is allowed. Every left-out edge, also one with a wrong jack, prints one `console.warn` with the reason.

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

Show `graph.refused` to the user or the agent, so a wrong cable never goes unexplained.

## Fade and compensation, per edge

Set `fade` (seconds) so a cable that is patched or pulled while sound plays does not click, and `compensate: false` on control cables so a delay does not shift them against the audio they move. Both go on an edge, or on the graph as a default:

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

## Keep nodes equal to a list

`engine.keyed(list, { key, create })` keeps one value per item of a list, the node counterpart of what `defineGraph` does for edges. Use it with a patch whose modules come and go:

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

Use `engine.resources()` after a cycle of adding and removing modules to catch a leak.

## Reference

### Module definition

<!-- api: core defineModule ModuleDefinition ModuleType ModuleOptions ModuleOf Module ModuleBuildEnv ModuleBuilt ModuleWorklet ModulePathSpec ModulePath MAX_VOICES -->
<!-- Generated by `node scripts/gen-api.mjs --write` from the declarations of @audiorective/core. Edit the JSDoc in packages/core/src, not this block. -->

Declares a module: its params, jacks and the paths between them, around either one `AudioWorkletNode` (`worklet`) or native nodes (`build`). Returns a class with a static `type`, `title`, `describe()` and `load(context)`; `new Type(context, { id, params })` is synchronous once `load` has resolved.

```typescript fragment: generated from the declarations
function defineModule<const P extends Record<string, ModuleParamSpec>, const J extends Record<string, JackSpec>>(
  definition: ModuleDefinition<P, J>,
): ModuleType<P, J>;
```

The definition `defineModule` takes.

```typescript fragment: generated from the declarations
interface ModuleDefinition<P extends Record<string, ModuleParamSpec>, J extends Record<string, JackSpec>> {
  type: string;
  title: string;
  description?: string;
  params: P;
  jacks: J;
  paths?: readonly ModulePathSpec<J>[];
  worklet?: ModuleWorklet;
  dsp?: DspKernel<any, string, any>;
  build?: (env: ModuleBuildEnv<P, J>) => ModuleBuilt | void;
  load?: (context: BaseAudioContext) => Promise<void>;
}
```

| Member        | What it does                                                                                                                                                                                                                                                                                         |
| ------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `type`        | Stable id used in saved data, for example `"vcf"`.                                                                                                                                                                                                                                                   |
| `title`       | Display name.                                                                                                                                                                                                                                                                                        |
| `description` | One sentence on what the module does.                                                                                                                                                                                                                                                                |
| `params`      | The module's params.                                                                                                                                                                                                                                                                                 |
| `jacks`       | The module's jacks.                                                                                                                                                                                                                                                                                  |
| `paths`       | Which input reaches which output and whether the route delays. Default: every input reaches every output, delay-free.                                                                                                                                                                                |
| `worklet`     | One `AudioWorkletNode`. Number params bind to its AudioParams of the same name; jacks map to its inputs and outputs by `port`. Exactly one of `worklet`, `build` and `dsp`.                                                                                                                          |
| `dsp`         | Mono DSP written once (see `dsp`): the library generates the worklet, runs it for every voice and applies each control input to the param it moves, per voice. Exactly one of `worklet`, `build` and `dsp`. Jacks are wired by order (no `port`); a choice or toggle reaches the kernel as a number. |
| `build`       | Native nodes: wire the jacks and params inside. Exactly one of `worklet`, `build` and `dsp`.                                                                                                                                                                                                         |
| `load`        | Extra asynchronous preparation (for example registering a worklet the `build` function creates); `load` runs it once per context.                                                                                                                                                                    |

What `defineModule` returns: a class with a static description.

```typescript fragment: generated from the declarations
interface ModuleType<
  P extends Record<string, ModuleParamSpec> = Record<string, ModuleParamSpec>,
  J extends Record<string, JackSpec> = Record<string, JackSpec>,
> {
  new (context: BaseAudioContext, options?: ModuleOptions<P>): Module<P, J>;
  readonly type: string;
  readonly title: string;
  describe(): ModuleDescription;
  load(context: BaseAudioContext): Promise<void>;
}
```

| Member       | What it does                                                                                                                                                                                                                                                                                     |
| ------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `type`       | The definition's `type`.                                                                                                                                                                                                                                                                         |
| `title`      | The definition's `title`.                                                                                                                                                                                                                                                                        |
| `describe()` | Plain JSON. Needs no instance and no AudioContext.                                                                                                                                                                                                                                               |
| `load()`     | Loads what the type needs (its worklet) once per context; safe to call again. After it resolves, `new` is synchronous. A worklet module throws if constructed before it; a `build` module needs no `load` unless its definition gives one. `ModuleDefinition.load` adds preparation of your own. |

The options of a module constructor.

```typescript fragment: generated from the declarations
interface ModuleOptions<P> {
  id?: string;
  params?: Partial<ValuesOf<P>>;
  voices?: number;
}
```

| Member   | What it does                                                                                                                                                  |
| -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `id`     | Names this instance in loop reports and saved data.                                                                                                           |
| `params` | Starting values; each is checked like a write and a bad one throws.                                                                                           |
| `voices` | How many voices the instance carries: the channels of each of its `voices` jacks, a whole number from 1 to 16. Fixed for the life of the instance. Default 1. |

The instance type of a module class (a subclass keeps its own type).

```typescript fragment: generated from the declarations
type ModuleOf<T extends abstract new (...args: any[]) => Module<any, any>> = InstanceType<T>;
```

A processor declared as data: params, jacks and the paths between them. `defineModule` returns a subclass of this; every jack is a `GainNode` the module owns, so a module's cables are plain wires the graph can solve, diff, fade and check for loops.

```typescript fragment: generated from the declarations
class Module<
  P extends Record<string, ModuleParamSpec> = Record<string, ModuleParamSpec>,
  J extends Record<string, JackSpec> = Record<string, JackSpec>,
> extends AudioProcessor<any, any> {
  readonly type: string;
  readonly title: string;
  readonly id?: string;
  readonly voices: number;
  readonly params: ParamsOf<P>;
  readonly jacks: {
    readonly [K in keyof J]: Jack;
  };
  readonly paths: readonly ModulePath[];
  readonly worklet: AudioWorkletNode | undefined;
  readonly [MODULE_BRAND] = true;
  readonly state: ReadonlyCell<Readonly<Record<string, ReportValue>>>;
  readonly tables: Readonly<Record<string, ModuleTable>>;
  get input(): AudioNode | undefined;
  get output(): AudioNode | undefined;
  settled(): Promise<void>;
  get activeVoices(): number;
  set activeVoices(n: number);
  onActiveVoices(listener: (n: number) => void): () => void;
  sumVoices(jack: Jack): GainNode;
  jack(name: string): Jack | undefined;
  describe(): ModuleInstanceDescription;
  reset(): void;
  dispose(): void;
}
```

| Member             | What it does                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| ------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `type`             | The definition's `type`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `title`            | The definition's `title`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `id`               | The id given to the constructor, or undefined.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `voices`           | The voices count given to the constructor (1 by default): the channels of every `voices` jack.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `params`           | The module's params, typed from the definition.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `jacks`            | The module's jacks by key.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `paths`            | The declared routes from input jacks to output jacks; the graph's latency and loop checks follow them.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `worklet`          | The module's `AudioWorkletNode`, for a worklet module (to listen to its port); undefined for a `build` module.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `[MODULE_BRAND]`   | Marks a module for the graph without importing this class. Not for application code.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `state`            | What the module's `dsp` kernel has reported with `io.report(...)`, merged: a plain object of numbers, strings, booleans and null, `{}` until the kernel reports. Updates at most `reportRate` times a second (default 30) and only when a reported value changed. Always `{}` for a module that is not a `dsp` module. Tracked. A browser runs a worklet only when its output reaches the destination, so `state` moves once the module's output reaches the speakers or a node that does.                                                                                                                                                                                                                                        |
| `tables`           | The tables the module's `dsp` kernel declared, by name: `module.tables.wave.set(data, { at, fade })` replaces one while the module plays. Naming a table the kernel did not declare throws and lists the declared ones. Empty for a module without `tables`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `input`            | The unity gain behind the first input jack, so a module is an endpoint like any processor; undefined when it has no input.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `output`           | The gain behind the first output jack; undefined when it has no output.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `settled()`        | Resolves when a worklet module's processor exists and has taken the latest state of its input jacks (`io.connected`). A port message reaches a processor at no fixed time, so an offline render that starts before it could run its first quanta with the old state; await this before `startRendering()`. A `dsp` module speaks the protocol; a custom `worklet` is waited for once it has answered a `{ connected, linkSeq }` message with `{ linkAck: linkSeq }` (post `{ ready: true }` when made, so the first message is not missed). A `tables.<name>.set` that the worklet has not yet taken is waited for too, so a render that follows hears it. Resolves at once for any other module, and after 2 s whatever happens. |
| `activeVoices`     | How many of the module's voices are live: 1 to `voices`, `voices` at first. A `dsp` module computes only the first `activeVoices` voices (the rest are silent and start clean when switched on), which is the cheap way to follow a Voices knob; other module types keep the number for their own use (`MidiToCv` allocates within it).                                                                                                                                                                                                                                                                                                                                                                                           |
| `onActiveVoices()` | Calls `listener(n)` each time `activeVoices` is set; returns a function that stops it. A meter of a `voices` jack follows the count this way.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `sumVoices()`      | A mono node that carries the exact sum of every voice of one of this module's `voices` jacks (an output to tap its level, say), for any voice count. The module owns the node and releases it on dispose. The jack must be one of this module's with `voices: true`.                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `jack()`           | A jack by name, for data-driven code; undefined when the module has no such jack.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `describe()`       | The type's description with this instance's `id` and the current value of every param.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `reset()`          | Clears audio state: delay lines, envelopes, phases. A worklet module's processor gets the message `{ reset: true }`; a `build` module runs the `reset` its function returned. Params keep their values, and so do a `dsp` module's `tables`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `dispose()`        | Releases the jacks, params, signals and the worklet, removes the module's `connect` edges and leaves every engine it was registered with. Safe to call twice. The worklet's processor gets the message `{ dispose: true }` and stops by returning `false` from `process()`; a custom `worklet` module must do the same, or its node stays alive.                                                                                                                                                                                                                                                                                                                                                                                  |

What `build` gets to wire a native module.

```typescript fragment: generated from the declarations
interface ModuleBuildEnv<P, J> {
  context: BaseAudioContext;
  id: string | undefined;
  voices: number;
  params: ParamsOf<P>;
  jacks: {
    readonly [K in keyof J]: GainNode;
  };
  signals: {
    readonly [K in keyof P as P[K] extends NumberParamSpec ? K : never]: AudioNode;
  };
  sum(jack: GainNode): GainNode;
  worklet(name: string, options?: AudioWorkletNodeOptions): AudioWorkletNode;
}
```

| Member      | What it does                                                                                                                                                                                                                                       |
| ----------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `context`   | The context the module is built on.                                                                                                                                                                                                                |
| `id`        | The `id` given to the constructor, or undefined (a noise source can seed itself from it, for example).                                                                                                                                             |
| `voices`    | The instance's voices count: the channels of every `voices` jack, 1 by default.                                                                                                                                                                    |
| `params`    | The module's params.                                                                                                                                                                                                                               |
| `jacks`     | The unity `GainNode` behind every jack: connect an input jack into your nodes and your nodes into an output jack. A `voices` jack has `voices` channels (explicit, discrete).                                                                      |
| `signals`   | Each number param as a signal: a node whose output is the knob value plus what the param's control inputs add, times `2 ** (octaves * signal)` for a control input with an octave depth. Connect it to a native `AudioParam` whose own value is 0. |
| `sum()`     | A mono node that carries the sum of every voice of a `voices` input jack, exact for any voice count (a native down-mix only sums 2, 4 and 6 channels). The module owns it and releases it on dispose.                                              |
| `worklet()` | Creates an `AudioWorkletNode` the module owns and closes on dispose. The worklet must have been registered by `load`.                                                                                                                              |

What `build` may return.

```typescript fragment: generated from the declarations
interface ModuleBuilt {
  latency?: number;
  reset?(): void;
  dispose?(): void;
}
```

| Member      | What it does                                                                 |
| ----------- | ---------------------------------------------------------------------------- |
| `latency`   | Processing delay in samples that delay compensation adds up. Default 0.      |
| `reset()`   | Called by `module.reset()`: clear delay lines, envelopes and phases.         |
| `dispose()` | Called once by `module.dispose()`, before the jacks and params are released. |

The worklet a module is built around.

```typescript fragment: generated from the declarations
interface ModuleWorklet {
  name: string;
  source: string;
  latency?: number;
  options?: AudioWorkletNodeOptions;
}
```

| Member    | What it does                                                                                                                                                      |
| --------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `name`    | The name the processor registers itself under.                                                                                                                    |
| `source`  | The worklet module's JavaScript source, loaded by `load`.                                                                                                         |
| `latency` | Processing delay in samples that delay compensation adds up. Default 0.                                                                                           |
| `options` | Extra `AudioWorkletNode` options (`processorOptions`, `outputChannelCount`, `channelInterpretation`, ...). The port counts come from the jacks unless given here. |

One route in a definition's `paths`.

```typescript fragment: generated from the declarations
interface ModulePathSpec<J> {
  from: JackKeys<J, "in">;
  to: JackKeys<J, "out">;
  delays?: boolean;
}
```

| Member   | What it does                                                                                                                                                                                                                                                                                                                                                         |
| -------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `from`   | The input jack's key.                                                                                                                                                                                                                                                                                                                                                |
| `to`     | The output jack's key.                                                                                                                                                                                                                                                                                                                                               |
| `delays` | True when the route delays by at least one render quantum; default false. Declare it only for a route that really holds the signal, such as one through a `DelayNode`: it makes a feedback loop through the module legal. The graph uses paths for the latency solve (a module with two independent routes does not make one wait for the other) and the loop check. |

One declared route through a module: `from` (an input jack) reaches `to` (an output jack), and `delays` says whether the route holds the signal for at least one render quantum.

```typescript fragment: generated from the declarations
interface ModulePath {
  from: string;
  to: string;
  delays: boolean;
}
```

| Member   | What it does                                                                                                            |
| -------- | ----------------------------------------------------------------------------------------------------------------------- |
| `from`   | The input jack's key.                                                                                                   |
| `to`     | The output jack's key.                                                                                                  |
| `delays` | True when the route delays by at least one render quantum, which makes a feedback loop through it legal. Default false. |

The most voices a module instance can carry (channels of a `voices` jack).

```typescript fragment: generated from the declarations
MAX_VOICES = 16;
```

<!-- /api -->

### Params and descriptions

<!-- api: core param NumberParamSpec ChoiceParamSpec ToggleParamSpec ModuleParamSpec ParamsOf ValuesOf ModuleDescription ParamDescription ParamValueDescription JackDescription ModuleInstanceDescription -->
<!-- Generated by `node scripts/gen-api.mjs --write` from the declarations of @audiorective/core. Edit the JSDoc in packages/core/src, not this block. -->

Factories for the params of a module definition.

```typescript fragment: generated from the declarations
param: {
  number: (options: Omit<NumberParamSpec, "kind">) => NumberParamSpec;
  choice: <const T extends string>(options: Omit<ChoiceParamSpec<T>, "kind">) => ChoiceParamSpec<T>;
  toggle: (options: Omit<ToggleParamSpec, "kind">) => ToggleParamSpec;
}
```

A number param of a module: a `SchedulableParam` on the instance.

```typescript fragment: generated from the declarations
interface NumberParamSpec {
  readonly kind: "number";
  readonly default: number;
  readonly min: number;
  readonly max: number;
  readonly step?: number;
  readonly label?: string;
  readonly unit?: string;
  readonly scale?: ParamScale;
  readonly smoothing?: number;
}
```

| Member      | What it does                                                                |
| ----------- | --------------------------------------------------------------------------- |
| `kind`      | Marks a number param.                                                       |
| `default`   | Starting value, and what `reset()` writes back.                             |
| `min`       | Lower bound for a control, in the param's unit.                             |
| `max`       | Upper bound for a control, in the param's unit.                             |
| `step`      | Increment for a control; absent means continuous.                           |
| `label`     | Display name; defaults to the param's key.                                  |
| `unit`      | Free-text unit, such as `"Hz"` or `"s"`.                                    |
| `scale`     | How a control travels from `min` to `max`: `"linear"` (default) or `"log"`. |
| `smoothing` | Seconds a `.value` write takes to settle; default 0.                        |

A param that is one of a fixed list of strings: a `Param<T>` on the instance.

```typescript fragment: generated from the declarations
interface ChoiceParamSpec<T extends string = string> {
  readonly kind: "choice";
  readonly default: T;
  readonly choices: readonly T[];
  readonly label?: string;
}
```

| Member    | What it does                               |
| --------- | ------------------------------------------ |
| `kind`    | Marks a choice param.                      |
| `default` | Starting value; one of `choices`.          |
| `choices` | The only values the param accepts.         |
| `label`   | Display name; defaults to the param's key. |

An on/off param: a `Param<boolean>` on the instance.

```typescript fragment: generated from the declarations
interface ToggleParamSpec {
  readonly kind: "toggle";
  readonly default: boolean;
  readonly label?: string;
}
```

| Member    | What it does                               |
| --------- | ------------------------------------------ |
| `kind`    | Marks a toggle param.                      |
| `default` | Starting value.                            |
| `label`   | Display name; defaults to the param's key. |

Any param of a module definition.

```typescript fragment: generated from the declarations
type ModuleParamSpec = NumberParamSpec | ChoiceParamSpec | ToggleParamSpec;
```

The typed `params` registry of a module made from the param specs `P`.

```typescript fragment: generated from the declarations
type ParamsOf<P> = {
  readonly [K in keyof P]: ParamOf<P[K]>;
};
```

The plain values of the params `P`, keyed like the specs.

```typescript fragment: generated from the declarations
type ValuesOf<P> = {
  [K in keyof P]: ValueOf<P[K]>;
};
```

What a module type says of itself, as plain JSON: no instance and no `AudioContext` needed.

```typescript fragment: generated from the declarations
interface ModuleDescription {
  type: string;
  title: string;
  description?: string;
  params: Record<string, ParamDescription>;
  jacks: Record<string, JackDescription>;
  paths: ModulePath[];
}
```

| Member        | What it does                                                       |
| ------------- | ------------------------------------------------------------------ |
| `type`        | The definition's `type`.                                           |
| `title`       | Display name.                                                      |
| `description` | One sentence on what the module does.                              |
| `params`      | Every param by key.                                                |
| `jacks`       | Every jack by key.                                                 |
| `paths`       | Which input reaches which output, and which of those routes delay. |

What `describe()` says of one param.

```typescript fragment: generated from the declarations
interface ParamDescription {
  kind: "number" | "choice" | "toggle";
  label: string;
  default: number | string | boolean;
  min?: number;
  max?: number;
  step?: number;
  unit?: string;
  scale?: ParamScale;
  choices?: readonly string[];
}
```

| Member    | What it does                          |
| --------- | ------------------------------------- |
| `kind`    | What kind of control the param wants. |
| `label`   | Display name.                         |
| `default` | Starting value.                       |
| `min`     | Lower bound of a number param.        |
| `max`     | Upper bound of a number param.        |
| `step`    | Increment of a number param.          |
| `unit`    | Unit of a number param.               |
| `scale`   | Control travel of a number param.     |
| `choices` | The values a choice param accepts.    |

What `describe()` says of one param on an instance: the description plus its current value.

```typescript fragment: generated from the declarations
interface ParamValueDescription extends ParamDescription {
  value: number | string | boolean;
}
```

| Member  | What it does           |
| ------- | ---------------------- |
| `value` | The param's value now. |

What `describe()` says of one jack.

```typescript fragment: generated from the declarations
interface JackDescription {
  label: string;
  description?: string;
  direction: "in" | "out";
  signal: "audio" | "control";
  moves?: string;
  depth?: ModDepth;
  port?: number;
  voices?: boolean;
  copy?: false;
  kind?: "pitch" | "gate";
}
```

| Member        | What it does                                                                                                              |
| ------------- | ------------------------------------------------------------------------------------------------------------------------- |
| `label`       | Display name.                                                                                                             |
| `description` | One sentence on what the jack does.                                                                                       |
| `direction`   | Which way the jack faces.                                                                                                 |
| `signal`      | What the jack carries.                                                                                                    |
| `moves`       | The param a control input moves.                                                                                          |
| `depth`       | How far a signal of +1 moves the `moves` param (the default is resolved): a number in the param's unit, or `{ octaves }`. |
| `port`        | The worklet port, when the definition fixed one.                                                                          |
| `voices`      | True when the jack carries one channel per voice of the module instance. Absent for a mono jack.                          |
| `copy`        | False for a `voices` input whose mono cable ends on voice 1 only (`copy: false`). Absent otherwise.                       |
| `kind`        | `"pitch"` or `"gate"` for a control jack declared with that kind; absent for audio and for a modulation signal.           |

What `describe()` says of an instance: the type's description plus its `id` and the current value of every param.

```typescript fragment: generated from the declarations
interface ModuleInstanceDescription extends Omit<ModuleDescription, "params"> {
  id?: string;
  voices: number;
  params: Record<string, ParamValueDescription>;
}
```

| Member   | What it does                                        |
| -------- | --------------------------------------------------- |
| `id`     | The id given to the constructor, when there is one. |
| `voices` | The instance's voices count.                        |
| `params` | Every param by key, with its current value.         |

<!-- /api -->

### Jacks

<!-- api: core jack JackOptions ControlInOptions JackSpec JackDirection JackSignal ModDepth OctaveDepth Jack -->
<!-- Generated by `node scripts/gen-api.mjs --write` from the declarations of @audiorective/core. Edit the JSDoc in packages/core/src, not this block. -->

Factories for the jacks of a module definition.

```typescript fragment: generated from the declarations
jack: {
  audioIn: (options?: JackOptions) => JackSpec<"in">;
  audioOut: (options?: JackOptions) => JackSpec<"out">;
  controlIn: (options?: ControlInOptions) => JackSpec<"in">;
  controlOut: (options?: JackOptions) => JackSpec<"out">;
}
```

Options every jack factory takes.

```typescript fragment: generated from the declarations
interface JackOptions {
  label?: string;
  description?: string;
  port?: number;
  voices?: boolean;
  copy?: boolean;
  kind?: "pitch" | "gate";
}
```

| Member        | What it does                                                                                                                                                                                                                                                                                       |
| ------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `label`       | Display name; defaults to the jack's key.                                                                                                                                                                                                                                                          |
| `description` | One sentence for a UI tooltip or an agent: what the jack does.                                                                                                                                                                                                                                     |
| `port`        | For a `worklet` module: the worklet's input or output index this jack is wired to. Default: the order of declaration among the module's inputs (or outputs), not counting `moves` jacks. Not allowed together with `moves`.                                                                        |
| `voices`      | The jack carries one channel per voice: as many channels as the module instance's `voices`. A mono output into a `voices` input is copied to every voice; a `voices` output into a mono input is refused (fold the voices down first, for example with `VoiceMix`). Default false: one channel.    |
| `copy`        | For a `voices` input: whether a mono cable is copied to every voice (default true). `false` ends a mono cable on voice 1 only, for a module that folds its voices into one signal (`sum`) and must not count the copies: a mono cable is then summed once and a `voices` cable once per voice.     |
| `kind`        | What a control jack carries, for a UI or an agent that colours cables: `"pitch"` (1 per octave) or `"gate"` (0 or 1, a rising edge starts something). A control jack without it carries a modulation signal (an envelope, an LFO, a level). Only a control jack may have one; it changes no sound. |

Options of `jack.controlIn`.

```typescript fragment: generated from the declarations
interface ControlInOptions extends JackOptions {
  moves?: string;
  depth?: ModDepth;
}
```

| Member  | What it does                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| ------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `moves` | The key of a number param this jack moves: the library feeds the jack's signal, multiplied by `depth`, into the param, where it adds to the knob value. In a `worklet` module that is the worklet's `AudioParam` of the same name; in a `build` module it is the param's own signal (`signals.<name>`). The module's DSP reads the param, not a separate input. Not allowed together with `port`. A control input without `moves` is a plain input the DSP reads itself.        |
| `depth` | How far a signal of +1 moves the `moves` param: a number adds that much in the param's own unit (default: half the param's range, `(max - min) / 2`); `{ octaves }` multiplies the param by `2 ** (signal * octaves)`, exactly; use it for pitch and filter cutoff, because a number is linear in the param's unit also for a `scale: "log"` param. An octave depth needs a `dsp` or `build` module. With both kinds on one param the value is `(knob + added) * 2 ** octaves`. |

A jack as declared by `jack.audioIn`, `jack.audioOut`, `jack.controlIn` or `jack.controlOut`.

```typescript fragment: generated from the declarations
interface JackSpec<D extends JackDirection = JackDirection> extends ControlInOptions {
  readonly direction: D;
  readonly signal: JackSignal;
}
```

| Member      | What it does              |
| ----------- | ------------------------- |
| `direction` | Which way the jack faces. |
| `signal`    | What the jack carries.    |

Which way a jack faces: `"in"` takes a signal into the module, `"out"` sends one out of it.

```typescript fragment: generated from the declarations
type JackDirection = "in" | "out";
```

What a jack carries: `"audio"` or `"control"` (a signal that moves a knob). The graph treats both as plain signal; the label tells UIs and agents how to draw and offer the jack.

```typescript fragment: generated from the declarations
type JackSignal = "audio" | "control";
```

How far a control signal of +1 moves the param it feeds: a number in the param's own unit, or `{ octaves }` for an exact exponential law around the knob value.

```typescript fragment: generated from the declarations
type ModDepth = number | OctaveDepth;
```

An exponential control depth: a signal of +1 multiplies the param by `2 ** octaves`.

```typescript fragment: generated from the declarations
interface OctaveDepth {
  octaves: number;
}
```

| Member    | What it does                                                          |
| --------- | --------------------------------------------------------------------- |
| `octaves` | Octaves a signal of +1 moves the param; negative values move it down. |

A named input or output of a module instance: the `GainNode` behind it and what the module says about it. Use a jack as an endpoint in `defineGraph` edges. Every jack is a unity `GainNode` the module owns (`jack.node`), so a cable is always a wire between two nodes that the graph can solve, diff, fade and check. A control input is a gain, not an `AudioParam`, for the same reason.

```typescript fragment: generated from the declarations
class Jack {
  readonly name: string;
  readonly label: string;
  readonly description?: string;
  readonly direction: JackDirection;
  readonly signal: JackSignal;
  readonly moves?: string;
  readonly depth?: ModDepth;
  readonly port?: number;
  readonly voices: boolean;
  readonly copy: boolean;
  readonly kind?: "pitch" | "gate";
  readonly spread?: GainNode;
  readonly node: GainNode;
  readonly owner: Module;
  readonly connected: ReadonlyCell<boolean>;
  constructor(init: {
    name: string;
    label: string;
    description?: string;
    direction: JackDirection;
    signal: JackSignal;
    moves?: string;
    depth?: ModDepth;
    port?: number;
    voices?: boolean;
    copy?: boolean;
    kind?: "pitch" | "gate";
    spread?: GainNode;
    node: GainNode;
    owner: Module;
    onLink?: (connected: boolean) => void;
  });
}
```

| Member        | What it does                                                                                                                                                                                                                                                                                                                                                             |
| ------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `name`        | The jack's key in the module definition.                                                                                                                                                                                                                                                                                                                                 |
| `label`       | Display name.                                                                                                                                                                                                                                                                                                                                                            |
| `description` | One sentence on what the jack does, when the definition gave one.                                                                                                                                                                                                                                                                                                        |
| `direction`   | Which way the jack faces.                                                                                                                                                                                                                                                                                                                                                |
| `signal`      | What the jack carries.                                                                                                                                                                                                                                                                                                                                                   |
| `moves`       | The param this control input moves, when it has one.                                                                                                                                                                                                                                                                                                                     |
| `depth`       | How far a signal of +1 moves the `moves` param (see `ModDepth`); undefined without `moves`.                                                                                                                                                                                                                                                                              |
| `port`        | The worklet port the jack is wired to, for a worklet module; undefined for a `moves` jack and for a build module.                                                                                                                                                                                                                                                        |
| `voices`      | True when the jack carries one channel per voice of its module (`module.voices`).                                                                                                                                                                                                                                                                                        |
| `copy`        | False for a `voices` input declared with `copy: false`: a mono cable ends on voice 1 only.                                                                                                                                                                                                                                                                               |
| `kind`        | `"pitch"` or `"gate"` for a control jack declared with that `kind`; undefined for audio and for a plain modulation signal.                                                                                                                                                                                                                                               |
| `spread`      | For a `voices` input of a module with more than one voice: the mono entry that copies a mono cable to every voice. The graph ends a cable that is not a `voices` output here. Undefined otherwise.                                                                                                                                                                       |
| `node`        | The unity `GainNode` that is this jack: cables connect to it, the module's DSP reads from or writes to it.                                                                                                                                                                                                                                                               |
| `owner`       | The module this jack belongs to.                                                                                                                                                                                                                                                                                                                                         |
| `connected`   | True while a cable of a graph (`defineGraph`, `AudioProcessor.connect`, a rack) touches this jack: an input has a cable going in, an output one going out. A removed cable counts as gone at once, before its fade has finished. A raw `node.connect` the graph does not know of is not counted. A `dsp` kernel reads it for its input jacks as `io.connected`. Tracked. |

<!-- /api -->

### Per-voice DSP

<!-- api: core dsp DspKernel DspIo DspTable DspTableSpec ReportValue ModuleTable TableSetOptions TableSetResult -->
<!-- Generated by `node scripts/gen-api.mjs --write` from the declarations of @audiorective/core. Edit the JSDoc in packages/core/src, not this block. -->

Declares the DSP of a module as a mono kernel: the library generates the `AudioWorklet`, runs `sample` for every voice of every sample frame and keeps one `state` per voice. Pass the result as `defineModule({ dsp })`. The name is neutral on purpose: a module with one voice (a sequencer, a clock) is still written as a kernel. A kernel that reads a block of data declares it in `tables`.

```typescript fragment: generated from the declarations
function dsp<S = undefined, T extends string = string, B = undefined>(kernel: DspKernel<S, T, B>): DspKernel<S, T, B>;
```

Mono DSP written once, for `defineModule({ dsp })`.

```typescript fragment: generated from the declarations
interface DspKernel<S = undefined, T extends string = string, B = undefined> {
  tables?: Readonly<Record<T, DspTableSpec>>;
  state?: () => S;
  shared?: (context: { readonly sampleRate: number }) => B;
  sample(io: undefined extends B ? DspIo<S, T, B> : Required<DspIo<S, T, B>>): void;
  body?(
    io: Pick<
      undefined extends B ? DspIo<S, T, B> : Required<DspIo<S, T, B>>,
      "shared" | "outputs" | "params" | "tables" | "connected" | "report" | "sampleRate"
    >,
  ): void;
  prelude?: string;
  options?: AudioWorkletNodeOptions;
  latency?: number;
  reportRate?: number;
}
```

| Member       | What it does                                                                                                                                                                                                                                                                                                        |
| ------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `tables`     | Blocks of data the kernel reads, by name, shared by every voice: a wavetable, an impulse response, a curve. Read them with `io.tables.<name>`; replace one while the module plays with `module.tables.<name>.set(data)`, which crossfades. `module.reset()` leaves the content as it is.                            |
| `state`      | Makes the state of one voice. Called once per voice when the module is built and again for a voice that is reset. Default: no state.                                                                                                                                                                                |
| `shared`     | Makes one object per module instance at construction and on reset. With shared or body, active voices run in index order at each frame before the next frame begins.                                                                                                                                                |
| `sample()`   | Runs once per sample frame for each active voice. Read `inputs` and `params`, write every key of `outputs`.                                                                                                                                                                                                         |
| `body()`     | Runs once after all active voices at each frame. Writes the mono outputs and reads the knobs without input modulation. Changes to shared reach voices on the next frame.                                                                                                                                            |
| `prelude`    | JavaScript source that runs in the worklet before the kernel: constants, tables and helper functions the kernel calls. The kernel functions are copied into the worklet as text, so they cannot use variables from the code around them; whatever they need besides `Math` and the other worklet globals goes here. |
| `options`    | Extra `AudioWorkletNode` options, such as `processorOptions`. The port counts and channel counts come from the jacks.                                                                                                                                                                                               |
| `latency`    | Processing delay in samples that delay compensation adds up. Default 0.                                                                                                                                                                                                                                             |
| `reportRate` | The most posts per second `io.report` makes to the page, 1 to 120. Default 30.                                                                                                                                                                                                                                      |

What a dsp kernel reads and writes for one sample frame of one voice.

```typescript fragment: generated from the declarations
interface DspIo<S = undefined, T extends string = string, B = undefined> {
  readonly tables: Readonly<Record<T, DspTable>>;
  readonly inputs: Readonly<Record<string, number>>;
  outputs: Record<string, number>;
  readonly params: Readonly<Record<string, number>>;
  state: S;
  readonly shared?: B;
  readonly connected: Readonly<Record<string, boolean>>;
  readonly voice: number;
  report(state: Readonly<Record<string, ReportValue>>): void;
  readonly sampleRate: number;
}
```

| Member       | What it does                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| ------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `tables`     | The kernel's tables by name, shared by every voice. Each is the one value the voices all see: while a replace fades, every voice reads the same mix at the same frame.                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `inputs`     | The module's input jacks that move no param, by jack name: this voice's sample. A jack without a cable reads 0. A mono jack reads the same value on every voice.                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `outputs`    | The module's output jacks, by jack name: write each one. A mono output takes the first voice's value unless the kernel has a body.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `params`     | The module's params, by param name, as this voice sees them: the knob value, plus what the control inputs that `moves` the param add (`depth` per unit) and times `2^(octaves * signal)` for an octave depth. A choice is its index in `choices`; a toggle is 0 or 1. Not clamped to the param's `min` and `max`.                                                                                                                                                                                                                                                                                                      |
| `state`      | This voice's own state, the object `state()` made for it.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `shared`     | The object made by shared() for this instance. Mutate its fields to pass values between voices and the body.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `connected`  | Whether a cable reaches each input jack, by jack name: `true` while a cable of a graph (a rack's, `defineGraph`, `connect`) ends on it, `false` for an unpatched jack. A `voices` jack counts a mono or a `voices` cable alike. It changes within a render quantum or two of the cable being patched or pulled (a pulled cable counts as gone at once, before its fade ends), the same for every voice, so a kernel can tell "unpatched" from "patched with silence" and fall back to its own clock.                                                                                                                   |
| `voice`      | The index of the voice this call is for, 0 to `voices - 1`. A kernel that reports state usually does so from voice 0 only.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `report()`   | Sends small state to the page: the values given become `module.state.value` (merged into what was reported before; a key keeps its value until it is reported again). Call it from `sample` whenever a value changes, such as the step a sequencer is on; a call whose values equal the last reported does nothing and costs one comparison per key, and the worklet posts at most `reportRate` times a second (default 30) and only when something changed. The state belongs to the module, not to a voice: every voice's calls write the same object. Values are numbers, strings, booleans or null; keep it small. |
| `sampleRate` | The context's sample rate in Hz.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |

One table a kernel reads in the worklet. Both readers return the crossfaded value while a `module.tables.<name>.set` fades in.

```typescript fragment: generated from the declarations
interface DspTable {
  readonly length: number;
  read(phase: number): number;
  at(index: number): number;
}
```

| Member   | What it does                                                                                                                                                                                                                                          |
| -------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `length` | The table's fixed length in samples.                                                                                                                                                                                                                  |
| `read()` | The value at `phase`, where 0 to 1 is one pass over the table: linear interpolation between the two nearest samples, wrapping at the end (phase 1 is phase 0). `phase` must be finite; a negative phase or one above 1 wraps. Use it for a wavetable. |
| `at()`   | The sample at the whole index `index` (a fraction is floored); an index outside 0 to `length - 1` reads 0. Use it for an impulse response or a curve.                                                                                                 |

The declaration of one table of a kernel.

```typescript fragment: generated from the declarations
interface DspTableSpec {
  length: number;
  init?: (index: number, size: number) => number;
}
```

| Member   | What it does                                                                                                                                                                                                                                                                                                  |
| -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `length` | The table's length in samples, a whole number from 2 to 1048576. Fixed: `set` replaces the content with exactly this many samples.                                                                                                                                                                            |
| `init`   | The starting content, `init(index, size)` with `size` the table's length in samples: called once per index in the worklet, so it is copied there as text and cannot use variables from the code around it (put helpers in the kernel's `prelude`). A result that is not finite becomes 0. Default: all zeros. |

A value a kernel reports to the page: what survives a structured clone and stays small.

```typescript fragment: generated from the declarations
type ReportValue = number | string | boolean | null;
```

One table of a `dsp` module, as the page sees it.

```typescript fragment: generated from the declarations
interface ModuleTable {
  readonly length: number;
  set(data: ArrayLike<number>, options?: TableSetOptions): Promise<TableSetResult>;
}
```

| Member   | What it does                                                                                                                                                                                                                                                                                  |
| -------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `length` | The table's length in samples, as the kernel declared it.                                                                                                                                                                                                                                     |
| `set()`  | Replaces the content with `data`, crossfaded. Resolves once the worklet has taken the replace: applied, or queued for `at` (a render that starts after `await module.settled()` hears it). Throws `RangeError` when `data` is not exactly `length` samples or has a value that is not finite. |

What `module.tables.<name>.set` takes.

```typescript fragment: generated from the declarations
interface TableSetOptions {
  at?: number;
  fade?: number;
  transfer?: boolean;
}
```

| Member     | What it does                                                                                                                                                                                                                    |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `at`       | The context time in seconds at which the new content starts to fade in; the worklet places it on that exact sample frame. Default: the next render quantum. A time already past applies at the next quantum and reports `late`. |
| `fade`     | How long the crossfade from the old content to the new takes, in seconds: 0 swaps on the frame, the default is 0.005. A replace that lands while a fade runs bakes the mix so far first, then fades from that.                  |
| `transfer` | Hand over the array's buffer instead of copying it (a `Float32Array` that spans its whole buffer; any other input is copied). The caller must not use the array afterwards.                                                     |

Where a `set` landed.

```typescript fragment: generated from the declarations
interface TableSetResult {
  frame: number;
  late: boolean;
}
```

| Member  | What it does                                                                                                |
| ------- | ----------------------------------------------------------------------------------------------------------- |
| `frame` | The context frame the replace starts on (it fades in from there).                                           |
| `late`  | `at` had already passed when the worklet received the set, so it starts at the next render quantum instead. |

<!-- /api -->

### Voice mix

<!-- api: core VoiceMix -->
<!-- Generated by `node scripts/gen-api.mjs --write` from the declarations of @audiorective/core. Edit the JSDoc in packages/core/src, not this block. -->

Folds the voices of a `voices` input into a stereo pair: the visible fold-down a `voices` output needs before it reaches a mono input. Voice `v` of `n` sits at pan `spread * (2v / (n - 1) - 1)` (voice 1 left, the last voice right; a single voice is centred) with a balance law: the near side stays at full level and the far side falls to 0. `spread` 0 gives the plain sum on both sides. Voices are summed, never averaged.

```typescript fragment: generated from the declarations
VoiceMix: ModuleType<
  {
    readonly level: NumberParamSpec;
    readonly spread: NumberParamSpec;
  },
  {
    readonly in: JackSpec<"in">;
    readonly left: JackSpec<"out">;
    readonly right: JackSpec<"out">;
  }
>;
```

<!-- /api -->

### Catalogs

<!-- api: core createCatalog catalogEntry Catalog CatalogEntry ConstructionOptions -->
<!-- Generated by `node scripts/gen-api.mjs --write` from the declarations of @audiorective/core. Edit the JSDoc in packages/core/src, not this block. -->

Groups module types so data (a saved patch, an agent's request) can name them: `catalog.get("vcf")`. An item is a module type, or a `catalogEntry(Type, options)` that gives the type construction options of its own. Throws when two types share a name.

```typescript fragment: generated from the declarations
function createCatalog(items: ReadonlyArray<ModuleType | CatalogEntry>): Catalog;
```

A module type that carries fixed construction options for `createCatalog`: whoever builds from the catalog (`createRack`, a DAW's patch) calls `catalog.create(type, context, ...)`, which starts from these options. Use it for what the module's constructor takes and a patch cannot state, such as `MidiToCv`'s `scale`; `params` given here are defaults the instance's own `params` override, and `voices`, when the builder passes one, wins.

```typescript fragment: generated from the declarations
function catalogEntry<T extends ModuleType>(type: T, options: Omit<ConstructionOptions<T>, "id">): CatalogEntry<T>;
```

What `createCatalog` returns: a set of module types looked up by name.

```typescript fragment: generated from the declarations
interface Catalog {
  readonly types: readonly ModuleType[];
  get(type: string): ModuleType | undefined;
  create(type: string, context: BaseAudioContext, options?: ModuleOptions<any>): Module;
  load(context: BaseAudioContext): Promise<void>;
  describe(): ModuleDescription[];
}
```

| Member       | What it does                                                                                                                                                                                                                                                                                             |
| ------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `types`      | The types, in the order given.                                                                                                                                                                                                                                                                           |
| `get()`      | The type with this `type` name, or undefined.                                                                                                                                                                                                                                                            |
| `create()`   | Builds an instance of the type named `type`, starting from the options its catalog entry carries (`catalogEntry`): `options` override them one by one, and `options.params` are laid over the entry's `params`. Throws when the catalog has no such type. Synchronous once `load(context)` has resolved. |
| `load()`     | Loads every type for the context (and the worklet of `engine.meter`); after it resolves every type constructs synchronously.                                                                                                                                                                             |
| `describe()` | The description of every type, as plain JSON.                                                                                                                                                                                                                                                            |

A module type with construction options of its own, made by `catalogEntry`.

```typescript fragment: generated from the declarations
interface CatalogEntry<T extends ModuleType = ModuleType> {
  readonly type: T;
  readonly options: Omit<ConstructionOptions<T>, "id">;
}
```

| Member    | What it does                                               |
| --------- | ---------------------------------------------------------- |
| `type`    | The module type.                                           |
| `options` | The options every instance the catalog builds starts from. |

The options a module class's constructor takes after the context: `ModuleOptions` for a defined module, its own extension (`MidiToCvOptions`) for a subclass.

```typescript fragment: generated from the declarations
type ConstructionOptions<T> = T extends new (context: BaseAudioContext, options?: infer O) => unknown ? NonNullable<O> : never;
```

<!-- /api -->

## Common errors

| Message                                                                                                                                                                                        | Cause                                                                                                                                                             | Fix                                                                                                            |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| `defineModule: needs a type, a non-empty string such as "vcf"`                                                                                                                                 | `type` is missing or empty.                                                                                                                                       | Give the module a stable `type`.                                                                               |
| `defineModule "<type>": needs a title`                                                                                                                                                         | `title` is missing or empty.                                                                                                                                      | Give the module a display `title`.                                                                             |
| `defineModule "<type>": give exactly one of worklet, build and dsp`                                                                                                                            | None of `worklet`, `build` and `dsp`, or more than one, was given.                                                                                                | Keep one: a worklet module or a native `build`.                                                                |
| `defineModule "<type>": jack "<key>" is an output and cannot move a param`                                                                                                                     | `moves` on an output jack.                                                                                                                                        | `moves` belongs to `jack.controlIn`.                                                                           |
| `defineModule "<type>": jack "<key>" has both port and moves; a moves jack feeds a param, not a worklet port`                                                                                  | One jack has `port` and `moves`.                                                                                                                                  | Keep one: `moves` feeds a param, `port` picks a worklet port.                                                  |
| `defineModule "<type>": jack "<key>" moves "<param>", which is not a number param; number params: <list>`                                                                                      | `moves` names a param that does not exist or is a choice or a toggle.                                                                                             | Name a `param.number` of the module.                                                                           |
| `defineModule "<type>": jack "<key>" depth must be a finite number in the param's unit, or { octaves: number }`                                                                                | `depth` is `NaN`, a string, or an `{ octaves }` without a finite number.                                                                                          | Give a finite number in the param's unit, or `{ octaves: <finite number> }`.                                   |
| `defineModule "<type>": jack "<key>" has a depth but moves no param`                                                                                                                           | `depth` without `moves`.                                                                                                                                          | Add `moves`, or remove `depth`.                                                                                |
| `defineModule "<type>": jack "<key>" needs a port that is a whole number from 0; got <port>`                                                                                                   | `port` is negative or not an integer.                                                                                                                             | Use 0, 1, 2 …                                                                                                  |
| `defineModule "<type>": jacks "<a>" and "<b>" both use input port <n>` (or `output port`)                                                                                                      | Two jacks of one worklet module are wired to the same port.                                                                                                       | Give each jack its own `port`.                                                                                 |
| `defineModule "<type>": path <from> -> <to>: "<jack>" is not an input jack; inputs: <list>` (or `an output jack; outputs: <list>`)                                                             | A path starts at an output jack, ends at an input jack, or names a jack the module lacks.                                                                         | A path goes from an input jack key to an output jack key.                                                      |
| `Module "<type>" is not loaded for this context: await the module class's load(context) once before constructing it …`                                                                         | A worklet module was constructed before `Type.load(context)` (or `catalog.load(context)`) resolved for that context.                                              | `await Type.load(context)` once per context, then construct.                                                   |
| `Module "<type>": worklet "<name>" has no AudioParam "<key>"; its AudioParams: <list>`                                                                                                         | A number param has no `AudioParam` of the same name in the worklet's `parameterDescriptors`.                                                                      | Declare the param in the worklet, or rename it.                                                                |
| `Module "<type>" has no param "<key>"; it has: <list>`                                                                                                                                         | `new Type(context, { params })` names a param the module lacks.                                                                                                   | Use one of the listed keys.                                                                                    |
| `Module "<type>": param "<key>": <message>`                                                                                                                                                    | A starting value in `params` is refused (wrong type, outside `min`..`max`, not a choice). The message is `param.check`'s.                                         | Pass a value the param accepts.                                                                                |
| `defineModule "<type>": jack "<key>" has an octave depth { octaves }, which a custom worklet module cannot apply; use a dsp or build module`                                                   | An octave `depth` on a control input of a `worklet` module, whose own worklet owns the param.                                                                     | Write the module as `dsp`, or as `build` with the param's signal.                                              |
| `defineModule "<type>": jack "<key>" moves "<param>" and carries voices; a voices control input that moves a param needs a dsp module (per-voice params)`                                      | `voices: true` together with `moves` on a `worklet` or `build` module: an `AudioParam` input is mono.                                                             | Write the module as `dsp`, or drop `voices` and let the jack move the param for all voices.                    |
| `defineModule "<type>": a dsp module wires its jacks by order, so jack "<key>" cannot have a port`                                                                                             | `port` on a jack of a `dsp` module.                                                                                                                               | Remove `port`; the jacks take ports in order of declaration.                                                   |
| `defineModule "<type>": dsp needs a kernel with a sample function (see dsp())`                                                                                                                 | `dsp` is not an object with a `sample` function.                                                                                                                  | Pass `dsp({ sample(io) { ... } })`.                                                                            |
| `defineModule "<type>": dsp reportRate must be from 1 to 120 per second; got <n>`                                                                                                              | A `dsp` kernel's `reportRate` is outside 1 to 120 or not a number.                                                                                                | Pass the most posts per second `io.report` makes, 1 to 120, or omit it for 30.                                 |
| `defineModule "<type>": dsp table "<name>" needs a length that is a whole number from 2 to 1048576; got <n>`                                                                                   | A table's `length` is missing, fractional, below 2 or above 1048576.                                                                                              | Declare a whole `length` from 2 to 1048576.                                                                    |
| `defineModule "<type>": dsp table "<name>" init must be a function; got <type>`                                                                                                                | A table's `init` is not a function.                                                                                                                               | Pass `init: (index, length) => number`, or omit it for zeros.                                                  |
| `Module "<type>" has no table "<name>"; its tables: <list>`                                                                                                                                    | `module.tables.<name>` names a table the kernel did not declare.                                                                                                  | Use one of the listed names, or declare the table in the kernel's `tables`.                                    |
| `Module "<type>": table "<name>" takes exactly <length> samples; got <n>`                                                                                                                      | `set` got data of another length (a `RangeError`).                                                                                                                | Pass exactly the declared `length`; a table of another length is another table.                                |
| `Module "<type>": table "<name>" has a value that is not finite at index <i>; got <v>`                                                                                                         | `set` got a `NaN` or infinite sample (a `RangeError`).                                                                                                            | Clean the data; a kernel would spread it to every voice.                                                       |
| `Module "<type>": table "<name>" fade must be a finite number of seconds, 0 or more; got <n>`                                                                                                  | `set` got a negative or non-finite `fade` (a `RangeError`).                                                                                                       | Pass 0 or a positive number of seconds, or omit it for 0.005.                                                  |
| `Module "<type>": table "<name>" at must be a finite context time in seconds; got <n>`                                                                                                         | `set` got a `NaN` or infinite `at` (a `RangeError`).                                                                                                              | Pass a context time such as `context.currentTime + 0.5`, or omit it.                                           |
| `defineModule "<type>": param "<key>" starts with "__", which dsp modules reserve for the library`                                                                                             | A param of a `dsp` module is named with a leading `__`.                                                                                                           | Rename the param.                                                                                              |
| `defineModule "<type>": dsp <sample, state, shared or body> must be a function; got <type>`                                                                                                    | A kernel field is not a function.                                                                                                                                 | Pass functions.                                                                                                |
| `defineModule "<type>": dsp <sample, state, shared or body> is a native or bound function and cannot be copied into the worklet; write it as a plain function`                                 | The kernel function is bound or native, so it has no source to copy.                                                                                              | Write it as a plain function or method.                                                                        |
| `defineModule "<type>": the dsp kernel uses "<name>", which does not exist inside the worklet. The kernel functions are serialised into an AudioWorklet, …`                                    | The kernel uses a variable from the code around it, or the page (`window`, `performance`).                                                                        | Put constants and helpers in the kernel's `prelude` string, or inside the function.                            |
| `defineModule "<type>": the dsp kernel does not compile as worklet code: <message>`                                                                                                            | The `prelude` or a kernel function is not valid JavaScript for the worklet.                                                                                       | Fix the syntax the message names.                                                                              |
| `Module "<type>": voices must be a whole number from 1 to 16; got <n>`                                                                                                                         | `new Type(context, { voices })` with a count that is not an integer from 1 to 16.                                                                                 | Pass a whole number from 1 to 16.                                                                              |
| `Module "<type>": activeVoices must be a whole number from 1 to <voices>; got <n>`                                                                                                             | `module.activeVoices` was set outside 1 to the instance's `voices`.                                                                                               | Set a whole number from 1 to `module.voices`.                                                                  |
| `defineGraph: <edge>: <jack> carries one signal per voice and <jack> takes a single signal; fold the voices down first (a VoiceMix module sums them), or give the receiving jack voices: true` | Reported in `graph.refused` and by `graph.check` with `reason: "voices"` (not thrown): a `voices` output feeds a mono jack, a plain node, a processor or a param. | Put a `VoiceMix` (or your own folding module) between them, or declare the receiving jack with `voices: true`. |
| `Module "<type>": sumVoices: jack "<key>" does not carry voices`                                                                                                                               | `sumVoices` got a jack of another module, or one declared without `voices: true`.                                                                                 | Pass a `voices` jack of this module.                                                                           |
| `defineModule "<type>": jack "<key>" has copy but is not a voices input`                                                                                                                       | `copy` on an output jack or on a jack without `voices: true`.                                                                                                     | Remove `copy`, or declare the input with `voices: true`.                                                       |
| `defineModule "<type>": jack "<key>" has kind …; only a control jack takes kind "pitch" or "gate"`                                                                                             | `kind` on an audio jack, or a kind other than `"pitch"` and `"gate"`.                                                                                             | Leave `kind` off an audio jack; a plain modulation signal has no kind.                                         |
| `Catalog.create: there is no module type "<type>"; the types are: <list>`                                                                                                                      | `catalog.create` was asked for a type the catalog does not have.                                                                                                  | Use one of the listed types, or add it to `createCatalog`.                                                     |
| `createCatalog: two module types are named "<type>"`                                                                                                                                           | Two types in one catalog share a `type`.                                                                                                                          | Give each type its own `type`.                                                                                 |
| `defineGraph: fade must be a finite number of seconds, 0 or more; got <n>`                                                                                                                     | An edge's or the graph's `fade` is negative, `NaN` or infinite.                                                                                                   | Use 0 or a positive number of seconds.                                                                         |
| `defineGraph: <edge> would close a delay-free loop (<a> -> <b> -> <a>). A feedback loop needs a DelayNode, a module path declared with delays: true, or an AudioProcessor in it.`              | Reported in `graph.refused` and by `graph.check` (not thrown): the edge closes a loop in which no hop is known to delay, so it would be silent.                   | Break the loop with a `DelayNode`, a module path with `delays: true`, or drop the cable.                       |
| `defineGraph: <edge>: <jack> is an input jack, and an edge starts at an output jack` (or `an output jack, and an edge ends at an input jack`)                                                  | Reported in `graph.refused` and by `graph.check` (not thrown): an edge from an input jack or into an output jack.                                                 | Start edges at output jacks and end them at input jacks.                                                       |
| `defineGraph: <edge> is already in the graph`                                                                                                                                                  | Reported by `graph.check` (not thrown): the identical edge exists.                                                                                                | Skip the duplicate.                                                                                            |
| `AudioEngine.keyed: two items have the key "<key>"; keys must be unique`                                                                                                                       | The list given to `engine.keyed` has two items with one `key`.                                                                                                    | Make `key(item)` unique per item.                                                                              |
