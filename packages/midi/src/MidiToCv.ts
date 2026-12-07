import { cell, defineModule, jack, param, readonlyCell } from "@audiorective/core";
import type { ModuleOptions, ReadonlyCell } from "@audiorective/core";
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

interface VoiceState {
  note: number;
  gated: boolean;
  age: number;
  /** Audio time of the note-on this voice is playing (for a release that answers an earlier note-on). */
  start: number;
}

/**
 * A module that plays notes into control signals and is an `Instrument`: `MidiKeyboard`, a `MidiClip` or a DAW track can play into it.
 *
 * Outputs (jacks): `pitch`, `gate`, `velocity` and `trig` carry one channel per voice (`voices` of the instance); `bend`, `mod`, `ccA` and `ccB` are mono.
 * `pitch` is 1 per octave with 0 at C4 (MIDI note 60); `gate` is 0 or 1; `velocity` is 0 to 1; `trig` is 1 for 5 ms at every new note; `bend` is the wheel position
 * times the `bend` param (semitones), in octaves; `mod`, `ccA` and `ccB` are 0 to 1. `options.scale` multiplies each, for a rack with another convention.
 *
 * The `voices` param (1 to 16, default 16) is how many of the instance's voices (`options.voices`) are live, changeable while it plays: it sets `activeVoices`, so a rack's patch
 * can state it and a knob can move it; a value above the instance's voices means all of them.
 *
 * Allocation: a note goes to the lowest voice whose gate is low (a voice in its release tail counts as free); when every voice is held the voice of the oldest
 * note-on is stolen, and its gate drops for about 4 ms so an envelope retriggers. A note already sounding is struck again on its own voice. Only the first
 * `activeVoices` voices are used. With one active voice the notes stack, last note priority: releasing the top note returns to the one below it, gate held.
 * The sustain pedal (controller 64, through `scheduleMidi`) holds released notes; `MidiKeyboard` holds them itself and never sends the controller on.
 */
export class MidiToCv extends Base implements Instrument {
  private readonly levels: Required<MidiToCvScale>;
  private readonly per: Record<"pitch" | "gate" | "velocity" | "trig", ConstantSourceNode[]>;
  private readonly mono: Record<"bend" | "mod" | "ccA" | "ccB", ConstantSourceNode>;
  private readonly merged: ChannelMergerNode[] = [];
  private readonly alloc: VoiceState[];
  private readonly stack: number[] = [];
  private readonly sustained = new Set<number>();
  private pedal = false;
  private tick = 0;
  private bendNorm = 0;
  private readonly notes = cell<readonly number[]>([]);
  private readonly stopBend: () => void;
  private readonly stopVoices: () => void;
  private gone = false;
  /** The note each voice is playing while its gate is high, -1 for a free voice. Tracked. */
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
    this.alloc = Array.from({ length: this.voices }, () => ({ note: -1, gated: false, age: 0, start: 0 }));
    this.notes.value = this.alloc.map(() => -1);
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
    this.notes.value = this.alloc.map((s) => (s.gated ? s.note : -1));
  }

  private setPitch(v: number, note: number, t: number, glide: boolean): void {
    const pitch = ((note - 60) / 12) * this.levels.pitch;
    const g = this.params.glide.value;
    if (g > 0 && glide) this.per.pitch[v]!.offset.setTargetAtTime(pitch, t, g / 3);
    else this.per.pitch[v]!.offset.setValueAtTime(pitch, t);
  }

  /** Strikes `note` (0-127) on a voice at `options.when` (default now) with `options.velocity` 0..1 (default 1); returns the voice it went to (0-based). */
  noteOn(note: number, options?: Readonly<{ velocity?: number; when?: number; channel?: number }>): number {
    const t0 = options?.when ?? this.now();
    const velocity = Math.min(1, Math.max(0, options?.velocity ?? 1));
    const n = this.activeVoices;
    this.sustained.delete(note);
    let v = this.alloc.findIndex((x, k) => k < n && x.gated && x.note === note);
    if (v < 0) v = this.alloc.findIndex((x, k) => k < n && !x.gated);
    if (v < 0) {
      v = 0;
      for (let k = 1; k < n; k++) if (this.alloc[k]!.age < this.alloc[v]!.age) v = k;
    }
    const st = this.alloc[v]!;
    const struck = st.gated; // a stolen or re-struck voice: its gate goes low first
    const t = struck ? t0 + GATE_DIP : t0;
    if (n === 1) {
      const i = this.stack.indexOf(note);
      if (i >= 0) this.stack.splice(i, 1);
      this.stack.push(note);
    }
    this.setPitch(v, note, t, struck);
    this.per.velocity[v]!.offset.setValueAtTime(velocity * this.levels.velocity, t);
    const gate = this.per.gate[v]!.offset;
    if (struck) gate.setValueAtTime(0, t0);
    gate.setValueAtTime(this.levels.gate, t);
    // a trigger on every new note, also when played legato
    this.per.trig[v]!.offset.setValueAtTime(this.levels.trig, t);
    this.per.trig[v]!.offset.setValueAtTime(0, t + TRIG_LENGTH);
    st.note = note;
    st.gated = true;
    st.age = ++this.tick;
    st.start = t0;
    this.publish();
    return v;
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
    if (this.activeVoices === 1) {
      const st = this.alloc[0]!;
      const i = this.stack.indexOf(note);
      if (i < 0 || (since !== undefined && st.note === note && st.start > since + 1e-6)) return;
      this.stack.splice(i, 1);
      if (this.stack.length > 0) {
        if (st.note === note) {
          st.note = this.stack[this.stack.length - 1]!;
          this.setPitch(0, st.note, t, true);
          this.publish();
        }
        return;
      }
      this.per.gate[0]!.offset.setValueAtTime(0, t); // pitch and velocity stay where they were, as on hardware
      st.gated = false;
      this.publish();
      return;
    }
    this.alloc.forEach((st, v) => {
      if (st.gated && st.note === note && (since === undefined || st.start <= since + 1e-6)) {
        this.per.gate[v]!.offset.setValueAtTime(0, t);
        st.gated = false;
      }
    });
    this.publish();
  }

  /** Releases every voice at `when` (default now) and forgets the pedal's held notes. */
  allNotesOff(when?: number): void {
    const t = when ?? this.now();
    this.stack.length = 0;
    this.sustained.clear();
    this.alloc.forEach((st, v) => {
      if (st.gated) this.per.gate[v]!.offset.setValueAtTime(0, t);
      st.gated = false;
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
    this.alloc.forEach((st, v) => {
      if (v >= n && st.gated) {
        this.per.gate[v]!.offset.setValueAtTime(0, t);
        st.gated = false;
        changed = true;
      }
    });
    if (n > 1) this.stack.length = 0;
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
