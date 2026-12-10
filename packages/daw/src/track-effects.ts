import { batch, cell, readonlyCell, SchedulableParam, untracked, type Cell, type ReadonlyCell } from "@audiorective/core";
import { Compressor, Effect, EffectChain, Equalizer, Filter, Limiter, PingPongDelay, Reverb, type AnyEffect } from "@audiorective/effects";
import {
  noMacros,
  normalizeEffectPreset,
  normalizeEffects,
  retainEffectMacroTargets,
  type CompressorSlot,
  type DelaySlot,
  type CustomSlot,
  type EffectSlot,
  type EffectDefinition,
  type LimiterSlot,
  type EffectMacroParameter,
  type EffectMacroSettings,
  type EffectPreset,
} from "./effect-preset";
import { effectSlotParameters, isEffectLaneParameter } from "./device-parameters";
import { RackEffect, type PatchHost } from "./rack-runtime";
import type { Patch, Rack, RackEdit } from "@audiorective/rack";
import { noModulation, splitRouteTarget, type TrackModulation } from "./modulation";
import { ModulationBank, type EffectModulationReading, type ModulationTarget } from "./modulation-runtime";
import { LiveEffectMacro, type MacroTarget, type EffectMacro } from "./effect-macro";
export type { EffectMacro };

/** A custom slot's live part: `processor` is absent when the slot passes dry (no definition, or `create` or loading failed); `applied` holds the table values already written to the effect. */
type CustomNode = {
  type: "custom";
  effectId: string;
  processor?: AnyEffect;
  applied: Map<string, number>;
  missing: Set<string>;
  /** Parameters whose automation lane was already reported as not playable, so the warning comes once. */
  laneWarned: Set<string>;
};
/** The key of one custom slot parameter in `setAutomated`: slot ID and parameter ID (neither holds a NUL). */
export const automatedKey = (slotId: string, parameterId: string) => `${slotId}\u0000${parameterId}`;
type EffectNode =
  | { type: "filter"; processor: Filter }
  | { type: "delay"; processor: PingPongDelay }
  | { type: "eq"; processor: Equalizer }
  | { type: "compressor"; processor: Compressor }
  | { type: "limiter"; processor: Limiter }
  | { type: "reverb"; processor: Reverb }
  | { type: "rack"; processor: RackEffect }
  | CustomNode;
type CustomOutcome = { effect: AnyEffect } | { problem: string };

/** What a TrackEffects needs from its Workspace to build custom slots. */
export type CustomSlotHost = Readonly<{
  /** The app's definition for an effect ID, or `undefined` when it has none. */
  definition(effectId: string): EffectDefinition | undefined;
  /** Reports a custom slot that passes dry or ignores a parameter; `problem` completes the sentence "effect X ...". */
  warn(slotId: string, effectId: string, problem: string): void;
  /** What a rack insert builds from and where its edits go; absent, a rack slot passes dry with a warning. */
  rack?: PatchHost;
  /** What the track's modulators build from and where their edits go; absent, the track's modulation is not played. */
  modulation?: ModulationHost;
}>;

/** What a track's modulators need from the Workspace: the module types they can be, and where an edit of their patch goes (an Undo step of the Project); a string refuses the edit. */
export type ModulationHost = Readonly<{
  /** The module types a modulator can be. */
  catalog: PatchHost["catalog"];
  /** Applies an edit of the modulators' patch to the Project; returns a string to refuse it. */
  edit(edit: RackEdit, next: Patch): string | void;
}>;

const describe = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** The macro target of `mapping` on `node`, or `undefined` for a custom insert that passes dry or has no schedulable parameter of that ID (the macro then drives nothing there). */
function bindMacroTarget(mapping: EffectMacroSettings["targets"][number], node: EffectNode, slot: EffectSlot): MacroTarget | undefined {
  const { parameter } = mapping;
  const param = node.type === "custom" ? customParam(node, parameter) : builtinParam(node, parameter);
  if (!param) {
    if (node.type === "custom" || node.type === "rack") return undefined;
    throw new Error("TrackEffects macro target is unavailable.");
  }
  return { mapping, param, muted: parameter === "wet" && !slot.enabled };
}

/** The schedulable parameter `parameterId` of a custom insert's effect (`wet` included), or `undefined`. */
function customParam(node: CustomNode, parameterId: string): SchedulableParam | undefined {
  const params = node.processor?.params as Readonly<Record<string, unknown>> | undefined;
  const param = params && Object.hasOwn(params, parameterId) ? params[parameterId] : undefined;
  return param instanceof SchedulableParam ? param : undefined;
}

const compressorParameters = ["threshold", "ratio", "knee", "attack", "release"] as const;
const limiterParameters = ["threshold", "release"] as const;
const isOneOf = <T extends string>(list: readonly T[], value: string): value is T => (list as readonly string[]).includes(value);

/** The slots `prepare` builds ahead: a custom effect, or a built-in whose worklet loads asynchronously (compressor, limiter and the delay's line). */
type AheadSlot = CustomSlot | CompressorSlot | LimiterSlot | DelaySlot;
/** Whether `prepare` builds this kind ahead: a custom effect, or a built-in effect whose worklet loads asynchronously. */
const buildsAhead = (slot: EffectSlot): slot is AheadSlot =>
  slot.type === "custom" || slot.type === "compressor" || slot.type === "limiter" || slot.type === "delay";
/** What a prepared effect was built for: a custom slot's effect ID, or a built-in kind; the prefix keeps an effect ID from standing for a kind. */
const preparedKind = (slot: AheadSlot) => (slot.type === "custom" ? `custom:${slot.effect}` : `builtin:${slot.type}`);
/** Whether any slot of `effects` is one `prepare` builds ahead, so a caller knows to await it before applying the settings. */
export const effectsNeedPrepare = (effects: readonly EffectSlot[]): boolean => effects.some(buildsAhead);

/**
 * The schedulable parameter of a built-in slot's processor that the effect parameter `parameterId` (as `effectSlotParameters` names it) drives, or `undefined` when the slot has no such automatable parameter:
 * `wet` on every effect, `frequency` and `q` on a filter, `delayTime` and `feedback` on a delay, `band<i>.frequency`, `band<i>.gain` and `band<i>.q` on an equalizer,
 * `threshold`, `ratio`, `knee`, `attack` and `release` on a compressor, `threshold` and `release` on a limiter, `preDelay` on a reverb (its `decay` is a plain parameter, not audio-rate).
 */
function builtinParam(node: Exclude<EffectNode, CustomNode>, parameterId: string): SchedulableParam | undefined {
  if (parameterId === "wet") return node.processor.params.wet;
  if (node.type === "rack") return node.processor.paramOf(parameterId);
  if (node.type === "filter")
    return parameterId === "frequency" ? node.processor.params.frequency : parameterId === "q" ? node.processor.params.Q : undefined;
  if (node.type === "delay") return parameterId === "delayTime" || parameterId === "feedback" ? node.processor.params[parameterId] : undefined;
  if (node.type === "compressor") return isOneOf(compressorParameters, parameterId) ? node.processor.params[parameterId] : undefined;
  if (node.type === "limiter") return isOneOf(limiterParameters, parameterId) ? node.processor.params[parameterId] : undefined;
  if (node.type === "reverb") return parameterId === "preDelay" ? node.processor.params.preDelay : undefined;
  const band = /^band(\d+)\.(frequency|gain|q)$/.exec(parameterId);
  return band ? node.processor.bands[Number(band[1])]?.[band[2] as "frequency" | "gain" | "q"] : undefined;
}

/** A track's ordered built-in inserts and macros, kept in line with Project data. The chain owns its effects and borrows its context. */
export class TrackEffects {
  private readonly settings: Cell<readonly EffectSlot[]>;
  private readonly macroCells: Cell<readonly EffectMacro[]>;
  readonly cells: { effects: ReadonlyCell<readonly EffectSlot[]>; macros: ReadonlyCell<readonly EffectMacro[]> };
  private chain!: EffectChain;
  private macroDefinitions: readonly EffectMacroSettings[] = noMacros;
  private macros = new Map<string, LiveEffectMacro>();
  private macroSink?: GainNode;
  /** Where the track's signal enters the chain, stable for the track's life: an optional lead delay sits between it and the chain. */
  private readonly entry: GainNode;
  private lead?: DelayNode;
  private nodes = new Map<string, EffectNode>();
  /** Slot parameters an automation lane drives (`automatedKey`): the table value is not written to them while the lane exists. */
  private automated: ReadonlySet<string> = new Set();
  /** Custom effects built by `prepare` and not yet placed in the effects, by slot ID. */
  private prepared = new Map<string, { effectId: string; outcome: CustomOutcome }>();
  private disposed = false;
  private modulation: TrackModulation = noModulation;
  private bank?: ModulationBank;

  constructor(
    private readonly context: BaseAudioContext,
    effects: readonly EffectSlot[] = [],
    macros: readonly EffectMacroSettings[] = noMacros,
    private readonly host?: CustomSlotHost,
    modulation: TrackModulation = noModulation,
  ) {
    const settings = cell<readonly EffectSlot[]>(Object.freeze([]));
    const macroCells = cell<readonly EffectMacro[]>(Object.freeze([]));
    this.settings = settings;
    this.macroCells = macroCells;
    this.cells = { effects: readonlyCell(settings), macros: readonlyCell(macroCells) };
    this.entry = new GainNode(context);
    try {
      this.setPreset({ effects, macros });
      this.setModulation(modulation);
    } catch (error) {
      this.dispose();
      throw error;
    }
  }

  get input(): GainNode {
    return this.entry;
  }

  /**
   * Delays the signal entering the chain by `samples` (0 to one second, clamped), so the audio reaches the inserts as late as a sidechain key keyed from a later track does. The delay node is made the first time a
   * positive amount is asked for; takes effect at once, without a ramp. Default 0.
   */
  setLead(samples: number): void {
    this.assertAlive();
    const seconds = Math.min(1, Math.max(0, samples) / this.context.sampleRate);
    if (!this.lead) {
      if (seconds === 0) return;
      this.lead = new DelayNode(this.context, { maxDelayTime: 1 });
      this.entry.disconnect(this.chain.input);
      this.entry.connect(this.lead);
      this.lead.connect(this.chain.input);
    }
    this.lead.delayTime.value = seconds;
  }

  /** Whether insert `slotId` is a live effect (not a slot that passes dry for want of a definition). */
  hasEffect(slotId: string): boolean {
    void this.cells.effects.value;
    return !!this.nodes.get(slotId)?.processor;
  }

  /** The names of the extra audio inputs insert `slotId` has now (`"sidechain"` on a Ducker, a Compressor and a rack insert with a Sidechain In module; a module effect's other audio input jacks). Empty for an unknown slot or one that passes dry. Tracked. */
  keyJacks(slotId: string): readonly string[] {
    void this.cells.effects.value;
    const processor = this.nodes.get(slotId)?.processor as AnyEffect | undefined;
    return processor ? Object.keys(processor.keyInputs) : [];
  }

  /** The node that feeds extra input `jack` of insert `slotId`, or `undefined` when the slot or the input does not exist. */
  keyInput(slotId: string, jack: string): AudioNode | undefined {
    void this.cells.effects.value;
    const node = this.nodes.get(slotId);
    if (node?.type === "rack") return jack === "sidechain" ? node.processor.keyEntry : undefined;
    const keys = (node?.processor as AnyEffect | undefined)?.keyInputs;
    return keys && Object.hasOwn(keys, jack) ? keys[jack] : undefined;
  }

  /** The gain reduction in dB (0 or less) a dynamics insert (`Compressor`, `Limiter`, `Ducker`, any effect with a `reduction` cell) reports now, or `undefined` when the slot has none. Not tracked: read it once per frame, as a meter does. */
  reduction(slotId: string): number | undefined {
    const cells = (this.nodes.get(slotId)?.processor as { cells?: Record<string, { value?: unknown } | undefined> } | undefined)?.cells;
    const value = cells && Object.hasOwn(cells, "reduction") ? untracked(() => cells.reduction?.value) : undefined;
    return typeof value === "number" ? value : undefined;
  }

  /** The processing latency, in samples, of the inserts before `slotId` in the chain (bypassed or not), or 0 for an unknown slot. Tracked. */
  latencyBefore(slotId: string): number {
    const processor = this.nodes.get(slotId)?.processor as AnyEffect | undefined;
    if (!processor) return 0;
    let total = 0;
    for (const effect of this.chain.cells.effects.value) {
      if (effect === processor) return total;
      total += effect.latency.value;
    }
    return 0;
  }

  get output(): GainNode {
    return this.chain.output;
  }

  get effects(): readonly EffectSlot[] {
    return this.cells.effects.value;
  }

  /** Processing latency of the effects in samples: the sum of its effects' declared latencies, bypassed or not. Tracked: an effect that reads it re-runs when a slot is added, removed or changes its latency. */
  get latency(): number {
    return this.chain.latency.value;
  }

  /** The live rack of a rack insert by slot ID, or `undefined` for another kind of slot or a slot that passes dry. */
  rackOf(slotId: string): Rack | undefined {
    void this.cells.effects.value;
    const node = this.nodes.get(slotId);
    return node?.type === "rack" ? node.processor.rack : undefined;
  }

  /**
   * The live bank of this track's modulators: the rack they run in (`bank.rack`; its verbs check an edit against the catalog and hand it to the Project) and the routes to the inserts' parameters. It exists once the
   * track has a modulator or a route, or when `create` asks for it; `undefined` before, and for a Workspace with no module catalog for it.
   */
  modulationBank(create = false): ModulationBank | undefined {
    if (this.bank || !create || this.disposed) return this.bank;
    const host = this.host?.modulation;
    if (!host) return undefined;
    this.bank = new ModulationBank(
      this.context,
      { catalog: host.catalog, apply: (edit, next) => host.edit(edit, next), target: (to) => this.modulationTarget(to) },
      this.modulation,
    );
    return this.bank;
  }

  /** Makes the modulators and routes follow `modulation`. A track with none keeps no bank. */
  setModulation(modulation: TrackModulation): void {
    this.assertAlive();
    this.modulation = modulation;
    const wanted = modulation.patch.modules.length > 0 || modulation.routes.length > 0;
    const bank = this.modulationBank(wanted);
    bank?.drive(modulation);
  }

  /** The base, heard value and reachable range of the insert parameter `"effectId.parameterId"`, or `undefined` for a parameter a route cannot move. A parameter with no route reports `heard` equal to `base`. Read it once per frame. */
  effectModulation(slotId: string, parameterId: string): EffectModulationReading | undefined {
    const to = `${slotId}.${parameterId}`;
    const target = untracked(() => this.modulationTarget(to));
    if (!target) return undefined;
    const reading = this.bank?.heard(to);
    if (reading) return reading;
    const base = target.param.read();
    return { base, heard: base, low: base, high: base };
  }

  /** The parameter a route's `to` names: the schedulable parameter of the insert and the range of its row, or `undefined` when the parameter is not one a route can move or the insert passes dry. */
  private modulationTarget(to: string): ModulationTarget | undefined {
    const slots = this.cells.effects.value;
    const at = splitRouteTarget(to, slots);
    const slot = at && slots.find(({ id }) => id === at.slotId);
    const node = at && this.nodes.get(at.slotId);
    if (!at || !slot || !node || !isEffectLaneParameter(slot, at.parameterId)) return undefined;
    const row = effectSlotParameters(slot).find(({ id }) => id === at.parameterId);
    if (!row || row.choices) return undefined;
    // a rack insert's parameters belong to modules that come and go with its patch
    if (node.type === "rack") void node.processor.rack.modules.value;
    const param = node.type === "custom" ? customParam(node, at.parameterId) : builtinParam(node, at.parameterId);
    return param && { param, min: row.min, max: row.max };
  }

  macro(id: string): EffectMacro | undefined {
    return this.cells.macros.value.find((macro) => macro.id === id);
  }

  /** Capture current macro positions and effect settings as portable effect data. */
  capturePreset(): Required<EffectPreset> {
    const effects = this.effects;
    void this.cells.macros.value;
    const macros = Object.freeze([...this.macros.values()].map((macro) => macro.snapshot()));
    return Object.freeze({ version: 1, effects, macros });
  }

  setPreset(preset: EffectPreset): void {
    this.assertAlive();
    const { effects, macros } = normalizeEffectPreset(preset);
    this.apply(effects, macros, true);
  }

  /** Read a filter's live response by slot ID. Returns false for an absent or non-filter slot. */
  readFilterResponse(
    slotId: string,
    frequencies: Float32Array<ArrayBuffer>,
    magnitudes: Float32Array<ArrayBuffer>,
    phases: Float32Array<ArrayBuffer>,
  ): boolean {
    void this.cells.effects.value;
    const slot = this.nodes.get(slotId);
    if (!slot || (slot.type !== "filter" && slot.type !== "eq")) return false;
    slot.processor.getFrequencyResponse(frequencies, magnitudes, phases);
    return true;
  }

  /** Existing slots retain their processors across parameter, bypass and order changes. */
  setEffects(effects: readonly EffectSlot[]): void {
    this.assertAlive();
    const settings = normalizeEffects(effects);
    const macros = retainEffectMacroTargets(settings, this.macroDefinitions);
    this.apply(settings, macros, false);
  }

  /**
   * Builds the custom effects `effects` names that the effects does not hold yet, and the compressor, limiter and delay slots (whose worklet loads asynchronously), and waits for each one's `ready`, so the next `setEffects`
   * or `setPreset` can place them in one synchronous step even when a definition's `create` is asynchronous. It never rejects: a missing definition or a failing `create` or an effect that fails to load
   * becomes a dry slot with a warning when the settings are applied (a compressor, limiter or delay that cannot load keeps the dry share only, with the same warning).
   */
  async prepare(effects: readonly EffectSlot[]): Promise<void> {
    this.assertAlive();
    const wanted = effects.filter((slot): slot is AheadSlot => {
      if (!buildsAhead(slot)) return false;
      const node = this.nodes.get(slot.id);
      const kind = preparedKind(slot);
      const held = slot.type === "custom" ? node?.type === "custom" && node.effectId === slot.effect : node?.type === slot.type;
      return !held && this.prepared.get(slot.id)?.effectId !== kind;
    });
    await Promise.all(
      wanted.map(async (slot) => {
        const kind = preparedKind(slot);
        const outcome = slot.type === "custom" ? await this.resolveCustom(slot) : await this.resolveBuiltin(slot);
        if (this.disposed) {
          if ("effect" in outcome) outcome.effect.dispose();
          return;
        }
        const stale = this.prepared.get(slot.id);
        if (stale && "effect" in stale.outcome) stale.outcome.effect.dispose();
        this.prepared.set(slot.id, { effectId: kind, outcome });
      }),
    );
  }

  /** Builds a compressor, limiter or delay with the slot's settings and waits for its worklet. */
  private async resolveBuiltin(slot: CompressorSlot | LimiterSlot | DelaySlot): Promise<CustomOutcome> {
    const effect = this.buildBuiltin(slot);
    try {
      await effect.ready;
      return { effect };
    } catch (error) {
      effect.dispose();
      return { problem: `could not load: ${describe(error)}` };
    }
  }

  private buildBuiltin(slot: CompressorSlot | LimiterSlot | DelaySlot): AnyEffect {
    const wet = slot.enabled ? slot.wet : 0;
    if (slot.type === "delay")
      return new PingPongDelay(this.context, { delayTime: slot.delayTime, feedback: slot.feedback, wet }) as unknown as AnyEffect;
    if (slot.type === "compressor")
      return new Compressor(this.context, {
        threshold: slot.threshold,
        ratio: slot.ratio,
        knee: slot.knee,
        attack: slot.attack,
        release: slot.release,
        wet,
      }) as unknown as AnyEffect;
    return new Limiter(this.context, { threshold: slot.threshold, release: slot.release, wet }) as unknown as AnyEffect;
  }

  private async resolveCustom(slot: CustomSlot): Promise<CustomOutcome> {
    const definition = this.host?.definition(slot.effect);
    if (!definition) return { problem: "has no definition in this Workspace" };
    let outcome: CustomOutcome;
    try {
      outcome = this.checkEffect(await definition.create(this.context, slot));
    } catch (error) {
      return { problem: `could not be created: ${describe(error)}` };
    }
    if (!("effect" in outcome)) return outcome;
    // An effect that loads (a worklet, a resource) mutes its wet arm until `ready`: wait, or the first audio would pass silent.
    try {
      await outcome.effect.ready;
      return outcome;
    } catch (error) {
      outcome.effect.dispose();
      return { problem: `could not load: ${describe(error)}` };
    }
  }

  /** A slot `prepare` did not cover, such as one given to the constructor: `create` must answer at once. */
  private resolveCustomNow(slot: CustomSlot): CustomOutcome {
    const definition = this.host?.definition(slot.effect);
    if (!definition) return { problem: "has no definition in this Workspace" };
    try {
      const made = definition.create(this.context, slot);
      if (made instanceof Promise) {
        made.then((late) => late.dispose()).catch(() => undefined);
        return { problem: "is created asynchronously; await effects.prepare(effects) before applying it" };
      }
      return this.checkEffect(made);
    } catch (error) {
      return { problem: `could not be created: ${describe(error)}` };
    }
  }

  private checkEffect(made: unknown): CustomOutcome {
    if (made instanceof Effect) return { effect: made as AnyEffect };
    return { problem: "did not create an Effect from @audiorective/effects" };
  }

  private assertAlive(): void {
    if (this.disposed) throw new Error("TrackEffects is disposed.");
  }

  private apply(settings: readonly EffectSlot[], macros: readonly EffectMacroSettings[], recall: boolean): void {
    const next = new Map<string, EffectNode>();
    const created: EffectNode[] = [];
    const warnings: [string, string, string][] = [];
    const macroNodes = new Map<string, LiveEffectMacro>();
    const createdMacros: LiveEffectMacro[] = [];
    let newSink: GainNode | undefined;
    try {
      for (const slot of settings) {
        const existing = this.nodes.get(slot.id);
        if (slot.type === "custom") {
          if (existing?.type === "custom" && existing.effectId === slot.effect) {
            next.set(slot.id, existing);
            continue;
          }
          const ready = this.prepared.get(slot.id);
          const outcome = ready?.effectId === preparedKind(slot) ? ready.outcome : this.resolveCustomNow(slot);
          if (ready?.effectId === preparedKind(slot)) this.prepared.delete(slot.id);
          const node: CustomNode = { type: "custom", effectId: slot.effect, applied: new Map(), missing: new Set(), laneWarned: new Set() };
          if ("effect" in outcome) node.processor = outcome.effect;
          else warnings.push([slot.id, slot.effect, outcome.problem]);
          created.push(node);
          next.set(slot.id, node);
          continue;
        }
        if (slot.type === "rack") {
          if (existing?.type === "rack") {
            next.set(slot.id, existing);
            continue;
          }
          const rack = this.host?.rack;
          if (!rack) {
            const dry: CustomNode = { type: "custom", effectId: "rack", applied: new Map(), missing: new Set(), laneWarned: new Set() };
            warnings.push([slot.id, "rack", "has no module catalog in this Workspace"]);
            created.push(dry);
            next.set(slot.id, dry);
            continue;
          }
          const node: EffectNode = {
            type: "rack",
            processor: new RackEffect(this.context, {
              catalog: rack.catalog,
              patch: slot.patch,
              wet: slot.enabled ? slot.wet : 0,
              apply: (edit: RackEdit, patch) => rack.edit(slot.id, edit, patch),
            }),
          };
          created.push(node);
          next.set(slot.id, node);
          continue;
        }
        if (
          existing?.type === slot.type &&
          (slot.type !== "eq" || (existing.type === "eq" && existing.processor.bands.length === slot.bands.length))
        ) {
          next.set(slot.id, existing);
          continue;
        }
        const wet = slot.enabled ? slot.wet : 0;
        let node: EffectNode;
        if (slot.type === "compressor" || slot.type === "limiter" || slot.type === "delay") {
          const ready = this.prepared.get(slot.id);
          const taken = ready?.effectId === preparedKind(slot) ? ready : undefined;
          if (taken) this.prepared.delete(slot.id);
          if (taken && "problem" in taken.outcome) warnings.push([slot.id, slot.type, taken.outcome.problem]);
          const effect = taken && "effect" in taken.outcome ? taken.outcome.effect : this.buildBuiltin(slot);
          node =
            slot.type === "compressor"
              ? { type: "compressor", processor: effect as unknown as Compressor }
              : slot.type === "delay"
                ? { type: "delay", processor: effect as unknown as PingPongDelay }
                : { type: "limiter", processor: effect as unknown as Limiter };
        } else if (slot.type === "reverb")
          node = { type: "reverb", processor: new Reverb(this.context, { decay: slot.decay, preDelay: slot.preDelay, wet }) };
        else if (slot.type === "filter")
          node = { type: "filter", processor: new Filter(this.context, { frequency: slot.frequency, Q: slot.q, type: slot.mode, wet }) };
        else node = { type: "eq", processor: new Equalizer(this.context, { wet, bands: slot.bands }) };
        created.push(node);
        next.set(slot.id, node);
      }
      if (macros.length && !this.macroSink) {
        newSink = this.context.createGain();
        newSink.gain.value = 0;
        newSink.connect(this.context.destination);
      }
      for (const macro of macros) {
        const existing = this.macros.get(macro.id);
        if (existing && existing.label === macro.label) macroNodes.set(macro.id, existing);
        else {
          const node = new LiveEffectMacro(this.context, this.macroSink ?? newSink!, macro);
          createdMacros.push(node);
          macroNodes.set(macro.id, node);
        }
      }
    } catch (error) {
      for (const node of created) node.processor?.dispose();
      for (const macro of createdMacros) macro.dispose();
      newSink?.disconnect();
      throw error;
    }

    this.macroSink ??= newSink;
    const previousMacros = this.macros;
    const desired = [...next.values()].flatMap((node) => (node.processor ? [node.processor as AnyEffect] : []));
    const effectById = new Map(settings.map((slot) => [slot.id, slot]));
    const owned = new Map<string, Set<EffectMacroParameter>>();
    for (const { targets } of macros) {
      for (const { slotId, parameter } of targets) {
        let parameters = owned.get(slotId);
        if (!parameters) owned.set(slotId, (parameters = new Set()));
        parameters.add(parameter);
      }
    }
    batch(() => {
      if (recall) for (const macro of previousMacros.values()) macro.bind([]);
      for (const slot of settings) {
        const node = next.get(slot.id)!;
        const mapped = owned.get(slot.id);
        const free = (parameter: string) => !mapped?.has(parameter as EffectMacroParameter) && !this.automated.has(automatedKey(slot.id, parameter));
        if (node.type === "custom") {
          if (slot.type === "custom" && node.processor) this.writeCustom(slot, node, warnings, mapped);
          continue;
        }
        if (free("wet")) node.processor.params.wet.value = slot.enabled ? slot.wet : 0;
        if (node.type === "rack" && slot.type === "rack") node.processor.drive(slot.patch, (ref) => !free(ref));
        if (node.type === "filter" && slot.type === "filter") {
          if (free("frequency")) node.processor.params.frequency.value = slot.frequency;
          if (free("q")) node.processor.params.Q.value = slot.q;
          node.processor.params.type.value = slot.mode;
        } else if (node.type === "delay" && slot.type === "delay") {
          if (free("delayTime")) node.processor.params.delayTime.value = slot.delayTime;
          if (free("feedback")) node.processor.params.feedback.value = slot.feedback;
        } else if (node.type === "compressor" && slot.type === "compressor") {
          for (const key of compressorParameters) if (free(key)) node.processor.params[key].value = slot[key];
          // The detector follows the key only while the slot names a source for it (a missing source then keys with silence).
          node.processor.params.external.value = slot.sidechain?.sidechain !== undefined;
        } else if (node.type === "limiter" && slot.type === "limiter") {
          for (const key of limiterParameters) if (free(key)) node.processor.params[key].value = slot[key];
        } else if (node.type === "reverb" && slot.type === "reverb") {
          node.processor.params.decay.value = slot.decay;
          if (free("preDelay")) node.processor.params.preDelay.value = slot.preDelay;
        } else if (node.type === "eq" && slot.type === "eq") {
          if (this.automatedSlot(slot.id)) {
            // A band parameter a lane drives keeps what the lane gives it; the others take the song's values.
            slot.bands.forEach((band, index) => {
              const live = node.processor.bands[index];
              if (free(`band${index}.frequency`)) live.frequency.value = band.frequency;
              if (free(`band${index}.gain`)) live.gain.value = band.gain;
              if (free(`band${index}.q`)) live.q.value = band.q;
            });
          } else node.processor.setBands(slot.bands);
        }
      }
      for (const macro of macros) {
        const node = macroNodes.get(macro.id)!;
        if (recall) node.write(macro.value);
        node.bind(
          macro.targets.flatMap((mapping) => {
            const target = bindMacroTarget(mapping, next.get(mapping.slotId)!, effectById.get(mapping.slotId)!);
            return target ? [target] : [];
          }),
        );
      }
      this.nodes = next;
      this.bank?.retarget();
      this.macros = macroNodes;
      this.macroDefinitions = macros;
      if (!this.chain) {
        this.chain = new EffectChain(this.context, desired);
        this.entry.connect(this.chain.input);
      } else this.reorder(desired);
      this.settings.value = settings;
      const controls = [...macroNodes.values()].map((macro) => macro.control);
      const previous = untracked(() => this.macroCells.value);
      if (previous.length !== controls.length || controls.some((control, i) => control !== previous[i]))
        this.macroCells.value = Object.freeze(controls);
    });
    for (const [slotId, effectId, problem] of warnings) this.host?.warn(slotId, effectId, problem);
    this.clearPrepared();
    for (const [id, macro] of previousMacros) if (macroNodes.get(id) !== macro) macro.dispose();
    if (!this.macros.size && this.macroSink) {
      this.macroSink.disconnect();
      this.macroSink = undefined;
    }
  }

  /**
   * Tells the effects which slot parameters an automation lane drives (`automatedKey(slotId, parameterId)`; a built-in effect's parameter as `effectSlotParameters` names it). A schedulable parameter in the set keeps what the lane gives it:
   * the table value is not written to it. A parameter that leaves the set takes the table value again at once.
   */
  setAutomated(keys: ReadonlySet<string>): void {
    this.assertAlive();
    const released = [...this.automated].filter((key) => !keys.has(key));
    this.automated = keys;
    if (!released.length) return;
    const settings = untracked(() => this.settings.value);
    for (const key of released) {
      const [slotId, parameterId] = key.split("\u0000");
      const slot = settings.find((item) => item.id === slotId);
      const node = this.nodes.get(slotId);
      if (!slot || !node) continue;
      if (node.type !== "custom") {
        const param = builtinParam(node, parameterId);
        const value = effectSlotParameters(slot).find((item) => item.id === parameterId)?.value;
        if (param && value !== undefined) param.value = parameterId === "wet" ? (slot.enabled ? slot.wet : 0) : value;
        if (node.type === "rack" && slot.type === "rack") node.processor.drive(slot.patch, (ref) => this.automated.has(automatedKey(slot.id, ref)));
        continue;
      }
      const row = slot.type === "custom" ? slot.parameters.find((item) => item.id === parameterId) : undefined;
      const param = this.numericParam(node, parameterId);
      if (parameterId === "wet" && node.processor) {
        node.processor.params.wet.value = slot.enabled ? slot.wet : 0;
        continue;
      }
      if (!row || !param) continue;
      param.value = row.value;
      node.applied.set(parameterId, row.value);
    }
  }

  /** Whether a lane drives any parameter of slot `slotId`. */
  private automatedSlot(slotId: string): boolean {
    for (const key of this.automated) if (key.startsWith(`${slotId}\u0000`)) return true;
    return false;
  }

  private numericParam(node: CustomNode, parameterId: string): { value: number } | undefined {
    const params = node.processor?.params as Readonly<Record<string, { value: unknown } | undefined>> | undefined;
    const param = params && Object.hasOwn(params, parameterId) ? params[parameterId] : undefined;
    return param && typeof param.value === "number" ? (param as { value: number }) : undefined;
  }

  /**
   * The `AudioParam` an automation lane of a slot parameter drives, or `undefined` when it cannot be played: the slot is absent, passes dry (no definition; already warned), or a custom parameter is
   * missing or a plain `Param` (warned once through the host: only a schedulable parameter can follow a lane).
   */
  automationTarget(slotId: string, parameterId: string): AudioParam | undefined {
    const node = this.nodes.get(slotId);
    if (!node) return undefined;
    if (node.type !== "custom") return builtinParam(node, parameterId)?.audioParam;
    if (!node.processor) return undefined;
    const params = node.processor.params as Readonly<Record<string, unknown>>;
    const param = Object.hasOwn(params, parameterId) ? params[parameterId] : undefined;
    if (param instanceof SchedulableParam) return param.audioParam;
    if (!node.laneWarned.has(parameterId)) {
      node.laneWarned.add(parameterId);
      this.host?.warn(
        slotId,
        node.effectId,
        param === undefined
          ? `has no parameter "${parameterId}" to automate; its automation lane is not played`
          : `has no schedulable parameter "${parameterId}" (it is not bound to an AudioParam); its automation lane is not played`,
      );
    }
    return undefined;
  }

  /** Gives a custom effect its slot's `enabled`, `wet` and parameter values; only values that changed since the last call are written, and an effect lacking a table parameter is warned about once. */
  private writeCustom(slot: CustomSlot, node: CustomNode, warnings: [string, string, string][], mapped?: ReadonlySet<EffectMacroParameter>): void {
    const effect = node.processor!;
    if (!this.automated.has(automatedKey(slot.id, "wet")) && !mapped?.has("wet")) effect.params.wet.value = slot.enabled ? slot.wet : 0;
    const params = effect.params as Readonly<Record<string, { value: unknown } | undefined>>;
    for (const row of slot.parameters) {
      const param = Object.hasOwn(params, row.id) ? params[row.id] : undefined;
      if (!param || typeof param.value !== "number") {
        if (!node.missing.has(row.id)) {
          node.missing.add(row.id);
          warnings.push([slot.id, slot.effect, `has no numeric parameter "${row.id}"; the song's value is ignored`]);
        }
        continue;
      }
      if (node.applied.get(row.id) === row.value || mapped?.has(row.id)) continue;
      // A lane owns a schedulable parameter: the table value is written again when the lane goes.
      if (param instanceof SchedulableParam && this.automated.has(automatedKey(slot.id, row.id))) continue;
      param.value = row.value;
      node.applied.set(row.id, row.value);
    }
  }

  private clearPrepared(): void {
    for (const { outcome } of this.prepared.values()) if ("effect" in outcome) outcome.effect.dispose();
    this.prepared.clear();
  }

  /** Brings the chain to `desired` with the chain's crossfaded edits; effects that left the effects are disposed by `remove`. */
  private reorder(desired: readonly AnyEffect[]): void {
    const chain = this.chain;
    for (const effect of untracked(() => chain.cells.effects.value)) if (!desired.includes(effect as never)) chain.remove(effect);
    desired.forEach((effect, index) => {
      const current = untracked(() => chain.cells.effects.value);
      if (current[index] === effect) return;
      if (current.includes(effect)) chain.move(effect, index);
      else chain.add(effect, index);
    });
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    for (const macro of this.macros.values()) macro.dispose();
    this.macros.clear();
    this.macroCells.value = [];
    this.macroSink?.disconnect();
    this.bank?.dispose();
    this.bank = undefined;
    this.entry.disconnect();
    this.lead?.disconnect();
    this.chain?.dispose();
    this.clearPrepared();
    this.nodes.clear();
  }
}
