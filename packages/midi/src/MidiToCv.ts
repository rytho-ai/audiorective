import { cell, defineModule, jack, param, readonlyCell, withCancel } from "@audiorective/core";
import type { CancellableEvent, ModuleOptions, ReadonlyCell } from "@audiorective/core";
import { KeySchedule, type Rewrite } from "./KeySchedule";
import { expressionValue, type HitExpression, type Instrument } from "./midi-data";

/** The sample value of one unit on each output of a `MidiToCv`; every entry defaults to 1. */
export interface MidiToCvScale {
  /** One octave on `pitch` (default 1). */
  pitch?: number;
  /** A high `gate` (default 1). */
  gate?: number;
  /** A velocity of 1 on `velocity` (default 1). */
  velocity?: number;
  /** A timbre of 1 on `timbre` (default 1). */
  timbre?: number;
  /** A high `trig` (default 1). */
  trig?: number;
  /** One octave on `bend` (default 1). */
  bend?: number;
  /** A fully raised `mod` (default 1). */
  mod?: number;
  /** A controller at 127 on `ccA` and `ccB` (default 1). */
  cc?: number;
}

/** Options of `new MidiToCv(context, options)`: the module options plus the output scale. */
export interface MidiToCvOptions extends ModuleOptions<MidiToCvParams> {
  /** The sample value of one unit on each output, for a rack whose cables use another convention than 1 per octave and 0 or 1 gates. */
  scale?: MidiToCvScale;
}

/** The curves of one strike that has `detune` or `expression`; times are seconds from `origin`. */
type Shape = Readonly<{
  /** Audio-context seconds the curves start at. */
  origin: number;
  /** Cents for the whole note. */
  detune: number;
  expression: HitExpression;
  /** The curves it moves; `pitch` for a `detune` alone too. */
  curves: ReadonlySet<Curve>;
}>;
/** The outputs a note's own curves move. */
const CURVES = ["pitch", "gain", "timbre"] as const;
type Curve = (typeof CURVES)[number];
/** From `time` on, `strike` speaks on a voice. */
type Speaker = Readonly<{ time: number; strike: number }>;
/** Seconds before the next strike's start at which a curve that runs past it ends, so that rewriting from that start keeps its ramp. */
const CUT = 1e-7;
/** Past strikes are kept this long, in seconds, as `KeySchedule` keeps its asks. */
const KEEP = 1;

const Base = defineModule({
  type: "midi-to-cv",
  title: "MIDI to CV",
  description:
    "Turns notes and controllers into control signals: per-voice pitch, gate, velocity, trigger and timbre, plus pitch bend, mod wheel and two controllers. Allocates voices (lowest free voice, steals the oldest) and plays as an Instrument.",
  params: {
    voices: param.number({ label: "Voices", default: 16, min: 1, max: 16, step: 1 }),
    glide: param.number({ label: "Glide", default: 0, min: 0, max: 1, unit: "s" }),
    bend: param.number({ label: "Bend range", default: 2, min: 0, max: 12, step: 1, unit: "st" }),
    ccA: param.number({ label: "CC A number", default: 74, min: 0, max: 127, step: 1 }),
    ccB: param.number({ label: "CC B number", default: 71, min: 0, max: 127, step: 1 }),
  },
  jacks: {
    pitch: jack.controlOut({ kind: "pitch", label: "Pitch", description: "One signal per voice: 1 per octave, 0 at C4.", voices: true }),
    gate: jack.controlOut({
      kind: "gate",
      label: "Gate",
      description: "One signal per voice: 1 while the voice's note is held, else 0.",
      voices: true,
    }),
    velocity: jack.controlOut({ label: "Velocity", description: "One signal per voice: the velocity of its latest note, 0 to 1.", voices: true }),
    trig: jack.controlOut({ kind: "gate", label: "Trig", description: "One signal per voice: 1 for 5 ms at every new note.", voices: true }),
    timbre: jack.controlOut({
      label: "Timbre",
      description: "One signal per voice: the timbre curve of its note, 0 to 1, else 0.",
      voices: true,
    }),
    bend: jack.controlOut({ label: "Bend", description: "Pitch bend in octaves: the wheel position times the bend range." }),
    mod: jack.controlOut({ label: "Mod", description: "The mod wheel (CC 1), 0 to 1." }),
    ccA: jack.controlOut({ label: "CC A", description: "The controller numbered by the CC A param, 0 to 1." }),
    ccB: jack.controlOut({ label: "CC B", description: "The controller numbered by the CC B param, 0 to 1." }),
  },
  // the outputs are constant sources the class drives from the notes
  build: () => {},
});

type MidiToCvParams = ConstructorParameters<typeof Base>[1] extends ModuleOptions<infer P> | undefined ? P : never;

/**
 * The note event `MidiToCv.noteOn` returns: a `CancellableEvent` that also names the voice the note went to.
 * `cancel(time?)` retracts a note that has not started yet (its start is at or after `time`, default now, and after now), with its pending note-off, and hands back the voice and any note it cut short.
 * A note that has started is not retracted: cancelling it does nothing, and `noteOff` ends it. `onEnded` listeners are called when the note is retracted.
 */
export interface MidiToCvNote extends CancellableEvent {
  /** The voice the note went to (0-based). */
  readonly voice: number;
}

/**
 * A module that plays notes into control signals and is an `Instrument`: `MidiKeyboard`, a `MidiClip` or a DAW track can play into it.
 *
 * Outputs (jacks): `pitch`, `gate`, `velocity`, `trig` and `timbre` carry one channel per voice (`voices` of the instance); `bend`, `mod`, `ccA` and `ccB` are mono.
 * `pitch` is 1 per octave with 0 at C4 (MIDI note 60) and `velocity` stays where it was after the gate falls; `ccA` and `ccB` follow the controllers numbered by the `ccA` and `ccB` params (default 74 and 71); `gate` is 0 or 1; `velocity` is 0 to 1; `trig` is 1 for 5 ms at every new note; `bend` is the wheel position
 * times the `bend` param (semitones), in octaves; `mod`, `ccA` and `ccB` are 0 to 1. `options.scale` multiplies each, for a rack with another convention.
 *
 * A note's own `detune` and `expression` (`appliesExpression` is true, so a `MidiClip` hands them to `noteOn`) move only the voice that plays it: `pitch` is the key
 * (with its glide) plus `detune` and the pitch curve, `velocity` is the velocity times the gain curve, and `timbre` is the timbre curve (0 without one).
 * `bend`, `mod`, `ccA` and `ccB` are shared by all voices and no note's curves move them. The curves belong to the strike a voice gives the pitch and velocity of,
 * and count from that strike's start (from the call, for a `when` in the past). A later strike on the voice replaces them when its own pitch arrives;
 * with one active voice, going back to a held note goes on with that note's curves where they are by then, and `velocity` keeps the released note's velocity
 * times the held note's gain. Curves run on through the release, also while the sustain pedal holds the note, and hold their last value.
 *
 * The `voices` param (1 to 16, default 16) is how many of the instance's voices (`options.voices`) are live, changeable while it plays: it sets `activeVoices`, so a rack's patch
 * can state it and a knob can move it; a value above the instance's voices means all of them.
 *
 * Allocation follows the event time (`when`), not the order of the calls: a note goes to the lowest voice whose gate is low at its `when` (a voice in its release tail
 * counts as free), given the notes and note-offs scheduled so far. A note and its note-off may be scheduled together, and a chord scheduled ahead gets one voice per note.
 * When every voice is held at `when` the voice struck longest ago is stolen, and its gate drops for about 4 ms so an envelope retriggers. A note already sounding at
 * `when` is struck again on its own voice, also when the two differ in `detune`. A voice that already has a note scheduled after `when` is used only when no other voice is free; the later note then steals it. A note keeps the voice it
 * was given, whatever is scheduled afterwards. Only the first `activeVoices` voices are used. With one active voice the notes stack, last note priority: releasing the top note returns to
 * the one below it, gate held.
 * `noteOn` returns a `MidiToCvNote`: its `cancel()` retracts a note that has not started (see `MidiToCvNote`), so an app that schedules ahead can take back a late edit.
 * The sustain pedal (controller 64, through `scheduleMidi`) holds the notes released while it is down, by event time; `MidiKeyboard` holds them itself and never sends the controller on.
 */
export class MidiToCv extends Base implements Instrument {
  /** `noteOn` applies `detune` and `expression` to the voice that plays the note, so a `MidiClip` hands them over instead of sending MPE messages. */
  readonly appliesExpression = true;
  private readonly levels: Required<MidiToCvScale>;
  private readonly per: Record<"pitch" | "gate" | "velocity" | "trig", ConstantSourceNode[]>;
  private readonly mono: Record<"bend" | "mod" | "ccA" | "ccB", ConstantSourceNode>;
  private readonly merged: ChannelMergerNode[] = [];
  private readonly pitchMerger: ChannelMergerNode;
  private readonly timbreMerger: ChannelMergerNode;
  /** Between each velocity source and its output: the voice's gain curve, 1 without one. */
  private readonly gains: GainNode[];
  /** Added to a voice's key pitch, and its timbre output. Made at the first note on the voice that needs one. */
  private readonly pitchOffsets: ConstantSourceNode[] = [];
  private readonly timbres: ConstantSourceNode[] = [];
  /** Which strikes have curves, by number. */
  private readonly shapes = new Map<number, Shape>();
  /** Per voice: whose curves are on the parameters from when, in time order. A strike asked for late is on them from the call. */
  private readonly speakers: Speaker[][];
  /** Per voice: the outputs a curve has been written to. */
  private readonly curved: Set<Curve>[];
  /** Decides which voice plays what and when; this class writes it to the outputs. */
  private readonly schedule: KeySchedule;
  private bendNorm = 0;
  private readonly notes = cell<readonly number[]>([]);
  private readonly stopBend: () => void;
  private readonly stopVoices: () => void;
  private gone = false;
  /** The note each voice plays once every note-on and note-off scheduled so far has happened, -1 for a free voice. Tracked. */
  readonly voiceNotes: ReadonlyCell<readonly number[]>;

  constructor(context: BaseAudioContext, options?: MidiToCvOptions) {
    super(context, options);
    this.levels = { pitch: 1, gate: 1, velocity: 1, trig: 1, timbre: 1, bend: 1, mod: 1, cc: 1, ...options?.scale };
    const make = (n: number) => Array.from({ length: n }, () => new ConstantSourceNode(context, { offset: 0 }));
    this.per = { pitch: make(this.voices), gate: make(this.voices), velocity: make(this.voices), trig: make(this.voices) };
    this.gains = Array.from({ length: this.voices }, () => new GainNode(context));
    const output = (id: "pitch" | "gate" | "velocity" | "trig" | "timbre") => {
      const merger = new ChannelMergerNode(context, { numberOfInputs: this.voices });
      merger.connect(this.jacks[id].node);
      this.merged.push(merger);
      return merger;
    };
    this.pitchMerger = output("pitch");
    for (const id of ["pitch", "gate", "velocity", "trig"] as const) {
      const merger = id === "pitch" ? this.pitchMerger : output(id);
      this.per[id].forEach((c, v) => {
        if (id === "velocity") c.connect(this.gains[v]!).connect(merger, 0, v);
        else c.connect(merger, 0, v);
        c.start();
      });
    }
    this.timbreMerger = output("timbre");
    this.speakers = Array.from({ length: this.voices }, () => []);
    this.curved = Array.from({ length: this.voices }, () => new Set<Curve>());
    const [bend, mod, ccA, ccB] = make(4) as [ConstantSourceNode, ConstantSourceNode, ConstantSourceNode, ConstantSourceNode];
    this.mono = { bend, mod, ccA, ccB };
    for (const id of ["bend", "mod", "ccA", "ccB"] as const) {
      this.mono[id].connect(this.jacks[id].node);
      this.mono[id].start();
    }
    this.schedule = new KeySchedule(this.voices);
    this.notes.value = this.schedule.notes;
    this.voiceNotes = readonlyCell(this.notes);
    this.stopBend = this.params.bend.subscribe(() => this.applyBend());
    // the `voices` param is how many of the instance's voices are live, live: more than the instance has means all of them
    this.stopVoices = this.params.voices.subscribe(
      (n) => {
        const live = Math.max(1, Math.min(this.voices, Math.round(n)));
        if (live !== this.activeVoices) this.activeVoices = live;
      },
      { immediate: true },
    );
  }

  private now(): number {
    return this.context.currentTime;
  }

  /** The parameter a voice's curve is written to, made on first use. */
  private curveParam(curve: Curve, voice: number): AudioParam {
    if (curve === "gain") return this.gains[voice]!.gain;
    const [sources, merger] = curve === "pitch" ? [this.pitchOffsets, this.pitchMerger] : [this.timbres, this.timbreMerger];
    let source = sources[voice];
    if (!source) {
      source = sources[voice] = new ConstantSourceNode(this.context, { offset: 0 });
      // two sources on one merger input are summed: the key pitch and what the note adds to it
      source.connect(merger, 0, voice);
      source.start();
    }
    return source.offset;
  }

  /** What `speaker` gives `curve`: the parameter's value at so many seconds from `origin`, and the times of its points. */
  private curveOf(curve: Curve, speaker: Speaker | undefined): { value: (elapsed: number) => number; times: readonly number[]; origin: number } {
    const shape = speaker && this.shapes.get(speaker.strike);
    const points = shape?.expression[curve];
    const value =
      curve === "pitch"
        ? (t: number) => (((shape?.detune ?? 0) + expressionValue(points, t, 0)) / 1200) * this.levels.pitch
        : curve === "gain"
          ? (t: number) => expressionValue(points, t, 1)
          : (t: number) => expressionValue(points, t, 0) * this.levels.timbre;
    return { value, times: points?.map((p) => p.time) ?? [], origin: shape?.origin ?? 0 };
  }

  /**
   * The schedule says who speaks on `voice` from `from` on: brings the curves in line. What is on the parameters and still right is left alone, for a value written
   * again at the current time may take effect one sample late.
   */
  private speak(voice: number, from: number, changes: Rewrite["changes"]): void {
    const used = this.curved[voice]!;
    if (!used.size && !changes.some(({ value }) => this.shapes.has(value))) return;
    const now = this.now();
    const list = this.speakers[voice]!;
    const next: Speaker[] = changes.filter(({ time }) => time > now).map(({ time, value }) => ({ time, strike: value }));
    let at = list.length;
    while (at > 0 && (from > now ? list[at - 1]!.time >= from : list[at - 1]!.time > now)) at--;
    if (from <= now) {
      const due = changes.filter(({ time }) => time <= now).at(-1) ?? this.schedule.before(voice, "strike", from);
      if ((due?.value ?? 0) !== (list[at - 1]?.strike ?? 0)) {
        next.unshift({ time: now, strike: due?.value ?? 0 });
        while (at > 0 && list[at - 1]!.time === now) at--;
      }
    }
    let same = 0;
    while (same < next.length && next[same]!.time === list[at]?.time && next[same]!.strike === list[at]?.strike) {
      same++;
      at++;
    }
    const start = Math.min(next[same]?.time ?? Infinity, list[at]?.time ?? Infinity);
    if (start === Infinity) return;
    list.splice(at, Infinity, ...next.slice(same));
    for (const curve of CURVES) {
      if (!used.has(curve)) {
        if (!list.slice(at).some(({ strike }) => this.shapes.get(strike)?.curves.has(curve))) continue;
        used.add(curve);
        // where it is at rest, so that the first value of the curve follows another one, as the key's do (see `write`)
        this.curveParam(curve, voice).setValueAtTime(this.curveOf(curve, undefined).value(0), now);
      }
      this.writeCurve(curve, voice, list, at, start);
    }
  }

  /** Writes one curve of the strikes from place `at` of `list` on, in place of all that was on its parameter from `start` on. */
  private writeCurve(curve: Curve, voice: number, list: readonly Speaker[], at: number, start: number): void {
    const param = this.curveParam(curve, voice);
    const now = this.now();
    const last = list[at - 1];
    const { value, times, origin } = this.curveOf(curve, last);
    // the ramp under way ends where the new values begin, for the cancel takes the point it leads to
    let written = start - CUT;
    if (written > now) {
      if (last && written > Math.max(last.time, origin) && times.some((time) => origin + time > written))
        param.linearRampToValueAtTime(value(written - origin), written);
      param.cancelScheduledValues(start);
    } else {
      // a ramp at the current time has to come after the cancel, which would take it too
      written = now;
      param.cancelScheduledValues(now);
      param.linearRampToValueAtTime(value(now - origin), now);
    }
    for (let i = at - 1; i < list.length; i++) {
      const speaker = list[i];
      const end = list[i + 1]?.time ?? Infinity;
      if (!speaker || end <= speaker.time) continue;
      const { value, times, origin } = this.curveOf(curve, speaker);
      if (i >= at) param.setValueAtTime(value(speaker.time - origin), (written = speaker.time));
      for (const time of times) {
        const when = origin + time;
        if (when <= written) continue;
        if (when < end - CUT) param.linearRampToValueAtTime(value(time), when);
        else {
          if (end - CUT > written) param.linearRampToValueAtTime(value(end - CUT - origin), end - CUT);
          break;
        }
      }
    }
  }

  /** Drops the strikes that are over at `now`. */
  private forgetStrikes(now: number): void {
    for (const list of this.speakers) {
      let last = 0;
      while (last + 1 < list.length && list[last + 1]!.time < now - KEEP) last++;
      if (last) list.splice(0, last);
    }
    if (this.shapes.size < 64) return; // not worth it yet
    const live = this.schedule.strikes();
    for (const list of this.speakers) for (const { strike } of list) live.add(strike);
    for (const id of this.shapes.keys()) if (!live.has(id)) this.shapes.delete(id);
  }

  /** Writes what the schedule changed. */
  private write(rewrites: readonly Rewrite[]): void {
    const now = this.now();
    for (const { voice, output, from, changes } of rewrites) if (output === "strike") this.speak(voice, from, changes);
    for (const { voice, output, from, changes: planned } of rewrites) {
      if (output === "strike") continue;
      const { offset } = this.per[output][voice]!;
      const curved = this.curved[voice]!.has(output === "velocity" ? "gain" : "pitch") && (output === "pitch" || output === "velocity");
      const takenBack = from < now && !(planned.length && planned[0]!.time <= now);
      const before = curved || takenBack ? this.schedule.before(voice, output, from) : undefined;
      offset.cancelScheduledValues(from);
      // the first value ever on a parameter can take effect one sample before one that follows another; the curves of this voice follow one
      if (curved && !before) offset.setValueAtTime(0, Math.max(0, from - 1e-6));
      // a change that has been heard is taken back: what was there before it holds again
      const changes = takenBack ? [{ value: 0, glide: 0, ...before, time: now }, ...planned] : planned;
      for (const { time, value, glide } of changes) {
        const level = value * this.levels[output];
        if (glide > 0) offset.setTargetAtTime(level, time, glide / 3);
        else offset.setValueAtTime(level, time);
      }
    }
    this.notes.value = this.schedule.notes;
  }

  /**
   * Strikes `note` (0-127) at `options.when` (default now) with `options.velocity` 0..1 (default 1); returns a `MidiToCvNote`: the voice it went to (0-based) and a `cancel()`
   * that retracts it before it starts. The voice is chosen for `when` (see the class), not for the moment of the call.
   * `options.detune` (cents) and `options.expression` (curves in seconds from `when`: `pitch` in cents on top of `detune`, `gain` a multiplier of the velocity,
   * `timbre` 0 to 1) move this note's voice only, for as long as this strike speaks on it (see the class). A `detune` or a point that is not finite, or a point before 0, throws and changes nothing.
   */
  noteOn(
    note: number,
    options?: Readonly<{ velocity?: number; when?: number; channel?: number; detune?: number; expression?: HitExpression }>,
  ): MidiToCvNote {
    const { detune = 0, expression } = options ?? {};
    // before anything changes: a number the parameters refuse would leave the note half written
    if (!Number.isFinite(detune)) throw new RangeError("MidiToCv note needs finite cents for detune.");
    for (const curve of CURVES)
      if (expression?.[curve]?.some(({ time, value }) => !(Number.isFinite(time) && time >= 0 && Number.isFinite(value))))
        throw new RangeError("MidiToCv note needs expression curves of finite points with times from 0.");
    const velocity = Math.min(1, Math.max(0, options?.velocity ?? 1));
    const now = this.now();
    this.schedule.forget(now);
    this.forgetStrikes(now);
    const { strike, rewrites } = this.schedule.on(options?.when ?? now, note, velocity, this.params.glide.value);
    const curves = new Set(CURVES.filter((curve) => expression?.[curve]?.length));
    if (detune !== 0) curves.add("pitch");
    if (curves.size) this.shapes.set(strike.id, { origin: Math.max(strike.time, now), detune, expression: { ...expression }, curves });
    this.write(rewrites);
    const event = withCancel(null, () => this.write(this.schedule.retract(strike)));
    return {
      voice: strike.voice,
      cancel: (time) => {
        // a note that has started is not retracted; one that starts before the cut stays too
        const current = this.now();
        if (strike.time > current && strike.time >= (time ?? current)) event.cancel(time);
      },
      onEnded: (listener) => event.onEnded(listener),
    };
  }

  /**
   * Releases `note` at `when` (default now): the note-on of it that sounds then, given the notes scheduled so far; one scheduled after this call keeps sounding.
   * `since` is when the note-on this release answers started: a voice that began later (the same pitch struck again by another source) keeps sounding.
   * While the sustain pedal is down at `when` the release waits for the pedal.
   */
  noteOff(note: number, when?: number, since?: number): void {
    this.write(this.schedule.off(when ?? this.now(), note, this.params.glide.value, since));
  }

  /** Releases every voice at `when` (default now) and forgets the pedal's held notes. */
  allNotesOff(when?: number): void {
    this.write(this.schedule.allOff(when ?? this.now()));
  }

  private applyBend(when?: number): void {
    this.mono.bend.offset.setValueAtTime(((this.bendNorm * this.params.bend.value) / 12) * this.levels.bend, when ?? this.now());
  }

  /**
   * One raw MIDI message at audio-context time `when`: note on and off, pitch bend (the `bend` output), the mod wheel (controller 1), the two controllers numbered by
   * the `ccA` and `ccB` params, the sustain pedal (64), all sound off (120) and all notes off (123). Other messages are ignored.
   */
  scheduleMidi(data: Uint8Array, when: number): void {
    const status = data[0]! & 0xf0;
    const a = data[1] ?? 0;
    const b = data[2] ?? 0;
    if (status === 0x90 && b > 0) this.noteOn(a, { velocity: b / 127, when, channel: data[0]! & 0x0f });
    else if (status === 0x90 || status === 0x80) this.noteOff(a, when);
    else if (status === 0xe0) {
      this.bendNorm = Math.max(-1, Math.min(1, ((a | (b << 7)) - 8192) / 8192));
      this.applyBend(when);
    } else if (status === 0xb0) {
      const level = b / 127;
      if (a === 1) this.mono.mod.offset.setValueAtTime(level * this.levels.mod, when);
      if (a === Math.round(this.params.ccA.value)) this.mono.ccA.offset.setValueAtTime(level * this.levels.cc, when);
      if (a === Math.round(this.params.ccB.value)) this.mono.ccB.offset.setValueAtTime(level * this.levels.cc, when);
      if (a === 64) this.write(this.schedule.pedal(when, b >= 64));
      if (a === 120 || a === 123) this.allNotesOff(when);
    }
  }

  /** How many voices are live (see `Module.activeVoices`); lowering it releases the voices above the new limit now. */
  override get activeVoices(): number {
    return super.activeVoices;
  }
  override set activeVoices(n: number) {
    super.activeVoices = n;
    this.write(this.schedule.setVoices(this.now(), n));
  }

  /** Stops the sources, releases the jacks and leaves the engine. Safe to call twice. */
  override dispose(): void {
    if (this.gone) return;
    this.gone = true;
    this.stopBend();
    this.stopVoices();
    const lazy = [...this.pitchOffsets, ...this.timbres].filter(Boolean);
    for (const c of [...Object.values(this.per).flat(), ...Object.values(this.mono), ...lazy]) {
      try {
        c.stop();
      } catch {
        /* already stopped */
      }
      c.disconnect();
    }
    for (const m of [...this.merged, ...this.gains]) m.disconnect();
    super.dispose();
  }
}
