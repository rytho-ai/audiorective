import { MidiKeyboard } from "@audiorective/midi/web";
import type { RackEngine } from "../engine/rack-engine";
import { MidiCvModule } from "../engine/modules";
import type { PatchStore } from "../patch/patch";
import { fromNormalized } from "@audiorective/core";
import { SPECS } from "../modules/specs";

/**
 * Everything that plays the rack: the computer keyboard, the on-screen keys and Web MIDI. One `MidiKeyboard` from `@audiorective/midi/web`
 * decodes notes, the sustain pedal and (re-emitted) every other message; its instrument is the first MIDI·CV in the rack, which allocates voices.
 * Pitch bend and CC messages are read from the same events: bend and mod wheel go to MIDI·CV's Bend and Mod jacks, CC A and CC B follow their
 * chosen controller numbers, and MIDI learn binds any other controller to a knob through the `setMidiBinding` command.
 */
export class Player {
  /** lowest key of the strip is C{octave}: 3 means C3 = MIDI 48 */
  octave = 3;
  /** MIDI velocity of computer and on-screen keys, 1..127 */
  velocity = 100;
  keyboard: MidiKeyboard | null = null;
  private readonly listeners = new Set<() => void>();
  private stops: Array<() => void> = [];
  /** the knob waiting for a controller to move (MIDI learn) */
  learning: { module: string; param: string; bind: boolean } | null = null;
  private learnDone: ((cc: { cc: number; channel: number } | null) => void) | null = null;

  constructor(
    private readonly engine: RackEngine,
    private readonly store: PatchStore,
  ) {}

  /** the first MIDI·CV: the one that hears the keys */
  target(): MidiCvModule | undefined {
    for (const id of this.store.patch.modules.filter((m) => m.type === "midicv").map((m) => m.id)) {
      const m = this.engine.modules.get(id);
      if (m instanceof MidiCvModule) return m;
    }
    return undefined;
  }
  onChange(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }
  private changed() {
    for (const l of this.listeners) l();
  }

  /**
   * (Re)open the keyboard. `access` is a MIDIAccess you hold (a synthetic one in the tests), `null` for computer and on-screen keys only (no prompt),
   * `undefined` to ask the browser for Web MIDI, which needs a click and may be refused (the keys then stay on-screen only).
   */
  async open(access?: MIDIAccess | null): Promise<void> {
    this.close();
    let kb: MidiKeyboard;
    try {
      kb = await MidiKeyboard.open(this.engine.ctx, { instrument: this.instrument, access });
    } catch (e) {
      this.error = e instanceof Error ? e.message : String(e);
      kb = await MidiKeyboard.open(this.engine.ctx, { instrument: this.instrument, access: null });
    }
    this.keyboard = kb;
    const onMsg = (e: Event) => this.onMessage((e as unknown as { data: Uint8Array }).data);
    kb.addEventListener("midimessage", onMsg);
    this.stops = [
      () => kb.removeEventListener("midimessage", onMsg),
      kb.inputs.subscribe(() => this.changed()),
      kb.held.subscribe(() => this.changed()),
    ];
    this.changed();
  }
  /** the reason Web MIDI was not opened, if it was refused */
  error: string | null = null;
  close() {
    for (const s of this.stops) s();
    this.stops = [];
    this.keyboard?.dispose();
    this.keyboard = null;
  }
  /** connected input names */
  get inputs(): string[] {
    return (this.keyboard?.inputs.value ?? []).map((i) => i.name ?? i.id);
  }
  get held(): readonly number[] {
    return this.keyboard?.held.value ?? [];
  }

  private readonly instrument = {
    noteOn: (note: number, o?: { velocity?: number; when?: number }) => {
      this.target()?.noteOn(note, o);
    },
    noteOff: (note: number, when?: number) => {
      this.target()?.noteOff(note, when);
    },
  };

  /** the note a strip key plays: `semi` is its offset from the lowest key */
  noteOf(semi: number): number {
    return (this.octave + 1) * 12 + semi;
  }
  press(note: number) {
    this.keyboard?.press(note, { velocity: this.velocity / 127 });
  }
  release(note: number) {
    this.keyboard?.release(note);
  }
  setOctave(o: number) {
    this.octave = Math.max(0, Math.min(7, o));
    this.changed();
  }
  setVelocity(v: number) {
    this.velocity = Math.max(1, Math.min(127, Math.round(v)));
    this.changed();
  }

  /* ---------- controllers ---------- */
  /** MIDI learn: the next controller that moves is bound to this knob. Resolves with its number, or null when cancelled. */
  learn(module: string, param: string, bind = true): Promise<{ cc: number; channel: number } | null> {
    this.cancelLearn();
    this.learning = { module, param, bind };
    this.changed();
    return new Promise((res) => (this.learnDone = res));
  }
  cancelLearn() {
    const d = this.learnDone;
    this.learnDone = null;
    this.learning = null;
    d?.(null);
    this.changed();
  }
  private onMessage(data: Uint8Array) {
    const [status = 0, d1 = 0, d2 = 0] = data;
    const kind = status & 0xf0,
      channel = status & 0x0f;
    const mc = this.target();
    if (kind === 0xe0) {
      mc?.scheduleMidi(data, this.engine.ctx.currentTime);
      return;
    }
    if (kind !== 0xb0) return;
    if (this.learning && d1 !== 64) {
      // a controller moved while a knob waits: bind it (the sustain pedal, CC 64, is the keyboard's own)
      const { module, param, bind } = this.learning;
      const binding = { cc: d1, channel };
      // `bind` false: the caller only wants the number (the CC A and CC B jacks take a controller number, not a knob binding)
      if (bind) this.store.dispatch({ type: "setMidiBinding", module, param, binding });
      const done = this.learnDone;
      this.learnDone = null;
      this.learning = null;
      done?.(binding);
      this.changed();
      return;
    }
    // the mod wheel and the two chosen controllers (the sustain pedal is the keyboard's own and never goes on)
    if (d1 !== 64) mc?.scheduleMidi(data, this.engine.ctx.currentTime);
    for (const b of this.store.patch.midiMap ?? []) {
      if (b.cc !== d1 || (b.channel >= 0 && b.channel !== channel)) continue;
      const m = this.store.module(b.module);
      const def = m && SPECS[m.type].params.find((p) => p.id === b.param);
      if (!m || !def) continue;
      const v = fromNormalized(def, d2 / 127);
      if (v !== this.store.value(b.module, b.param)) this.store.dispatch({ type: "setValue", module: b.module, param: b.param, value: v });
    }
  }
}
