import { cell, type Voice } from "@audiorective/core";
import type { Slab } from "./engine";
import { sliceStem } from "./material";
import { peaks128 } from "./peaks";
import { BANKS, padId, type BankLetter, type Pad, type PadMode } from "./types";

type Hit = { voice: Voice; when: number; offset: number; duration: number; loop: boolean; rate: number; reverse: boolean; bufDur: number };

const reversedOf = new WeakMap<AudioBuffer, AudioBuffer>();
/** The reverse recipe from the core docs, cached per buffer (a REVERSE pad plays this copy). */
export function reversed(buffer: AudioBuffer): AudioBuffer {
  let r = reversedOf.get(buffer);
  if (!r) {
    r = new AudioBuffer({ length: buffer.length, numberOfChannels: buffer.numberOfChannels, sampleRate: buffer.sampleRate });
    for (let c = 0; c < buffer.numberOfChannels; c++) r.copyToChannel(buffer.getChannelData(c).slice().reverse(), c);
    reversedOf.set(buffer, r);
  }
  return r;
}

/** Pad state and the playing rules: modes, velocity, the 16-level mode, mute groups. The sound itself is the engine's PadBank. */
export class Performer {
  readonly pads: Pad[];
  readonly bank = cell<BankLetter>("A");
  readonly sel = cell(1); // selected pad number 1..16 in the current bank
  readonly level16 = cell(false);
  readonly screen = cell<"top" | "wave" | "fx" | "bus" | "step" | "chain" | "skip" | "rec" | "menu">("top");
  readonly rev = cell(0); // bumped on every pad edit, for the screens
  /** each pad's factory sound (the synthesised hit or its decoded stem slice; null while the stem decodes) */
  readonly factory = new Map<number, AudioBuffer | null>();
  private levelPad: Pad | null = null;
  private readonly held = new Map<number, Voice>(); // physical key (1..16) -> voice a release stops
  private readonly latched = new Map<number, Voice>(); // pad index -> latched loop voice
  private readonly hits = new Map<number, Hit>(); // pad index -> last hit, for the playhead
  /** the last press: wall clock, context time at the press and the voice's `when` (the onset measurements read this) */
  lastPress: { wall: number; ctxTime: number; when: number; pad: string; velocity: number } | null = null;

  lastRelease: { ctxTime: number } | null = null;

  constructor(private readonly gb: Slab) {
    this.pads = BANKS.flatMap((bank, bi) =>
      gb.seeds[bi]!.map((s, i): Pad => {
        return {
          id: padId(bank, i + 1),
          index: bi * 16 + i,
          bank,
          n: i + 1,
          name: s.name,
          buffer: s.buffer,
          peaks: s.buffer ? peaks128(s.buffer) : new Array(128).fill(0),
          mode: s.mode,
          latch: s.latch,
          reverse: false,
          muteGroup: 0,
          kitGroup: s.group,
          gain: 0.8,
          pitch: 0,
          start: 0,
          end: 1,
          custom: false,
        };
      }),
    );
    for (const p of this.pads) this.factory.set(p.index, p.buffer);
  }

  get current(): Pad {
    return this.pads[BANKS.indexOf(this.bank.value) * 16 + this.sel.value - 1]!;
  }
  padById(id: string): Pad | undefined {
    const [b, n] = id.split("-");
    return this.pads[BANKS.indexOf(b as BankLetter) * 16 + Number(n) - 1];
  }
  pad(bank: BankLetter, n: number): Pad {
    return this.pads[BANKS.indexOf(bank) * 16 + n - 1]!;
  }
  private bump() {
    this.rev.value++;
  }

  /** A stem finished decoding: give every pad that wants it its slice. */
  fill(stem: string, buffer: AudioBuffer) {
    BANKS.forEach((_, bi) =>
      this.gb.seeds[bi]!.forEach((s, i) => {
        if (s.src?.stem !== stem) return;
        const p = this.pads[bi * 16 + i]!;
        const slice = sliceStem(buffer, s.src.at, s.src.len);
        this.factory.set(p.index, slice);
        if (p.custom) return; // a saved or captured sound is on this pad: the stem is only its factory fallback
        p.buffer = slice;
        p.peaks = peaks128(p.buffer);
        this.gb.bank.assign(p.id, this.sound(p));
      }),
    );
    this.bump();
  }

  // ---- sound ----
  private sound(p: Pad): AudioBuffer {
    return p.reverse ? reversed(p.buffer!) : p.buffer!;
  }
  /** Where in the (possibly reversed) buffer a hit plays, in seconds. */
  region(p: Pad) {
    const dur = p.buffer!.length / p.buffer!.sampleRate;
    return { offset: (p.reverse ? 1 - p.end : p.start) * dur, duration: (p.end - p.start) * dur, bufDur: dur };
  }

  // ---- playing ----
  /** A pad key went down. Returns the voice it started (null when a latch stopped one, or the pad is empty). */
  press(key: number, velocity: number): Voice | null {
    const pad = this.level16.value ? (this.levelPad ?? this.current) : this.pad(this.bank.value, key);
    if (!this.level16.value) {
      this.sel.value = key;
      this.levelPad = pad;
    }
    const v = this.level16.value ? key / 16 : velocity;
    return this.play(pad, v, key);
  }

  play(pad: Pad, velocity: number, key = 0): Voice | null {
    if (!pad.buffer) return null;
    const ctx = this.gb.core.context;
    const wall = performance.now();
    const ctxTime = ctx.currentTime;
    const { offset, duration, bufDur } = this.region(pad);
    const loop = pad.mode === "loop";
    if (loop && pad.latch) {
      const on = this.latched.get(pad.index);
      if (on?.playing.value) {
        on.stop();
        this.latched.delete(pad.index);
        this.bump();
        return null;
      }
    }
    const vel = velocity * pad.gain;
    const voice = this.gb.bank.trigger(
      pad.id,
      loop
        ? { velocity: vel, pitch: pad.pitch, offset, loop: true, loopStart: offset, loopEnd: offset + duration }
        : { velocity: vel, pitch: pad.pitch, offset, duration },
    );
    if (!voice) return null;
    this.lastPress = { wall, ctxTime, when: voice.when, pad: pad.id, velocity: vel };
    this.hits.set(pad.index, { voice, when: voice.when, offset, duration, loop, rate: 2 ** (pad.pitch / 12), reverse: pad.reverse, bufDur });
    if (loop && pad.latch) this.latched.set(pad.index, voice);
    else if (pad.mode !== "oneshot" && key) this.held.set(key, voice);
    return voice;
  }

  /**
   * A hit from a pattern: the pad's region at `when`, never held by a key. A GATE or LOOP pad sounds for one step (a looping pad repeats its region
   * for that long), a ONE-SHOT plays its region out.
   */
  playSeq(pad: Pad, velocity: number, when: number, stepSec: number): Voice | null {
    if (!pad.buffer) return null;
    const { offset, duration } = this.region(pad);
    const vel = velocity * pad.gain;
    const o = { velocity: vel, pitch: pad.pitch, offset, when };
    if (pad.mode === "loop")
      return this.gb.bank.trigger(pad.id, { ...o, loop: true, loopStart: offset, loopEnd: offset + duration, duration: stepSec });
    return this.gb.bank.trigger(pad.id, { ...o, duration: pad.mode === "gate" ? Math.min(duration, stepSec) : duration });
  }

  /** A pad key came up: GATE and unlatched LOOP pads stop. */
  release(key: number) {
    const v = this.held.get(key);
    if (!v) return;
    this.lastRelease = { ctxTime: this.gb.core.context.currentTime };
    v.stop();
    this.held.delete(key);
  }

  stopAll() {
    this.gb.bank.stopAll();
    this.held.clear();
    this.latched.clear();
  }

  isPlaying(pad: Pad): boolean {
    return this.gb.bank.cells.playing.value.includes(pad.id);
  }

  /** 0..1 along the pad's buffer (forward orientation) for the wave screen's playhead, or null when it is silent. */
  playhead(pad: Pad): number | null {
    const h = this.hits.get(pad.index);
    if (!h || !h.voice.playing.value) return null;
    const t = this.gb.core.perceivedTime - h.when;
    if (t < 0) return null;
    let p = t * h.rate;
    if (h.loop) p %= h.duration;
    else if (p > h.duration) return null;
    const pos = h.offset + p;
    return (h.reverse ? h.bufDur - pos : pos) / h.bufDur;
  }

  // ---- bank and 16-level ----
  setBank(b: BankLetter) {
    this.bank.value = b;
    this.bump();
  }
  toggleLevel16() {
    this.level16.value = !this.level16.value;
    this.levelPad = this.current;
  }

  // ---- pad edits (act on the selected pad) ----
  setMode(p: Pad, m: PadMode) {
    p.mode = p.mode === m ? "oneshot" : m;
    if (p.mode !== "loop") p.latch = false;
    this.bump();
  }
  toggleLatch(p: Pad) {
    p.latch = !p.latch;
    if (p.latch) p.mode = "loop";
    this.bump();
  }
  toggleReverse(p: Pad) {
    p.reverse = !p.reverse;
    if (p.buffer) this.gb.bank.assign(p.id, this.sound(p));
    this.bump();
  }
  setMuteGroup(p: Pad, g: number) {
    p.muteGroup = g;
    this.gb.bank.configure(p.id, { group: g > 0 ? `mg${g}` : p.kitGroup });
    this.bump();
  }
  /** Put a new sound on a pad (a take or a slice): region reset, a latched loop playing there stopped. */
  load(p: Pad, buffer: AudioBuffer, name: string, mode: PadMode = "oneshot", latch = false) {
    this.latched.get(p.index)?.stop();
    this.latched.delete(p.index);
    Object.assign(p, { buffer, name, peaks: peaks128(buffer), start: 0, end: 1, mode, latch, custom: true });
    this.gb.bank.assign(p.id, this.sound(p));
    this.bump();
  }
  /**
   * Put a pad into a saved state (project load, or the offline render copying the live pads): flags and levels, and the sound (`buffer`, or the factory
   * one when undefined). Nothing is played; a latched loop on the pad stops.
   */
  restore(p: Pad, d: Omit<Pad, "id" | "index" | "bank" | "n" | "buffer" | "peaks" | "kitGroup">, buffer: AudioBuffer | null | undefined) {
    this.latched.get(p.index)?.stop();
    this.latched.delete(p.index);
    const before = p.buffer;
    const was = p.reverse;
    const mg = p.muteGroup;
    Object.assign(p, d);
    p.buffer = buffer === undefined ? (this.factory.get(p.index) ?? null) : buffer;
    if (p.buffer !== before) p.peaks = p.buffer ? peaks128(p.buffer) : new Array(128).fill(0);
    if (p.buffer && (p.buffer !== before || p.reverse !== was)) this.gb.bank.assign(p.id, this.sound(p));
    if (p.muteGroup !== mg) this.gb.bank.configure(p.id, { group: p.muteGroup > 0 ? `mg${p.muteGroup}` : p.kitGroup });
    this.bump();
  }
  setRegion(p: Pad, start: number, end: number) {
    const gap = 0.002;
    p.start = Math.min(Math.max(0, start), 1 - gap);
    p.end = Math.max(Math.min(1, end), p.start + gap);
    this.bump();
  }
  setGain(p: Pad, g: number) {
    p.gain = g;
    this.bump();
  }
  setPitch(p: Pad, semitones: number) {
    p.pitch = semitones;
    this.bump();
  }
}
