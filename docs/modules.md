---
title: Modules
---

A module is a processor declared as data: its params, its jacks (named inputs and outputs) and the paths between them. Declaring it gives a type that describes itself as plain JSON (for a UI, a saved patch or an agent), builds instances synchronously, and wires into [`defineGraph`](./core-processors.md#graph-helpers-definegraph) by jack, so the graph can solve its latency, refuse a loop that cannot sound, and fade cables in and out.

Use a module when one thing has several named inputs and outputs, or when the same description must drive more than a class (a catalog, a patch file, agent tools). Ready-made oscillators, envelopes and the like are in [Synth modules](./synth.md); the song position as signals (`createSongClock`) is in [Clock](./clock.md#the-song-position-as-signals); a patch of modules and cables saved as JSON, with a live graph kept equal to it and tools for an agent, is [Rack](./rack.md). Use an [`AudioProcessor`](./authoring-processors.md) subclass for a single-input, single-output unit written once.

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
- **`Type.describe()`** returns plain JSON from the definition alone: no instance and no `AudioContext`. It lists each param (`kind`, `label`, `default`, `min`, `max`, `step`, `unit`, `scale`, `choices`), each jack (`label`, `description`, `direction`, `signal`, `voices` when it carries voices, and for a control input `moves` and the resolved `depth`) and the `paths` (`from`, `to`, `delays`).
- **`createCatalog(items)`** returns `{ types, get(type), create(type, context, options?), load(context), describe() }` so data (a saved patch, an agent's request) names a type: `catalog.get("echo")`. Two types with one `type` throw. An item is a module type, or `catalogEntry(Type, options)` for a type that is always built with the same construction options; see [Construction options in a catalog](#construction-options-in-a-catalog).

## Params

| Spec                                                                            | Instance            | Notes                                                                                               |
| ------------------------------------------------------------------------------- | ------------------- | --------------------------------------------------------------------------------------------------- |
| `param.number({ default, min, max, step?, label?, unit?, scale?, smoothing? })` | `SchedulableParam`  | `unit`, `scale`, `position`, `format` and `check` work as on any [`Param`](./core-params.md#paramt) |
| `param.choice({ default, choices, label? })`                                    | `Param<"a" \| "b">` | Plain state: a worklet does not see it unless the module forwards it                                |
| `param.toggle({ default, label? })`                                             | `Param<boolean>`    | Plain state, like a choice                                                                          |

In a **worklet** module a number param is bound to the worklet's `AudioParam` of the same name (the worklet must declare it in `parameterDescriptors`). A **`dsp`** module generates its worklet and binds every param itself (see [Per-voice DSP](#per-voice-dsp)). In a **`build`** module a number param is backed by a constant signal, handed to `build` as `signals.<name>`: connect it to a native `AudioParam` whose own value is 0 (a `DelayNode`'s `delayTime` or a `GainNode`'s `gain` are 0 until you set them). `build` also gets `context`, `jacks`, the instance's `id` (a noise source can seed itself from it), `voices` (the instance's voices count), `sum(jack)` (see [Voices](#voices)) and `worklet(name, options?)`. `new Type(context, { id, params })` takes starting values; each is checked like `param.check` and a bad one throws.

## Jacks

`jack.audioIn()`, `jack.audioOut()`, `jack.controlIn({ moves?, depth? })` and `jack.controlOut()` each take `label`, `description`, `port` and `voices` (a `voices` input also takes `copy`; a control jack also takes `kind: "pitch" | "gate"`, which `describe()` and `jack.kind` report so a UI can colour a cable by what it carries, and which changes no sound: a control jack without it carries a modulation signal). **Every jack is a unity `GainNode` the module owns** (`module.jacks.out.node`): a cable is always a wire between two nodes, so the graph can solve, diff, fade and check it. A bare `AudioParam` cannot be an endpoint with the same guarantees, and an edge into one is invisible to loop detection, which is why a control input is a gain and not a param.

- **`audioIn` and `audioOut` of a worklet module** are wired to the worklet's input and output ports: by `port`, or by order of declaration among the inputs (or outputs), not counting `moves` jacks. Two jacks on one port throw.
- **One rule for a control input: `moves`.** `jack.controlIn({ moves: "cutoff" })` makes the library feed the jack's signal, multiplied by `depth`, into the param named `cutoff`, where it **adds** to the knob value: in a worklet module that is the worklet's `AudioParam` of that name, in a `build` module it is the param's own signal. The worklet reads the param, not a separate input. `moves` names a number param of the module, and `port` and `moves` never go on one jack. A control input without `moves` is a plain input the DSP reads itself (a worklet port).
- **`depth`** is how far a signal of +1 moves the param: a number adds that much in the param's own unit, or `{ octaves }` multiplies the param by `2 ** (signal * octaves)`. The default is a number, **half the param's range**, `(max - min) / 2`, so a full-scale signal sweeps the whole range around its middle (a cutoff from 20 Hz to 20 kHz moves by about 10 kHz, not by 1 Hz). A number is linear in the param's unit also for a `scale: "log"` param; `{ octaves }` is the law for pitch and filter cutoff. See [Control depth in octaves](#control-depth-in-octaves).
- **`jack.signal`** (`"audio"` or `"control"`) tells a UI or an agent how to offer the jack; the graph treats both as signal.

## Paths

`paths` lists which input jack reaches which output jack and whether that route **delays** by at least one render quantum:

```text
paths: [{ from: "in", to: "out", delays: true }]
```

The default is every input reaching every output, delay-free. The graph uses the paths twice: the latency solve (a module with two independent routes does not make one wait for the other) and the loop check below. Declare `delays: true` only for a route that really holds the signal, such as one through a `DelayNode`: it makes a feedback loop through it legal.

## Voices

A module instance carries a **voices count**: `new Type(context, { voices: 8 })`, a whole number from 1 to 16 (`MAX_VOICES`), 1 by default and fixed for the life of the instance. A jack made with `voices: true` carries **one channel per voice**: its `GainNode` has exactly `voices` channels, never mixed by a speaker layout. Other jacks are mono.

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

The edge rules, applied by [`defineGraph`](./core-processors.md#graph-helpers-definegraph) and reported by `check` and `refused`:

| From                        | Into                                             | Result                                                                                                            |
| --------------------------- | ------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------- |
| a `voices` output           | a `voices` input                                 | One channel per voice. A receiver with fewer voices drops the extra ones; with more, the extra voices are silent. |
| a mono output (or any node) | a `voices` input                                 | Copied to every voice.                                                                                            |
| a mono output               | a mono input                                     | As before.                                                                                                        |
| a `voices` output           | a mono input, a plain node, a processor, a param | **Refused** with `reason: "voices"`: fold the voices down first.                                                  |

The refusal is static, by the jack's declaration, whatever the voices count: `graph.check(edge)` returns `{ ok: false, reason: "voices", message }` and an edge in the list lands in `graph.refused` with the same reason, naming both jacks and saying to fold the voices down first (a [`VoiceMix`](#fold-voices-down-with-voicemix), or a receiving jack with `voices: true`).

The library handles the Web Audio facts a hand-built polyphony trips on, so a patch needs no twin jacks or voice-count analysis:

- A worklet's output channel count is fixed when the node is made, so a `voices` output of a worklet or `dsp` module is made `voices` channels wide from the instance's voices count.
- A mono cable and a `voices` cable on one jack both reach every voice: the mono cable ends on the jack's `spread` entry, which copies it to every channel, and the `voices` cable ends on the jack itself. Cables are plain `defineGraph` edges, faded and compensated like any other.
- A module that folds its voices (a mixer, an output) declares the input `voices: true, copy: false`: a mono cable then ends on voice 1 only instead of being copied to every voice, so `sum` adds each cable once. A native down-mix only sums 2, 4 or 6 channels, so a `voices` input read by native nodes is folded with `sum(jack)` in `build`: a mono node carrying the exact sum of every voice, for any voice count. `module.sumVoices(jack)` does the same for a jack of an existing instance (a level tap on a `voices` output, say). `VoiceMix` is built on it.
- An `AudioParam` input is mono, so a control input that `moves` a param on a `voices` jack needs a `dsp` module, which applies it per voice. `defineModule` throws for the other types.

`module.activeVoices` (1 to `voices`, `voices` at first) limits the voices a module uses: a `dsp` module computes only the first `activeVoices` voices and leaves the rest silent, which is the cheap way to follow a Voices knob; `MidiToCv` allocates within it.

## Per-voice DSP

`dsp(kernel)` declares the DSP of a module as **mono code written once**. The library generates the `AudioWorklet`, calls `sample` once per sample frame for every active voice and keeps one `state` per voice.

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

- **`inputs`** is keyed by jack name: the sample of this voice (a mono jack reads the same value on every voice). A jack without a cable reads 0. A jack that `moves` a param is not in `inputs`; the library applies it.
- **`params`** is keyed by param name, as this voice sees it: the knob value, plus what the control inputs that `moves` the param add (a number `depth` adds `depth * signal`), times `2 ** (octaves * signal)` for an octave depth. It is not clamped to the param's `min` and `max`. A choice is its index in `choices`, a toggle is 0 or 1. The values are read once per render quantum from the param's `AudioParam` (k-rate), so a knob moved by a scheduled ramp steps once per quantum.
- **`outputs`** is keyed by jack name: write every key (each starts at 0 for every sample). A mono output takes voice 1's value.
- **`state`** is the object `state()` made for this voice. A voice beyond `activeVoices` lets go of its state and starts from a fresh one when it is switched on; `module.reset()` makes fresh states for every voice.
- **`connected`** is keyed by input jack name and says whether a cable reaches it now: `true` while a cable of a graph (a rack's, `defineGraph`, `connect`) ends on the jack, `false` for an unpatched one, a mono or a `voices` cable on a `voices` jack alike. A pulled cable counts as gone at once, before its fade ends. Use it to tell "unpatched" from "patched with silence", where `inputs` reads 0 for both.
- **`voice`** is the index of the voice the call is for, 0 to `voices - 1`.
- **`report(state)`** sends small state to the page; see [Know the inputs, report state](#know-the-inputs-report-state).
- **`tables`** declares blocks of data the kernel reads as `io.tables.<name>`, replaced from the page with `module.tables.<name>.set`; see [Tables](#tables).
- **`prelude`** is JavaScript that runs in the worklet before the kernel: constants, tables and helper functions the kernel calls. The kernel functions are **copied into the worklet as text**, so they cannot use variables from the code around them. A kernel that does (or that touches the page: `window`, `document`, `performance`) makes `defineModule` throw with the name it used, because the module is run once on silence when it is defined.
- `options` adds `AudioWorkletNode` options (`processorOptions`), `latency` is in samples. Jacks are wired by order of declaration (a `dsp` module takes no `port`).

The helper is named `dsp`, not for voices: a module with one voice (a sequencer, a clock) is still a kernel, and the per-voice work is the library's, not the author's. `module.worklet` is the generated `AudioWorkletNode`; its port accepts `{ reset: true }`.

### Tables

A kernel cannot take an array as a param, and the worklet cannot ask the page for one, so a block of data (a wavetable, an impulse response, a curve) is declared with **`tables`** and read with **`io.tables.<name>`**. Each table has a fixed `length` and an optional `init(index, size)` that fills it in the worklet (a function copied there as text, like the kernel: no outside variables). The table belongs to the module and is shared by every voice.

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

- **`io.tables.<name>.read(phase)`** is for a wavetable: `phase` 0 to 1 is one pass, linearly interpolated between the two nearest samples and wrapping at the end (a negative phase or one above 1 wraps too; it must be finite).
- **`io.tables.<name>.at(index)`** is the sample at a whole index, for an impulse response or a curve (a fraction is floored; an index outside the table reads 0). **`.length`** is the declared length.
- **`module.tables.<name>.set(data, { at?, fade?, transfer? })`** replaces the content with exactly `length` finite samples (a `Float32Array` or an array of numbers) and resolves to `{ frame, late }` once the worklet has taken it. `at` is a context time: the replace starts on that exact sample frame; a time already past starts at the next render quantum and reports `late: true`. `fade` is the crossfade in seconds (default 0.005; 0 swaps on the frame). `transfer: true` hands over the array's buffer instead of copying it.
- **While a replace fades**, `read` and `at` return `(1 - m) * old + m * new` with `m` rising linearly from 0 to 1 over the fade, the same `m` on every voice at every frame, so the kernel needs no code for a click-free swap. A replace that lands during a fade bakes the mix so far into one table and fades from it to the new content, so nothing jumps. The old table is dropped when its fade ends: a module keeps at most the table and the one it is fading to.
- **Offline.** A `set` that the worklet has not taken yet is part of `module.settled()`, so a render that starts after `await module.settled()` hears it, even one placed with `at`. A table keeps its content through `module.reset()`, which clears voice state only.
- **Not in this release:** a table per voice, a replace of another length, reading a table back on the page and sharing a table between modules. Send small values to the page with `report`, and give the kernel a second table for a second sound.

### Know the inputs, report state

A kernel runs in the worklet and cannot ask the page anything, so two things come to it as data. **`io.connected.<jack>`** is whether a cable reaches that input jack. **`io.report({ ... })`** sends small state to the page, which reads it as the cell **`module.state`**: a plain object of numbers, strings, booleans and null, `{}` until the kernel reports. `report` merges (a key keeps its value until it is reported again), does nothing when the values equal the last reported ones, and the worklet posts at most `reportRate` times a second (default 30) and only when something changed, so calling it every sample from voice 0 is fine. A kernel whose output is not pulled by a destination does not run (a browser skips a worklet with nothing downstream), so `state` moves once the module's output reaches the speakers or a node that does.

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

The same port protocol serves a **custom `worklet` module**: the library posts `{ connected: { <input jack>: boolean }, linkSeq }` whenever a cable is patched or pulled (and again once the processor says `{ ready: true }`), and a processor that answers `{ linkAck: linkSeq }` makes `module.settled()` wait for it; a processor that posts `{ state: { ... } }` sets `module.state`. A port message reaches a processor at no fixed time, so before an offline render await `module.settled()` (a `dsp` module speaks the protocol; it resolves at once for a module with no worklet, and after 2 s whatever happens).

`Jack.connected` is the same flag as a tracked cell on the page, for any module: `effect(() => cableLed.hidden = !seq.jacks.clock.connected.value)`. A raw `node.connect` that the graph does not know of is not counted.

## Control depth in octaves

`jack.controlIn({ moves: "freq", depth: { octaves: 2 } })` makes a signal of +1 multiply the param by `2 ** 2`, and a signal of -1 by `2 ** -2`: `base * 2 ** (signal * octaves)`, exactly, with the knob value as the base. It applies **per voice** on a `voices` jack of a `dsp` module (the kernel's `params` already hold it). In a `build` module the jack is mono and `signals.<name>` is the converted signal: a small worklet computes `base * 2 ** (signal * octaves)` and the module connects it to a native param with value 0, as for any signal. Octave and number depths on one param combine as `(knob + added) * 2 ** octaves`. A custom `worklet` module cannot take an octave depth (its own worklet owns the param): use `dsp` or `build`.

## Fold voices down with `VoiceMix`

`VoiceMix` takes a `voices` input and gives a stereo pair on its `left` and `right` outputs: the visible fold-down the edge rule asks for.

```typescript
import { VoiceMix } from "@audiorective/core";

declare const context: AudioContext;
await VoiceMix.load(context);
const mix = new VoiceMix(context, { voices: 8, params: { level: 0.7, spread: 0.4 } });
console.log(mix.jacks.left.direction, mix.params.spread.format());
```

Voices are **summed**, never averaged: `level` (0 to 2, default 1) multiplies the sum. `spread` (0 to 1, default 0) puts voice `v` of `n` at pan `spread * (2v / (n - 1) - 1)`, voice 1 left and the last voice right; a single voice stays in the centre. The law is a balance: the near side keeps full level and the far side falls to 0, so `spread` 0 gives the plain sum on both sides. A mono cable into `in` is copied to every voice first, so it sums to `n` times its level.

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

`module.dispose()` disconnects the jacks, stops the worklet's processor (a message `{ dispose: true }`, answered by `process()` returning `false`; a custom `worklet` module must do the same, or its node stays alive) and closes its port, removes the module's `connect` edges and leaves every engine it was registered with. An instance as a plain endpoint (`[amp, echo]` or `amp.connect(echo)`) uses its first input jack and its first output jack.

## Construction options in a catalog

A class that extends a module type can take constructor options a patch cannot state: `MidiToCv`'s `scale`, for a rack whose cables use another signal convention. Whoever builds from a catalog (a rack, a DAW's patch) builds through `catalog.create(type, context, options)`, and an entry made with `catalogEntry(Type, options)` carries the options every instance starts from:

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

`options` are typed from the class's constructor (`MidiToCvOptions` here, without `id`). The options the builder passes override the entry's one by one, and `params` are laid over the entry's `params` (the entry's are defaults). `createRack` passes `id`, the patch's `params` and its `voices`, so those win and everything else (`scale`) comes from the entry. `catalog.get(type)` is still the bare class, and `describe()` is the type's own description.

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
| `defineModule "<type>": dsp <sample or state> must be a function; got <type>`                                                                                                                  | `state` or `sample` is not a function.                                                                                                                            | Pass functions.                                                                                                |
| `defineModule "<type>": dsp <sample or state> is a native or bound function and cannot be copied into the worklet; write it as a plain function`                                               | The kernel function is bound or native, so it has no source to copy.                                                                                              | Write it as a plain function or method.                                                                        |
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
