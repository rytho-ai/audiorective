/** The live parts of a patch on a track: the rack insert (`RackEffect`), the patch instrument and its MIDI sink, and the catalog both build from.
 * Reads: core modules, rack `createRack`, midi `MidiToCv`, effects `Effect`. Owns the racks it builds.
 */
import {
  AudioProcessor,
  untracked,
  cell,
  createCatalog,
  Param,
  SchedulableParam,
  type Catalog,
  type CatalogEntry,
  type Cell,
  type ModuleType,
} from "@audiorective/core";
import { Effect } from "@audiorective/effects";
import { MidiToCv } from "@audiorective/midi/web";
import { AudioIn, AudioOut, SidechainIn, createRack, splitRef, type Patch, type Rack, type RackEdit } from "@audiorective/rack";
import type { CancellableEvent } from "@audiorective/core";
import type { HitExpression } from "@audiorective/midi";
import type { MidiSink } from "./midi-sink";

/** The module types every Workspace knows for its patches, beside `WorkspaceOptions.modules`: `audio-in` and `audio-out` (a rack insert's way in and out), `sidechain-in` (the key of a rack insert) and `midi-to-cv` (a patch instrument's notes). */
export const patchBaseModules: readonly ModuleType[] = Object.freeze([AudioIn, AudioOut, SidechainIn, MidiToCv] as unknown as ModuleType[]);

/**
 * The catalog a Workspace builds its patches from: the base modules, the modules the Workspace itself makes (its `song-clock`) and `modules` (types, or `catalogEntry(Type, options)` for a type with construction options);
 * a type given twice is kept once, the later one (so an app can restyle a base module or give it options).
 */
export function patchCatalog(modules: readonly (ModuleType | CatalogEntry)[] = [], workspaceModules: readonly ModuleType[] = []): Catalog {
  const byType = new Map<string, ModuleType | CatalogEntry>();
  for (const item of [...patchBaseModules, ...workspaceModules, ...modules])
    byType.set(typeof item === "function" ? item.type : item.type.type, item);
  return createCatalog([...byType.values()]);
}

/** What the rack of a track hands its Workspace: the catalog it builds from and where an edit of the patch goes (an Undo step of the Project); a string refuses the edit. */
export type PatchHost = Readonly<{
  /** The module types a patch of the track can name. */
  catalog: Catalog;
  /** Applies an edit of a rack insert's patch (`slotId`) or of the track's patch instrument (`undefined`) to the Project; returns a string to refuse it. */
  edit(slotId: string | undefined, edit: RackEdit, next: Patch): string | void;
}>;

/** What a rack edit is called in the Undo list. */
export function describeRackEdit(edit: RackEdit): string {
  switch (edit.op) {
    case "add":
      return `Add module ${edit.type}`;
    case "remove":
      return `Remove module ${edit.id}`;
    case "connect":
      return `Connect ${edit.cable.from} to ${edit.cable.to}`;
    case "disconnect":
      return `Disconnect ${edit.cable.from} from ${edit.cable.to}`;
    case "setParam":
      return `Set ${edit.module}.${edit.param}`;
    case "move":
      return `Move ${edit.id}`;
    case "setApp":
      return "Edit patch data";
  }
}

/** What an edit of a track's modulators is called in the Undo list. */
export function describeModulationEdit(edit: RackEdit): string {
  switch (edit.op) {
    case "add":
      return `Add modulator ${edit.type}`;
    case "remove":
      return `Remove modulator ${edit.id}`;
    case "connect":
      return `Connect modulators ${edit.cable.from} to ${edit.cable.to}`;
    case "disconnect":
      return `Disconnect modulators ${edit.cable.from} from ${edit.cable.to}`;
    case "setParam":
      return `Set modulator ${edit.module}.${edit.param}`;
    case "move":
      return `Move modulator ${edit.id}`;
    case "setApp":
      return "Edit modulator data";
  }
}

const sameJson = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);

/**
 * `next` with every param `skip` names left at the value `previous` has: the rack follows the patch cell, so a param that a lane or a macro drives keeps what they give it
 * while the song's value for it moves on.
 */
function keepDriven(previous: Patch, next: Patch, skip: (ref: string) => boolean): Patch {
  let changed = false;
  const modules = next.modules.map((module) => {
    if (!module.params) return module;
    const before = previous.modules.find((item) => item.id === module.id && item.type === module.type)?.params;
    const entries = Object.entries(module.params).map(([name, value]) => {
      if (before && Object.hasOwn(before, name) && skip(`${module.id}.${name}`) && before[name] !== value) {
        changed = true;
        return [name, before[name]] as const;
      }
      return [name, value] as const;
    });
    return changed ? { ...module, params: Object.fromEntries(entries) } : module;
  });
  return changed ? { ...next, modules } : next;
}

/** The `SchedulableParam` of `"moduleId.paramName"` on a rack, or `undefined` when the module or the param is not there or is not a number. */
export function rackParam(rack: Rack, ref: string): SchedulableParam | undefined {
  const at = splitRef(ref);
  const param = at && (rack.module(at.module)?.params as unknown as Record<string, unknown> | undefined)?.[at.name];
  return param instanceof SchedulableParam ? param : undefined;
}

/**
 * The longest delay, in samples, a signal meets between an `audio-in` and an `audio-out` module of the patch: the sum of the `latency` of the modules on the path. A cable adds none (the rack's own
 * graph does not delay one cable against another), so this is the number a track needs to line the insert up with its neighbours. A loop is walked once.
 */
export function patchLatency(rack: Rack, patch: Patch): number {
  const modules = rack.modules.value;
  const next = new Map<string, string[]>();
  for (const cable of patch.cables) {
    const from = splitRef(cable.from)?.module;
    const to = splitRef(cable.to)?.module;
    if (from && to) next.set(from, [...(next.get(from) ?? []), to]);
  }
  const inputs = new Set(rack.input);
  const outputs = new Set(rack.output);
  const typeOf = new Map(patch.modules.map((module) => [module.id, module.type]));
  const longest = (id: string, trail: Set<string>): number | undefined => {
    if (trail.has(id)) return undefined;
    const own = modules.get(id)?.latency.value ?? 0;
    let best = outputs.has(typeOf.get(id) ?? "") ? own : undefined;
    trail.add(id);
    for (const to of next.get(id) ?? []) {
      const rest = longest(to, trail);
      if (rest !== undefined) best = Math.max(best ?? 0, own + rest);
    }
    trail.delete(id);
    return best;
  };
  let delay = 0;
  for (const module of patch.modules) if (inputs.has(module.type)) delay = Math.max(delay, longest(module.id, new Set()) ?? 0);
  return delay;
}

/** The node pair a rack insert's patch runs between: what the track sends in and what the patch's `audio-out` modules send on. Its latency is the patch's own, derived from the rack's graph. */
class RackArm extends AudioProcessor<Record<never, never>, Record<never, never>> {
  readonly entry: GainNode;
  readonly exit: GainNode;
  /** Where a host feeds the insert's key: the rack sends it to every Sidechain In module. */
  readonly keyEntry: GainNode;

  constructor(context: BaseAudioContext) {
    // The latency is declared (`RackEffect` writes it from `patchLatency`), so the rack's own graph does not derive another.
    super(context, () => ({ params: {}, latency: new Param({ default: 0 }) }));
    this.entry = new GainNode(context);
    this.exit = new GainNode(context);
    this.keyEntry = new GainNode(context);
  }

  override get input(): GainNode {
    return this.entry;
  }

  get output(): GainNode {
    return this.exit;
  }

  override dispose(): void {
    this.entry.disconnect();
    this.exit.disconnect();
    this.keyEntry.disconnect();
    super.dispose();
    this.latency.dispose();
  }
}

/**
 * A rack patch as an effect of an `EffectChain`: the audio that comes in reaches the patch's `audio-in` modules, the patch's `audio-out` modules send on, and `wet`, `params.bypass` and the latency work as on any
 * `Effect` (the dry signal is delayed by the patch's latency). The patch is read from `patch`; an edit made on `rack` goes to `apply`, which decides. Stereo in, stereo out.
 */
export class RackEffect extends Effect {
  static override readonly type = "rack";
  /** The patch the rack follows; the owner writes it (`drive`). */
  readonly patch: Cell<Patch>;
  /** The live rack. */
  readonly rack: Rack;
  private readonly arm: RackArm;

  constructor(
    context: BaseAudioContext,
    options: Readonly<{
      catalog: Catalog;
      patch: Patch;
      wet?: number;
      apply: (edit: RackEdit, next: Patch) => string | void;
    }>,
  ) {
    const arm = new RackArm(context);
    const patch = cell<Patch>(options.patch);
    let rack: Rack;
    try {
      rack = createRack({
        host: { context, destination: arm.output, input: arm.input, sidechain: arm.keyEntry },
        catalog: options.catalog,
        patch,
        apply: options.apply,
        input: AudioIn.type,
        sidechain: SidechainIn.type,
        output: AudioOut.type,
        owner: arm,
        ...(context instanceof OfflineAudioContext ? { fade: 0 } : {}),
      });
    } catch (error) {
      arm.dispose();
      throw error;
    }
    super(context, { input: arm.input, output: arm }, () => ({ params: {}, cells: {} }), { wet: options.wet });
    this.arm = arm;
    this.patch = patch;
    this.rack = rack;
    // The patch's own delay is the insert's latency: the chain lines it up with the other inserts and tracks, and the dry arm of `wet` is delayed to match.
    this.effect(() => {
      const delay = patchLatency(rack, patch.value);
      untracked(() => {
        if (arm.latency.value !== delay) arm.latency.value = delay;
      });
    });
  }

  /** Makes the rack follow `patch`, except the params `skip` names (`"moduleId.paramName"`), which keep what the rack has now. */
  drive(patch: Patch, skip: (ref: string) => boolean = () => false): void {
    const next = keepDriven(this.patch.value, patch, skip);
    if (!sameJson(this.patch.value, next)) this.patch.value = next;
  }

  /** The node a host feeds the insert's key into, stable for the insert's life; the rack sends it to the patch's Sidechain In modules. */
  get keyEntry(): GainNode {
    return this.arm.keyEntry;
  }

  /** `{ sidechain }` while the patch has a Sidechain In module, else none. Tracked: it follows the patch's modules. */
  override get keyInputs(): Readonly<Record<string, AudioNode>> {
    for (const module of this.rack.modules.value.values()) if (module.type === SidechainIn.type) return { sidechain: this.arm.keyEntry };
    return {};
  }

  /** The param `"moduleId.paramName"` of the patch, when it is a number a lane or a macro can drive. */
  paramOf(ref: string): SchedulableParam | undefined {
    return rackParam(this.rack, ref);
  }

  override dispose(): void {
    this.rack.dispose();
    this.arm.dispose();
    super.dispose();
  }
}

const done: CancellableEvent = { cancel() {}, onEnded: (listener) => listener() };

/**
 * Plays MIDI into the `midi-to-cv` modules of a rack, as a `MidiSink` a track plays into. Every `midi-to-cv` module of the patch hears the notes. A note withdrawn before it starts is retracted from the voices (see `MidiToCvNote`), so it makes no
 * sound and its voice is free for the notes around it; one that is sounding is released at the time given. A note's `detune` and `expression` move only the voice that plays it (see `MidiToCv`); the shared bend and controllers come through `scheduleMidi` and are sent as they come.
 */
export class PatchSink implements MidiSink {
  /** The keys modules apply a note's detune and curves themselves, so a clip hands them over instead of sending MPE messages. */
  readonly appliesExpression = true;

  constructor(
    private readonly rack: () => Rack,
    private readonly context: BaseAudioContext,
  ) {}

  private keys(): readonly MidiToCv[] {
    return [...this.rack().modules.value.values()].filter((module): module is MidiToCv => module instanceof MidiToCv);
  }

  noteOn(
    note: number,
    options: Readonly<{ velocity?: number; when?: number; channel?: number; detune?: number; expression?: HitExpression }> = {},
  ): CancellableEvent {
    const when = options.when ?? this.context.currentTime;
    const started = this.keys();
    const events = started.map((keys) =>
      keys.noteOn(note, {
        velocity: options.velocity,
        when,
        channel: options.channel,
        detune: options.detune,
        expression: options.expression,
      }),
    );
    if (!started.length) return done;
    return {
      cancel: (time) => {
        const at = time ?? this.context.currentTime;
        if (when > this.context.currentTime && at <= when) for (const event of events) event.cancel(time);
        else for (const keys of started) keys.noteOff(note, Math.max(at, when), when);
      },
      onEnded: (listener) => listener(),
    };
  }

  noteOff(note: number, when: number = this.context.currentTime, since?: number): CancellableEvent {
    for (const keys of this.keys()) keys.noteOff(note, when, since);
    return done;
  }

  scheduleMidi(
    data: Uint8Array | readonly number[],
    when: number,
    note?: Readonly<{ detune: number; expression?: HitExpression }>,
  ): CancellableEvent {
    const bytes = data instanceof Uint8Array ? data : Uint8Array.from(data);
    const [status = 0, pitch = 0, velocity = 0] = bytes;
    const on = note && (status & 0xf0) === 0x90 && velocity > 0;
    for (const keys of this.keys())
      if (on) keys.noteOn(pitch, { velocity: velocity / 127, when, channel: status & 0x0f, detune: note.detune, expression: note.expression });
      else keys.scheduleMidi(bytes, when);
    return done;
  }

  allNotesOff(): void {
    for (const keys of this.keys()) keys.allNotesOff();
  }

  messagesHandled(): Promise<void> {
    return Promise.resolve();
  }
}

/**
 * The live patch instrument of a track: a rack on the track's input that sends its `audio-out` modules to `destination`, and the sink the track's notes play into. The patch cell follows the Project's (`drive`).
 * `voices` is how many voices the modules carry.
 */
export class PatchInstrument {
  readonly patch: Cell<Patch>;
  readonly rack: Rack;
  readonly sink: PatchSink;

  constructor(
    context: BaseAudioContext,
    destination: AudioNode,
    options: Readonly<{ catalog: Catalog; patch: Patch; voices: number; apply: (edit: RackEdit, next: Patch) => string | void }>,
  ) {
    this.patch = cell<Patch>(options.patch);
    this.rack = createRack({
      host: { context, destination },
      catalog: options.catalog,
      patch: this.patch,
      voices: options.voices,
      apply: options.apply,
      output: AudioOut.type,
      ...(context instanceof OfflineAudioContext ? { fade: 0 } : {}),
    });
    this.sink = new PatchSink(() => this.rack, context);
  }

  /** Makes the rack follow `patch`, except the params `skip` names (`"moduleId.paramName"`), which keep what the rack has now. */
  drive(patch: Patch, skip: (ref: string) => boolean = () => false): void {
    const next = keepDriven(this.patch.value, patch, skip);
    if (!sameJson(this.patch.value, next)) this.patch.value = next;
  }

  /** The param `"moduleId.paramName"` of the patch, when it is a number a lane can drive. */
  paramOf(ref: string): SchedulableParam | undefined {
    return rackParam(this.rack, ref);
  }

  dispose(): void {
    this.sink.allNotesOff();
    this.rack.dispose();
  }
}
