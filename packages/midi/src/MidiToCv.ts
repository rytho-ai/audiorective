import { cell, defineModule, jack, param, readonlyCell, withCancel } from "@audiorective/core";
import type { CancellableEvent, ModuleOptions, ReadonlyCell } from "@audiorective/core";
import { KeySchedule, type Rewrite } from "./KeySchedule";
import type { Instrument } from "./midi-data";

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
 * When every voice is held at `when` the voice struck longest ago is stolen, and its gate drops for about 4 ms so an envelope retriggers. A note already sounding at
 * `when` is struck again on its own voice. A voice that already has a note scheduled after `when` is used only when no other voice is free; the later note then steals it. A note keeps the voice it
 * was given, whatever is scheduled afterwards. Only the first `activeVoices` voices are used. With one active voice the notes stack, last note priority: releasing the top note returns to
 * the one below it, gate held.
 * `noteOn` returns a `MidiToCvNote`: its `cancel()` retracts a note that has not started (see `MidiToCvNote`), so an app that schedules ahead can take back a late edit.
 * The sustain pedal (controller 64, through `scheduleMidi`) holds the notes released while it is down, by event time; `MidiKeyboard` holds them itself and never sends the controller on.
 */
export class MidiToCv extends Base implements Instrument {
  private readonly levels: Required<MidiToCvScale>;
  private readonly per: Record<"pitch" | "gate" | "velocity" | "trig", ConstantSourceNode[]>;
  private readonly mono: Record<"bend" | "mod" | "ccA" | "ccB", ConstantSourceNode>;
  private readonly merged: ChannelMergerNode[] = [];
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

  /** Writes what the schedule changed. */
  private write(rewrites: readonly Rewrite[]): void {
    for (const { voice, output, from, changes } of rewrites) {
      const { offset } = this.per[output][voice]!;
      offset.cancelScheduledValues(from);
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
   */
  noteOn(note: number, options?: Readonly<{ velocity?: number; when?: number; channel?: number }>): MidiToCvNote {
    const velocity = Math.min(1, Math.max(0, options?.velocity ?? 1));
    const now = this.now();
    this.schedule.forget(now);
    const { strike, rewrites } = this.schedule.on(options?.when ?? now, note, velocity, this.params.glide.value);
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
