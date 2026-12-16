import { cell, defineModule, jack, param, readonlyCell, withCancel } from "@audiorective/core";
import type { CancellableEvent, ModuleOptions, ReadonlyCell } from "@audiorective/core";
import type { Instrument } from "./midi-data";

/** Seconds a stolen or re-struck voice's gate stays low, so an envelope sees a falling and a rising edge (more than one 128-sample render quantum up to 48 kHz). */
const GATE_DIP = 0.004;
/** Seconds the `trig` output stays high on a new note. */
const TRIG_LENGTH = 0.005;

/** The sample value of one unit on each output of a `MidiToCv`; every entry defaults to 1. */
export interface MidiToCvScale {
  /** One octave on `pitch` (default 1). */
  pitch?: number;
  /** A high `gate` (default 1). */
  gate?: number;
  /** A velocity of 1 on `velocity` (default 1). */
  velocity?: number;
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

const Base = defineModule({
  type: "midi-to-cv",
  title: "MIDI to CV",
  description:
    "Turns notes and controllers into control signals: per-voice pitch, gate, velocity and trigger, plus pitch bend, mod wheel and two controllers. Allocates voices (lowest free voice, steals the oldest) and plays as an Instrument.",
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
    bend: jack.controlOut({ label: "Bend", description: "Pitch bend in octaves: the wheel position times the bend range." }),
    mod: jack.controlOut({ label: "Mod", description: "The mod wheel (CC 1), 0 to 1." }),
    ccA: jack.controlOut({ label: "CC A", description: "The controller numbered by the CC A param, 0 to 1." }),
    ccB: jack.controlOut({ label: "CC B", description: "The controller numbered by the CC B param, 0 to 1." }),
  },
  // the outputs are constant sources the class drives from the notes
  build: () => {},
});

type MidiToCvParams = ConstructorParameters<typeof Base>[1] extends ModuleOptions<infer P> | undefined ? P : never;

/** One note on one voice, from its note-on to its note-off (`Infinity` while no note-off is known). The audio automation of a voice is derived from its segments. */
interface Segment {
  voice: number;
  note: number;
  velocity: number;
  start: number;
  end: number;
  /** Call order of the note-on: the oldest is stolen first. */
  tick: number;
  /** The sounding notes this note-on cut short (a steal or a re-strike), each with the end it had: the gate dips for them, and a retraction gives them their end back. */
  closed: Array<{ seg: Segment; end: number }>;
}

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
 * Outputs (jacks): `pitch`, `gate`, `velocity` and `trig` carry one channel per voice (`voices` of the instance); `bend`, `mod`, `ccA` and `ccB` are mono.
 * `pitch` is 1 per octave with 0 at C4 (MIDI note 60) and `velocity` stays where it was after the gate falls; `ccA` and `ccB` follow the controllers numbered by the `ccA` and `ccB` params (default 74 and 71); `gate` is 0 or 1; `velocity` is 0 to 1; `trig` is 1 for 5 ms at every new note; `bend` is the wheel position
 * times the `bend` param (semitones), in octaves; `mod`, `ccA` and `ccB` are 0 to 1. `options.scale` multiplies each, for a rack with another convention.
 *
 * The `voices` param (1 to 16, default 16) is how many of the instance's voices (`options.voices`) are live, changeable while it plays: it sets `activeVoices`, so a rack's patch
 * can state it and a knob can move it; a value above the instance's voices means all of them.
 *
 * Allocation follows the event time (`when`), not the order of the calls: a note goes to the lowest voice whose gate is low at its `when` (a voice in its release tail
 * counts as free), given the notes and note-offs scheduled so far. A note and its note-off may be scheduled together, and a chord scheduled ahead gets one voice per note.
 * When every voice is held at `when` the voice of the oldest note-on is stolen, and its gate drops for about 4 ms so an envelope retriggers. A note already sounding at
 * `when` is struck again on its own voice. A voice that already has a note scheduled after `when` is used only when no other voice is free. Only the first `activeVoices`
 * voices are used. With one active voice the notes stack, last note priority: releasing the top note returns to the one below it, gate held.
 * `noteOn` returns a `MidiToCvNote`: its `cancel()` retracts a note that has not started (see `MidiToCvNote`), so an app that schedules ahead can take back a late edit.
 * The sustain pedal (controller 64, through `scheduleMidi`) holds released notes, in call order; `MidiKeyboard` holds them itself and never sends the controller on.
 */
export class MidiToCv extends Base implements Instrument {
  private readonly levels: Required<MidiToCvScale>;
  private readonly per: Record<"pitch" | "gate" | "velocity" | "trig", ConstantSourceNode[]>;
  private readonly mono: Record<"bend" | "mod" | "ccA" | "ccB", ConstantSourceNode>;
  private readonly merged: ChannelMergerNode[] = [];
  /** The notes of each voice, in start order. A voice's four automated outputs are derived from them. */
  private readonly lanes: Segment[][];
  /** Per voice, the latest audio time an event was scheduled on its outputs. */
  private readonly reach: number[];
  /** The note each voice plays once every scheduled note-on and note-off has happened, -1 for none. */
  private readonly finals: number[];
  private readonly sustained = new Set<number>();
  private pedal = false;
  private tick = 0;
  private bendNorm = 0;
  private readonly notes = cell<readonly number[]>([]);
  private readonly stopBend: () => void;
  private readonly stopVoices: () => void;
  private gone = false;
  /** The note each voice plays once every note-on and note-off scheduled so far has happened, -1 for a free voice. Tracked. */
  readonly voiceNotes: ReadonlyCell<readonly number[]>;

  constructor(context: BaseAudioContext, options?: MidiToCvOptions) {
    super(context, options);
    this.levels = { pitch: 1, gate: 1, velocity: 1, trig: 1, bend: 1, mod: 1, cc: 1, ...options?.scale };
    const make = (n: number) => Array.from({ length: n }, () => new ConstantSourceNode(context, { offset: 0 }));
    this.per = { pitch: make(this.voices), gate: make(this.voices), velocity: make(this.voices), trig: make(this.voices) };
    for (const id of ["pitch", "gate", "velocity", "trig"] as const) {
      const merger = new ChannelMergerNode(context, { numberOfInputs: this.voices });
      this.per[id].forEach((c, v) => {
        c.connect(merger, 0, v);
        c.start();
      });
      merger.connect(this.jacks[id].node);
      this.merged.push(merger);
    }
    const [bend, mod, ccA, ccB] = make(4) as [ConstantSourceNode, ConstantSourceNode, ConstantSourceNode, ConstantSourceNode];
    this.mono = { bend, mod, ccA, ccB };
    for (const id of ["bend", "mod", "ccA", "ccB"] as const) {
      this.mono[id].connect(this.jacks[id].node);
      this.mono[id].start();
    }
    this.lanes = Array.from({ length: this.voices }, () => []);
    this.reach = Array.from({ length: this.voices }, () => -Infinity);
    this.finals = Array.from({ length: this.voices }, () => -1);
    this.notes.value = this.finals.slice();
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

  private publish(): void {
    this.notes.value = this.finals.slice();
  }

  private setPitch(v: number, note: number, t: number, glide: boolean): void {
    const pitch = ((note - 60) / 12) * this.levels.pitch;
    const g = this.params.glide.value;
    if (g > 0 && glide) this.per.pitch[v]!.offset.setTargetAtTime(pitch, t, g / 3);
    else this.per.pitch[v]!.offset.setValueAtTime(pitch, t);
  }

  /**
   * Writes the automation of voice `v` from its notes, for every event at or after `from`: the events already there from `from` on are cancelled first.
   * The gate, trig, pitch and velocity follow from the notes alone, so a note-off, a retraction or a steal is the same replay of the voice.
   */
  private render(v: number, from: number): void {
    const lane = this.lanes[v]!;
    const cancelled = from <= this.reach[v]!;
    if (cancelled) for (const id of ["pitch", "gate", "velocity", "trig"] as const) this.per[id][v]!.offset.cancelScheduledValues(from);
    const gate = this.per.gate[v]!.offset;
    const trig = this.per.trig[v]!.offset;
    let latest = -Infinity;
    const at = (t: number, write: () => void) => {
      if (t < from) return;
      write();
      if (t > latest) latest = t;
    };
    // a note-off comes before a note-on at one time; a note that starts and ends at one time keeps its on first
    const events = lane.flatMap((seg) => [
      { time: seg.start, rank: 1, seg, on: true },
      ...(seg.end === Infinity ? [] : [{ time: seg.end, rank: seg.end > seg.start ? 0 : 2, seg, on: false }]),
    ]);
    events.sort((a, b) => a.time - b.time || a.rank - b.rank || a.seg.tick - b.seg.tick);
    const stack: Segment[] = [];
    for (const { time, seg, on } of events) {
      if (on) {
        const struck = stack.length > 0 || seg.closed.length > 0; // a stolen or re-struck voice: its gate goes low first
        stack.push(seg);
        const t = struck ? time + GATE_DIP : time;
        if (struck) at(time, () => gate.setValueAtTime(0, time));
        at(t, () => this.setPitch(v, seg.note, t, struck));
        at(t, () => this.per.velocity[v]!.offset.setValueAtTime(seg.velocity * this.levels.velocity, t));
        if (seg.end >= t) at(t, () => gate.setValueAtTime(this.levels.gate, t));
        // a trigger on every new note, also when played legato
        at(t, () => trig.setValueAtTime(this.levels.trig, t));
        at(t + TRIG_LENGTH, () => trig.setValueAtTime(0, t + TRIG_LENGTH));
        continue;
      }
      const i = stack.indexOf(seg);
      if (i < 0) continue;
      stack.splice(i, 1);
      if (stack.length === 0)
        at(time, () => gate.setValueAtTime(0, time)); // pitch and velocity stay where they were, as on hardware
      else if (i === stack.length) at(time, () => this.setPitch(v, stack[stack.length - 1]!.note, time, true)); // the top note ended: back to the one below it
    }
    this.reach[v] = Math.max(cancelled ? from - 1e-9 : this.reach[v]!, latest);
    this.finals[v] = stack.length ? stack[stack.length - 1]!.note : -1;
  }

  /** The note sounding on voice `v` at `t`: the latest to start by then, if it has not ended. */
  private liveAt(v: number, t: number): Segment | undefined {
    let live: Segment | undefined;
    for (const seg of this.lanes[v]!) if (seg.start <= t) live = seg;
    return live && live.end > t ? live : undefined;
  }

  /**
   * Strikes `note` (0-127) at `options.when` (default now) with `options.velocity` 0..1 (default 1); returns a `MidiToCvNote`: the voice it went to (0-based) and a `cancel()`
   * that retracts it before it starts. The voice is chosen for `when` (see the class), not for the moment of the call.
   */
  noteOn(note: number, options?: Readonly<{ velocity?: number; when?: number; channel?: number }>): MidiToCvNote {
    const t0 = options?.when ?? this.now();
    const velocity = Math.min(1, Math.max(0, options?.velocity ?? 1));
    const n = this.activeVoices;
    this.sustained.delete(note);
    const seg: Segment = { voice: 0, note, velocity, start: t0, end: Infinity, tick: ++this.tick, closed: [] };
    let v = 0;
    if (n > 1) {
      let same = -1;
      let quiet = -1; // free at `when` with no note scheduled after it
      let free = -1;
      let oldest = -1;
      for (let k = 0; k < n; k++) {
        const live = this.liveAt(k, t0);
        if (live) {
          if (same < 0 && live.note === note) same = k;
          if (oldest < 0 || live.tick < this.liveAt(oldest, t0)!.tick) oldest = k;
        } else {
          if (quiet < 0 && !this.lanes[k]!.some((s) => s.start > t0)) quiet = k;
          if (free < 0) free = k;
        }
      }
      v = same >= 0 ? same : quiet >= 0 ? quiet : free >= 0 ? free : oldest;
      const live = this.liveAt(v, t0);
      if (live) {
        seg.closed.push({ seg: live, end: live.end });
        live.end = t0;
      }
    } else {
      // one voice: notes stack; only the same note struck again takes the place of the first
      for (const s of this.lanes[0]!) {
        if (s.note === note && s.start <= t0 && s.end > t0) {
          seg.closed.push({ seg: s, end: s.end });
          s.end = t0;
        }
      }
    }
    seg.voice = v;
    const lane = this.lanes[v]!;
    const now = this.now();
    for (let i = lane.length - 1; i >= 0; i--) if (lane[i]!.end < now - 1) lane.splice(i, 1); // long over: the gate has been low for a second
    const next = lane.find((s) => s.start > t0);
    if (next && n > 1) seg.end = next.start; // out of order: the note may not run into one scheduled after it
    lane.splice(next ? lane.indexOf(next) : lane.length, 0, seg);
    this.render(v, t0);
    this.publish();
    const event = withCancel(null, () => this.retract(seg));
    return {
      voice: v,
      cancel: (time) => {
        // a note that has started is not retracted; one that starts before the cut stays too
        const current = this.now();
        if (seg.start > current && seg.start >= (time ?? current)) event.cancel(time);
      },
      onEnded: (listener) => event.onEnded(listener),
    };
  }

  private retract(seg: Segment): void {
    const lane = this.lanes[seg.voice]!;
    const i = lane.indexOf(seg);
    if (i < 0) return;
    lane.splice(i, 1);
    for (const { seg: cut, end } of seg.closed) if (cut.end === seg.start) cut.end = end;
    for (const other of lane) other.closed = other.closed.filter((c) => c.seg !== seg);
    this.render(seg.voice, seg.start);
    this.publish();
  }

  /**
   * Releases `note` at `when` (default now). `since` is when the note-on this release answers started: a voice that began later (the same pitch struck again by
   * another source) keeps sounding. While the sustain pedal is down the release waits for the pedal.
   */
  noteOff(note: number, when?: number, since?: number): void {
    const t = when ?? this.now();
    if (this.pedal) {
      this.sustained.add(note);
      return;
    }
    this.release(note, t, since);
  }

  private release(note: number, t: number, since?: number): void {
    let changed = false;
    this.lanes.forEach((lane, v) => {
      let hit = false;
      for (const seg of lane) {
        if (seg.note === note && seg.start <= t && seg.end > t && (since === undefined || seg.start <= since + 1e-6)) {
          seg.end = t;
          hit = true;
        }
      }
      if (hit) {
        this.render(v, t);
        changed = true;
      }
    });
    if (changed) this.publish();
  }

  /** Releases every voice at `when` (default now) and forgets the pedal's held notes. */
  allNotesOff(when?: number): void {
    const t = when ?? this.now();
    this.sustained.clear();
    this.lanes.forEach((lane, v) => {
      let hit = false;
      for (const seg of lane) {
        if (seg.start <= t && seg.end > t) {
          seg.end = t;
          hit = true;
        }
      }
      if (hit) this.render(v, t);
    });
    this.publish();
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
      if (a === 64) {
        this.pedal = b >= 64;
        if (!this.pedal) {
          for (const note of [...this.sustained]) this.release(note, when);
          this.sustained.clear();
        }
      }
      if (a === 120 || a === 123) this.allNotesOff(when);
    }
  }

  /** How many voices are live (see `Module.activeVoices`); lowering it releases the voices above the new limit now. */
  override get activeVoices(): number {
    return super.activeVoices;
  }
  override set activeVoices(n: number) {
    super.activeVoices = n;
    const t = this.now();
    let changed = false;
    this.lanes.forEach((lane, v) => {
      if (v < n) return;
      let hit = false;
      for (let i = lane.length - 1; i >= 0; i--) {
        const seg = lane[i]!;
        if (seg.start > t)
          lane.splice(i, 1); // not started: it never will
        else if (seg.end > t) seg.end = t;
        else continue;
        hit = true;
      }
      if (hit) {
        this.render(v, t);
        changed = true;
      }
    });
    if (changed) this.publish();
  }

  /** Stops the sources, releases the jacks and leaves the engine. Safe to call twice. */
  override dispose(): void {
    if (this.gone) return;
    this.gone = true;
    this.stopBend();
    this.stopVoices();
    for (const c of [...Object.values(this.per).flat(), ...Object.values(this.mono)]) {
      try {
        c.stop();
      } catch {
        /* already stopped */
      }
      c.disconnect();
    }
    for (const m of this.merged) m.disconnect();
    super.dispose();
  }
}
