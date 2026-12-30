/** One table a kernel reads in the worklet. Both readers return the crossfaded value while a `module.tables.<name>.set` fades in. */
export interface DspTable {
  /** The table's fixed length in samples. */
  readonly length: number;
  /**
   * The value at `phase`, where 0 to 1 is one pass over the table: linear interpolation between the two nearest samples, wrapping at the end (phase 1 is phase 0). `phase` must be finite;
   * a negative phase or one above 1 wraps. Use it for a wavetable.
   */
  read(phase: number): number;
  /** The sample at the whole index `index` (a fraction is floored); an index outside 0 to `length - 1` reads 0. Use it for an impulse response or a curve. */
  at(index: number): number;
}

/** The declaration of one table of a kernel. */
export interface DspTableSpec {
  /** The table's length in samples, a whole number from 2 to 1048576. Fixed: `set` replaces the content with exactly this many samples. */
  length: number;
  /**
   * The starting content, `init(index, size)` with `size` the table's length in samples: called once per index in the worklet, so it is copied there as text and cannot use variables from the code around it (put helpers in the kernel's `prelude`).
   * A result that is not finite becomes 0. Default: all zeros.
   */
  init?: (index: number, size: number) => number;
}

/** What a dsp kernel reads and writes for one sample frame of one voice. */
export interface DspIo<S = undefined, T extends string = string, B = undefined> {
  /** The kernel's tables by name, shared by every voice. Each is the one value the voices all see: while a replace fades, every voice reads the same mix at the same frame. */
  readonly tables: Readonly<Record<T, DspTable>>;
  /** The module's input jacks that move no param, by jack name: this voice's sample. A jack without a cable reads 0. A mono jack reads the same value on every voice. */
  readonly inputs: Readonly<Record<string, number>>;
  /** The module's output jacks, by jack name: write each one. A mono output takes the first voice's value unless the kernel has a body. */
  outputs: Record<string, number>;
  /**
   * The module's params, by param name, as this voice sees them: the knob value, plus what the control inputs that `moves` the param add
   * (`depth` per unit) and times `2^(octaves * signal)` for an octave depth. A choice is its index in `choices`; a toggle is 0 or 1.
   * Not clamped to the param's `min` and `max`.
   */
  readonly params: Readonly<Record<string, number>>;
  /** This voice's own state, the object `state()` made for it. */
  state: S;
  /** The object made by shared() for this instance. Mutate its fields to pass values between voices and the body. */
  readonly shared?: B;
  /**
   * Whether a cable reaches each input jack, by jack name: `true` while a cable of a graph (a rack's, `defineGraph`, `connect`) ends on it, `false` for an unpatched jack. A
   * `voices` jack counts a mono or a `voices` cable alike. It changes within a render quantum or two of the cable being patched or pulled (a pulled cable counts as gone at once,
   * before its fade ends), the same for every voice, so a kernel can tell "unpatched" from "patched with silence" and fall back to its own clock.
   */
  readonly connected: Readonly<Record<string, boolean>>;
  /** The index of the voice this call is for, 0 to `voices - 1`. A kernel that reports state usually does so from voice 0 only. */
  readonly voice: number;
  /**
   * Sends small state to the page: the values given become `module.state.value` (merged into what was reported before; a key keeps its value until it is reported again). Call it from
   * `sample` whenever a value changes, such as the step a sequencer is on; a call whose values equal the last reported does nothing and costs one comparison per key, and the worklet posts
   * at most `reportRate` times a second (default 30) and only when something changed. The state belongs to the module, not to a voice: every voice's calls write the same object. Values are
   * numbers, strings, booleans or null; keep it small.
   */
  report(state: Readonly<Record<string, ReportValue>>): void;
  /** The context's sample rate in Hz. */
  readonly sampleRate: number;
}

/** A value a kernel reports to the page: what survives a structured clone and stays small. */
export type ReportValue = number | string | boolean | null;

/** Mono DSP written once, for `defineModule({ dsp })`. */
export interface DspKernel<S = undefined, T extends string = string, B = undefined> {
  /**
   * Blocks of data the kernel reads, by name, shared by every voice: a wavetable, an impulse response, a curve. Read them with `io.tables.<name>`; replace one while the module plays with
   * `module.tables.<name>.set(data)`, which crossfades. `module.reset()` leaves the content as it is.
   */
  tables?: Readonly<Record<T, DspTableSpec>>;
  /** Makes the state of one voice. Called once per voice when the module is built and again for a voice that is reset. Default: no state. */
  state?: () => S;
  /** Makes one object per module instance at construction and on reset. With shared or body, active voices run in index order at each frame before the next frame begins. */
  shared?: (context: {
    /** The context's sample rate in Hz. */
    readonly sampleRate: number;
  }) => B;
  /** Runs once per sample frame for each active voice. Read `inputs` and `params`, write every key of `outputs`. */
  sample(io: undefined extends B ? DspIo<S, T, B> : Required<DspIo<S, T, B>>): void;
  /** Runs once after all active voices at each frame. Writes the mono outputs and reads the knobs without input modulation. Changes to shared reach voices on the next frame. */
  body?(
    io: Pick<
      undefined extends B ? DspIo<S, T, B> : Required<DspIo<S, T, B>>,
      "shared" | "outputs" | "params" | "tables" | "connected" | "report" | "sampleRate"
    >,
  ): void;
  /**
   * JavaScript source that runs in the worklet before the kernel: constants, tables and helper functions the kernel calls. The kernel functions are
   * copied into the worklet as text, so they cannot use variables from the code around them; whatever they need besides `Math` and the other
   * worklet globals goes here.
   */
  prelude?: string;
  /** Extra `AudioWorkletNode` options, such as `processorOptions`. The port counts and channel counts come from the jacks. */
  options?: AudioWorkletNodeOptions;
  /** Processing delay in samples that delay compensation adds up. Default 0. */
  latency?: number;
  /** The most posts per second `io.report` makes to the page, 1 to 120. Default 30. */
  reportRate?: number;
}

/**
 * Declares the DSP of a module as a mono kernel: the library generates the `AudioWorklet`, runs `sample` for every voice of every sample frame and
 * keeps one `state` per voice. Pass the result as `defineModule({ dsp })`. The name is neutral on purpose: a module with one voice (a sequencer, a
 * clock) is still written as a kernel. A kernel that reads a block of data declares it in `tables`.
 */
export function dsp<S = undefined, T extends string = string, B = undefined>(kernel: DspKernel<S, T, B>): DspKernel<S, T, B> {
  return kernel;
}

/** One input or output port of a generated worklet, in port order. */
export interface DspPort {
  /** The jack's key. */
  key: string;
  /** The jack carries one channel per voice. */
  voices: boolean;
}

/** One param of a generated worklet. */
export interface DspParam {
  /** The param's key. */
  key: string;
  /** Number params are an AudioParam of their own; a choice or toggle is an AudioParam holding its index. */
  kind: "number" | "choice" | "toggle";
  /** The AudioParam's starting value (a choice's index, a toggle's 0 or 1). */
  default: number;
  /** The AudioParam's lowest value. */
  min: number;
  /** The AudioParam's highest value. */
  max: number;
}

/** A control input that moves a param: input port `port` feeds `param`. */
export interface DspMod {
  /** The worklet input port. */
  port: number;
  /** The param it moves. */
  param: string;
  /** Units added per unit of signal, or octaves per unit of signal. */
  depth:
    | number
    | {
        /** Octaves per unit of the signal. */
        octaves: number;
      };
}

/** What the generator needs to know of a module. */
export interface DspSpec {
  /** The module type, for names and messages. */
  type: string;
  /** The kernel. */
  kernel: DspKernel<unknown, string, unknown>;
  /** Input ports in order, `moves` jacks included. */
  inputs: readonly DspPort[];
  /** Output ports in order. */
  outputs: readonly DspPort[];
  /** Every param of the module. */
  params: readonly DspParam[];
  /** The control inputs that move a param. */
  mods: readonly DspMod[];
}

/** The AudioParam that holds the active voice count of a generated worklet. */
export const ACTIVE_VOICES_PARAM = "__voices";

/** Names the main thread has and an `AudioWorkletGlobalScope` does not: a kernel that touches one fails in the worklet. */
const PAGE_GLOBALS = ["window", "document", "navigator", "localStorage", "sessionStorage", "location", "performance", "requestAnimationFrame"];

/** The text of a function as an expression, whether it was written as an arrow, a function expression or a method. */
function expression(fn: unknown, what: string, type: string): string {
  if (typeof fn !== "function") throw new Error(`defineModule "${type}": dsp ${what} must be a function; got ${typeof fn}`);
  const src = Function.prototype.toString.call(fn).trim();
  if (/\{\s*\[native code\]\s*\}$/.test(src))
    throw new Error(
      `defineModule "${type}": dsp ${what} is a native or bound function and cannot be copied into the worklet; write it as a plain function`,
    );
  if (/^(async\s+)?function\b/.test(src) || src.startsWith("(") || /^(async\s+)?[A-Za-z_$][\w$]*\s*=>/.test(src) || src.startsWith("class"))
    return `(${src})`;
  return `(function ${src})`; // a method written as `sample(io) { ... }`
}

const number = (n: number) => JSON.stringify(n);

/** The longest table a kernel may declare, in samples. */
export const MAX_TABLE_LENGTH = 1048576;
/** The fade of a `set` that gives none, in seconds. */
export const DEFAULT_TABLE_FADE = 0.005;

/** The worklet code that holds the kernel's tables: one record per table, the `read` and `at` the kernel sees, and the stepping that applies a scheduled replace on its frame. */
const TABLES_SOURCE = `let __fi = 0;
function __tableMake(len, init) {
  const a = new Float32Array(len);
  if (init) for (let i = 0; i < len; i++) { const v = init(i, len); a[i] = v - v === 0 ? v : 0; }
  const T = { a: a, b: null, len: len, k: 0, step: 0, fs: 0, end: 0, pend: [] };
  T.api = {
    length: len,
    read: function (ph) {
      const x = (ph - Math.floor(ph)) * len;
      let i0 = x | 0;
      const f = x - i0;
      if (i0 >= len) i0 = 0;
      const i1 = i0 + 1 === len ? 0 : i0 + 1;
      const a = T.a;
      let v = a[i0] + (a[i1] - a[i0]) * f;
      const b = T.b;
      if (b !== null) v += (b[i0] + (b[i1] - b[i0]) * f - v) * (T.k + T.step * __fi);
      return v;
    },
    at: function (n) {
      n = Math.floor(n);
      if (!(n >= 0 && n < len)) return 0;
      let v = T.a[n];
      const b = T.b;
      if (b !== null) v += (b[n] - v) * (T.k + T.step * __fi);
      return v;
    }
  };
  return T;
}
// Applies what is due at \`frame\` and returns where the table next changes (an index in the quantum): the end of a fade or the frame of a queued replace.
function __tableStep(T, frame, frame0, s, n) {
  if (T.b !== null && frame >= T.end) { T.a = T.b; T.b = null; }
  while (T.pend.length > 0 && T.pend[0].at <= frame) {
    const e = T.pend.shift();
    if (e.fade <= 0) { T.a = e.data; T.b = null; continue; }
    if (T.b !== null) { // a replace that lands mid-fade bakes the running mix first, so nothing jumps
      const m = (frame - T.fs) / (T.end - T.fs), a = T.a, b = T.b;
      for (let k = 0; k < T.len; k++) a[k] += (b[k] - a[k]) * m;
    }
    T.b = e.data; T.fs = frame; T.end = frame + e.fade;
  }
  let stop = n;
  if (T.b !== null) {
    T.step = 1 / (T.end - T.fs);
    T.k = (frame - T.fs) * T.step - T.step * s;
    if (T.end - frame0 < stop) stop = T.end - frame0;
  }
  if (T.pend.length > 0 && T.pend[0].at - frame0 < stop) stop = T.pend[0].at - frame0;
  return stop > s ? stop : s + 1;
}`;

/** The JavaScript source of the worklet processor registered as `name`. */
export function dspWorkletSource(name: string, spec: DspSpec): string {
  const { type, kernel } = spec;
  const q = JSON.stringify;
  const descriptors = [
    ...spec.params.map((p) => ({ name: p.key, defaultValue: p.default, minValue: p.min, maxValue: p.max, automationRate: "k-rate" })),
    { name: ACTIVE_VOICES_PARAM, defaultValue: 16, minValue: 1, maxValue: 16, automationRate: "k-rate" },
  ];
  const modsOf = (param: string) => spec.mods.filter((m) => m.param === param);
  const rate = kernel.reportRate ?? 30;
  const L: string[] = [];
  const tables = Object.entries(kernel.tables ?? {});
  const hasTables = tables.length > 0;
  L.push(kernel.prelude ?? "");
  if (hasTables) L.push(TABLES_SOURCE);
  L.push(`const __sample = ${expression(kernel.sample, "sample", type)};`);
  L.push(`const __state = ${kernel.state ? expression(kernel.state, "state", type) : "null"};`);
  const frameFirst = !!(kernel.shared || kernel.body);
  if (kernel.shared) L.push(`const __shared = ${expression(kernel.shared, "shared", type)};`);
  if (kernel.body) L.push(`const __body = ${expression(kernel.body, "body", type)};`);
  const makeShared = "this.io.shared = __shared({ sampleRate });";
  const setup = [];
  if (kernel.shared) setup.push(makeShared);
  if (kernel.body)
    setup.push(
      "this.body = { outputs: {}, params: {}, shared: this.io.shared, tables: this.io.tables, sampleRate, connected: this.conn, report: this.io.report };",
    );
  L.push(`class __Dsp extends AudioWorkletProcessor {
  static get parameterDescriptors() { return ${q(descriptors)}; }
  constructor(options) {
    super(options);
    const po = (options && options.processorOptions) || {};
    this.nv = po.voices > 0 ? po.voices : 1;
    this.states = [];
    this.live = [];
    for (let v = 0; v < this.nv; v++) { this.states.push(__state ? __state() : undefined); this.live.push(true); }
    this.conn = ${q(Object.fromEntries(spec.inputs.map((p) => [p.key, false])))};
    this.rep = {};
    this.repDirty = false;
    this.frame = 0;
    this.repNext = 0;
    this.repEvery = Math.max(1, Math.round(sampleRate / ${number(rate)}));
    const self = this;
    this.io = { inputs: {}, outputs: {}, params: {}, state: undefined, sampleRate: sampleRate, connected: this.conn, voice: 0,
      report: function (o) { const r = self.rep; for (const k in o) if (r[k] !== o[k]) { r[k] = o[k]; self.repDirty = true; } } };
    this.alive = true;
${
  hasTables
    ? `    this.tabs = {};
    this.io.tables = {};
${tables
  .map(
    ([name, t]) =>
      `    { const T = __tableMake(${number(t.length)}, ${t.init ? expression(t.init, `table "${name}" init`, type) : "null"}); this.tabs[${q(name)}] = T; this.io.tables[${q(name)}] = T.api; }`,
  )
  .join("\n")}
`
    : ""
}${setup.map((line) => `    ${line}\n`).join("")}    this.port.postMessage({ ready: true });
    this.port.onmessage = (e) => {
      const m = e.data;
      if (!m) return;
      if (m.dispose) this.alive = false;
      if (m.connected) for (const k in m.connected) this.conn[k] = m.connected[k];
      if (m.linkSeq) this.port.postMessage({ linkAck: m.linkSeq });
${
  hasTables
    ? `      if (m.table !== undefined) {
        const T = this.tabs[m.table];
        const late = m.at !== undefined && m.at < currentFrame;
        const at = m.at === undefined || late ? currentFrame : m.at;
        if (T) {
          let k = T.pend.length;
          while (k > 0 && T.pend[k - 1].at > at) k--;
          T.pend.splice(k, 0, { at: at, fade: m.fade, data: m.data });
        }
        this.port.postMessage({ tableAck: m.seq, frame: at, late: late });
      }
`
    : ""
}
      if (m.reset) {
        for (let v = 0; v < this.nv; v++) this.states[v] = __state ? __state() : undefined;
${kernel.shared ? `        ${makeShared}${kernel.body ? " this.body.shared = this.io.shared;" : ""}\n` : ""}        this.rep = {};
        this.repDirty = true;
      }
    };
  }
  process(inputs, outputs, parameters) {
    const io = this.io, ins = io.inputs, outs = io.outputs, par = io.params;
    let n = 128;
    for (let k = 0; k < outputs.length; k++) if (outputs[k][0]) { n = outputs[k][0].length; break; }
    let act = parameters[${q(ACTIVE_VOICES_PARAM)}][0] | 0;
    act = act < 1 ? 1 : act > this.nv ? this.nv : act;
    // a voice that is no longer computed lets go of its state, so it starts clean when it is switched on again
    for (let v = act; v < this.nv; v++) if (this.live[v]) { this.states[v] = __state ? __state() : undefined; this.live[v] = false; }`);
  // params that no control input moves are constant over the quantum
  for (const p of spec.params) {
    if (kernel.body) L.push(`    this.body.params[${q(p.key)}] = parameters[${q(p.key)}][0];`);
    if (p.kind === "number" && modsOf(p.key).length > 0) L.push(`    const b_${spec.params.indexOf(p)} = parameters[${q(p.key)}][0];`);
    else L.push(`    par[${q(p.key)}] = parameters[${q(p.key)}][0];`);
  }
  if (hasTables)
    L.push(`    let __s = 0;
    while (__s < n) {
    let __e = n;
    for (const k in this.tabs) { const e = __tableStep(this.tabs[k], currentFrame + __s, currentFrame, __s, n); if (e < __e) __e = e; }`);
  // Keep the block-per-voice source unchanged for independent voices.
  const frames = hasTables ? `      for (let i = __s; i < __e; i++) {\n        __fi = i;` : `      for (let i = 0; i < n; i++) {`;
  if (frameFirst) L.push(frames);
  L.push(`    for (let v = 0; v < act; v++) {
      this.live[v] = true;
      io.state = this.states[v];
      io.voice = v;`);
  spec.inputs.forEach((p, k) => L.push(`      const i${k} = inputs[${k}] ? inputs[${k}][${p.voices ? "v" : "0"}] : undefined;`));
  spec.outputs.forEach(
    (p, k) =>
      (p.voices || !kernel.body) &&
      L.push(`      const o${k} = outputs[${k}] ? ${p.voices ? `outputs[${k}][v]` : `(v === 0 ? outputs[${k}][0] : undefined)`} : undefined;`),
  );
  if (!frameFirst) L.push(frames);
  const moved = new Set(spec.mods.map((m) => m.port));
  spec.inputs.forEach((p, k) => {
    if (!moved.has(k)) L.push(`        ins[${q(p.key)}] = i${k} ? i${k}[i] : 0;`);
  });
  for (const p of spec.params) {
    const mods = modsOf(p.key);
    if (p.kind !== "number" || mods.length === 0) continue;
    const add = mods.filter((m) => typeof m.depth === "number");
    const oct = mods.filter((m) => typeof m.depth !== "number");
    const read = (m: DspMod) => `(i${m.port} ? i${m.port}[i] : 0)`;
    let sum = `b_${spec.params.indexOf(p)}`;
    for (const m of add) sum += ` + ${number(m.depth as number)} * ${read(m)}`;
    const expo = oct.map((m) => `${number((m.depth as { octaves: number }).octaves)} * ${read(m)}`).join(" + ");
    L.push(`        par[${q(p.key)}] = ${oct.length ? `(${sum}) * Math.pow(2, ${expo})` : sum};`);
  }
  for (const p of spec.outputs) L.push(`        outs[${q(p.key)}] = 0;`);
  L.push(`        __sample(io);`);
  spec.outputs.forEach((p, k) => (p.voices || !kernel.body) && L.push(`        if (o${k}) o${k}[i] = outs[${q(p.key)}];`));
  L.push(`      }`);
  if (kernel.body) {
    for (const p of spec.outputs) if (!p.voices) L.push(`      this.body.outputs[${q(p.key)}] = 0;`);
    L.push(`      __body(this.body);`);
    spec.outputs.forEach((p, k) => {
      if (!p.voices) L.push(`      if (outputs[${k}] && outputs[${k}][0]) outputs[${k}][0][i] = this.body.outputs[${q(p.key)}];`);
    });
  }
  L.push(`    }${hasTables ? "\n    __s = __e;\n    }" : ""}
    this.frame += n;
    if (this.repDirty && this.frame >= this.repNext) {
      this.repDirty = false;
      this.repNext = this.frame + this.repEvery;
      this.port.postMessage({ state: this.rep });
    }
    return this.alive;
  }
}
registerProcessor(${q(name)}, __Dsp);`);
  return L.join("\n");
}

/**
 * Runs the generated worklet once on the main thread with silent input, so a kernel that uses a variable from outside itself, or the page, fails when the
 * module is defined and says so, instead of killing the audio thread later. Throws `Error` with the explanation; does nothing where `new Function` is blocked.
 */
export function probeDspWorklet(name: string, spec: DspSpec): void {
  const source = dspWorkletSource(name, spec);
  const trap = (id: string) =>
    new Proxy(
      {},
      {
        get() {
          throw new ReferenceError(`${id} is not defined`);
        },
      },
    );
  let make: (...args: unknown[]) => unknown;
  try {
    make = new Function("AudioWorkletProcessor", "registerProcessor", "sampleRate", "currentFrame", ...PAGE_GLOBALS, source) as typeof make;
  } catch (e) {
    if (e instanceof EvalError) return; // a page that forbids eval cannot be probed
    throw new Error(`defineModule "${spec.type}": the dsp kernel does not compile as worklet code: ${e instanceof Error ? e.message : String(e)}`);
  }
  let Cls: (new (o: unknown) => { process(i: unknown, o: unknown, p: unknown): unknown }) | undefined;
  class Base {
    port: { onmessage: unknown; postMessage(m: unknown): void } = { onmessage: null, postMessage() {} };
  }
  const explain = (e: unknown): never => {
    const m = e instanceof Error ? e.message : String(e);
    const name = /^(\w+) is not defined/.exec(m)?.[1];
    if (e instanceof ReferenceError && name)
      throw new Error(
        `defineModule "${spec.type}": the dsp kernel uses "${name}", which does not exist inside the worklet. The kernel functions are serialised into an AudioWorklet, ` +
          `so they cannot use variables from the surrounding code or the page; put constants and helpers in the kernel's prelude string, or inside the function.`,
      );
    throw e;
  };
  try {
    make(
      Base,
      (_: string, c: unknown) => {
        Cls = c as typeof Cls;
      },
      48000,
      0,
      ...PAGE_GLOBALS.map(trap),
    );
    if (!Cls) return;
    const inst = new Cls({ processorOptions: { voices: 1, ...(spec.kernel.options?.processorOptions ?? {}) } });
    const quantum = () => [new Float32Array(128)];
    const params: Record<string, Float32Array> = { [ACTIVE_VOICES_PARAM]: new Float32Array([1]) };
    for (const p of spec.params) params[p.key] = new Float32Array([p.default]);
    inst.process(spec.inputs.map(quantum), spec.outputs.map(quantum), params);
  } catch (e) {
    // anything but a missing name is the kernel's own behaviour on silence, not a mistake in how it was written
    if (e instanceof ReferenceError) explain(e);
  }
}

/** The worklet that turns a control signal into an octave multiplier of a param: out = base * 2^(cv * octaves). Used by `build` modules. */
export const OCTAVES_WORKLET = "ar-octaves";
/** Source of {@link OCTAVES_WORKLET}: input 0 is the param's base signal, input 1 the control signal; `processorOptions.octaves` is the depth. */
export const OCTAVES_SOURCE = `class ArOctaves extends AudioWorkletProcessor {
  constructor(options) {
    super(options);
    this.k = (options && options.processorOptions && options.processorOptions.octaves) || 0;
    this.alive = true;
    this.port.onmessage = (e) => { if (e.data && e.data.dispose) this.alive = false; };
  }
  process(inputs, outputs) {
    const out = outputs[0][0];
    const base = inputs[0] && inputs[0][0];
    const cv = inputs[1] && inputs[1][0];
    const k = this.k;
    for (let i = 0; i < out.length; i++) out[i] = (base ? base[i] : 0) * Math.pow(2, (cv ? cv[i] : 0) * k);
    return this.alive;
  }
}
registerProcessor(${JSON.stringify(OCTAVES_WORKLET)}, ArOctaves);
`;
