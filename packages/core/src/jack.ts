import { cell, readonlyCell, untracked, type Cell, type ReadonlyCell } from "./Cell";
import type { Module } from "./module";

/** Which way a jack faces: `"in"` takes a signal into the module, `"out"` sends one out of it. */
export type JackDirection = "in" | "out";

/** What a jack carries: `"audio"` or `"control"` (a signal that moves a knob). The graph treats both as plain signal; the label tells UIs and agents how to draw and offer the jack. */
export type JackSignal = "audio" | "control";

/** Options every jack factory takes. */
export interface JackOptions {
  /** Display name; defaults to the jack's key. */
  label?: string;
  /** One sentence for a UI tooltip or an agent: what the jack does. */
  description?: string;
  /**
   * For a `worklet` module: the worklet's input or output index this jack is wired to. Default: the order of declaration among the module's
   * inputs (or outputs), not counting `moves` jacks. Not allowed together with `moves`.
   */
  port?: number;
  /**
   * The jack carries one channel per voice: as many channels as the module instance's `voices`. A mono output into a `voices` input is copied to every voice; a `voices`
   * output into a mono input is refused (fold the voices down first, for example with `VoiceMix`). Default false: one channel.
   */
  voices?: boolean;
  /**
   * For a `voices` input: whether a mono cable is copied to every voice (default true). `false` ends a mono cable on voice 1 only, for a module that folds its
   * voices into one signal (`sum`) and must not count the copies: a mono cable is then summed once and a `voices` cable once per voice.
   */
  copy?: boolean;
  /**
   * What a control jack carries, for a UI or an agent that colours cables: `"pitch"` (1 per octave) or `"gate"` (0 or 1, a rising edge starts something). A control jack without it carries a modulation
   * signal (an envelope, an LFO, a level). Only a control jack may have one; it changes no sound.
   */
  kind?: "pitch" | "gate";
}

/** How far a control signal of +1 moves the param it feeds: a number in the param's own unit, or `{ octaves }` for an exact exponential law around the knob value. */
export type ModDepth = number | OctaveDepth;

/** An exponential control depth: a signal of +1 multiplies the param by `2 ** octaves`. */
export interface OctaveDepth {
  /** Octaves a signal of +1 moves the param; negative values move it down. */
  octaves: number;
}

/** Options of `jack.controlIn`. */
export interface ControlInOptions extends JackOptions {
  /**
   * The key of a number param this jack moves: the library feeds the jack's signal, multiplied by `depth`, into the param, where it adds to the knob value. In a `worklet` module that is the worklet's
   * `AudioParam` of the same name; in a `build` module it is the param's own signal (`signals.<name>`). The module's DSP reads the param, not a separate input. Not allowed together with `port`.
   * A control input without `moves` is a plain input the DSP reads itself.
   */
  moves?: string;
  /**
   * How far a signal of +1 moves the `moves` param: a number adds that much in the param's own unit (default: half the param's range, `(max - min) / 2`);
   * `{ octaves }` multiplies the param by `2 ** (signal * octaves)`, exactly; use it for pitch and filter cutoff, because a number is linear in the param's unit also for a `scale: "log"` param.
   * An octave depth needs a `dsp` or `build` module. With both kinds on one param the
   * value is `(knob + added) * 2 ** octaves`.
   */
  depth?: ModDepth;
}

/** A jack as declared by `jack.audioIn`, `jack.audioOut`, `jack.controlIn` or `jack.controlOut`. */
export interface JackSpec<D extends JackDirection = JackDirection> extends ControlInOptions {
  /** Which way the jack faces. */
  readonly direction: D;
  /** What the jack carries. */
  readonly signal: JackSignal;
}

/** Factories for the jacks of a module definition. */
export const jack = {
  /** An audio input. */
  audioIn: (options: JackOptions = {}): JackSpec<"in"> => ({ ...options, direction: "in", signal: "audio" }),
  /** An audio output. */
  audioOut: (options: JackOptions = {}): JackSpec<"out"> => ({ ...options, direction: "out", signal: "audio" }),
  /** A control input; with `moves` the library feeds the scaled signal into that param, without it the jack is a plain input the DSP reads. */
  controlIn: (options: ControlInOptions = {}): JackSpec<"in"> => ({ ...options, direction: "in", signal: "control" }),
  /** A control output. */
  controlOut: (options: JackOptions = {}): JackSpec<"out"> => ({ ...options, direction: "out", signal: "control" }),
};

/** One declared route through a module: `from` (an input jack) reaches `to` (an output jack), and `delays` says whether the route holds the signal for at least one render quantum. */
export interface ModulePath {
  /** The input jack's key. */
  from: string;
  /** The output jack's key. */
  to: string;
  /** True when the route delays by at least one render quantum, which makes a feedback loop through it legal. Default false. */
  delays: boolean;
}

/**
 * A named input or output of a module instance: the `GainNode` behind it and what the module says about it. Use a jack as an endpoint in `defineGraph` edges. Every jack is a unity `GainNode`
 * the module owns (`jack.node`), so a cable is always a wire between two nodes that the graph can solve, diff, fade and check. A control input is a gain, not an `AudioParam`, for the same reason.
 */
export class Jack {
  /** The jack's key in the module definition. */
  readonly name: string;
  /** Display name. */
  readonly label: string;
  /** One sentence on what the jack does, when the definition gave one. */
  readonly description?: string;
  /** Which way the jack faces. */
  readonly direction: JackDirection;
  /** What the jack carries. */
  readonly signal: JackSignal;
  /** The param this control input moves, when it has one. */
  readonly moves?: string;
  /** How far a signal of +1 moves the `moves` param (see `ModDepth`); undefined without `moves`. */
  readonly depth?: ModDepth;
  /** The worklet port the jack is wired to, for a worklet module; undefined for a `moves` jack and for a build module. */
  readonly port?: number;
  /** True when the jack carries one channel per voice of its module (`module.voices`). */
  readonly voices: boolean;
  /** False for a `voices` input declared with `copy: false`: a mono cable ends on voice 1 only. */
  readonly copy: boolean;
  /** `"pitch"` or `"gate"` for a control jack declared with that `kind`; undefined for audio and for a plain modulation signal. */
  readonly kind?: "pitch" | "gate";
  /**
   * For a `voices` input of a module with more than one voice: the mono entry that copies a mono cable to every voice. The graph ends a cable that is not a
   * `voices` output here. Undefined otherwise.
   */
  readonly spread?: GainNode;
  /** The unity `GainNode` that is this jack: cables connect to it, the module's DSP reads from or writes to it. */
  readonly node: GainNode;
  /** The module this jack belongs to. */
  readonly owner: Module;
  /**
   * True while a cable of a graph (`defineGraph`, `AudioProcessor.connect`, a rack) touches this jack: an input has a cable going in, an output one going out. A removed cable
   * counts as gone at once, before its fade has finished. A raw `node.connect` the graph does not know of is not counted. A `dsp` kernel reads it for its input jacks as
   * `io.connected`. Tracked.
   */
  readonly connected: ReadonlyCell<boolean>;

  /** Built by a module; not for application code. */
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
  }) {
    this.name = init.name;
    this.label = init.label;
    this.description = init.description;
    this.direction = init.direction;
    this.signal = init.signal;
    this.moves = init.moves;
    this.depth = init.depth;
    this.port = init.port;
    this.voices = init.voices === true;
    this.copy = init.copy !== false;
    this.kind = init.kind;
    this.spread = init.spread;
    this.node = init.node;
    this.owner = init.owner;
    const state = { links: 0, cell: cell(false), onLink: init.onLink };
    this.connected = readonlyCell(state.cell);
    linkState.set(this, state);
    jackOfNode.set(this.node, this);
  }
}

const linkState = new WeakMap<Jack, { links: number; cell: Cell<boolean>; onLink: ((connected: boolean) => void) | undefined }>();

/** The graph calls this when a cable starts (`+1`) or stops (`-1`) touching `jack`; it updates `Jack.connected`. Internal: not exported from the package entry. */
export function linkJack(jack: Jack, delta: 1 | -1): void {
  const state = linkState.get(jack)!;
  state.links = Math.max(0, state.links + delta);
  const now = state.links > 0;
  if (now === untracked(() => state.cell.value)) return;
  state.cell.value = now;
  state.onLink?.(now);
}

const jackOfNode = new WeakMap<AudioNode, Jack>();

/** The jack whose `node` is `node`, or undefined. */
export function jackForNode(node: AudioNode | AudioParam): Jack | undefined {
  return node instanceof AudioParam ? undefined : jackOfNode.get(node);
}

/** What the graph needs to know of a module: its jacks and declared paths. Modules carry this brand so `graph.ts` need not import them. */
export const MODULE_BRAND = Symbol.for("audiorective.module");
