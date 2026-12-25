// A stand-in for MidiToCv that holds no rules: it keeps what was asked, in order of time, and plays the shared rules over all of it at every change. Only for the probe: the list is never shortened.
import { withCancel } from "@audiorective/core";
import { MidiToCv as Real } from "../../packages/midi/src/MidiToCv";
import { SIZE, make } from "./rules.mjs";
const R = make();
interface Ask {
  t: number;
  rank: number;
  id: number;
  kind: "on" | "off" | "all" | "pedal" | "live";
  a: number;
  b: number;
  glide: number;
  gone?: boolean;
  voice?: number;
}
interface Out {
  t: number;
  kind: "pitch" | "slide" | "gate" | "velocity" | "trig";
  v: number;
  x: number;
  g: number;
}
export class MidiToCv extends Real {
  private asks: Ask[] = [];
  private ids = 0;
  private outs: Out[] = [];
  private get self() {
    return this as never as {
      per: Record<string, ConstantSourceNode[]>;
      levels: Record<string, number>;
      finals: number[];
      notes: { value: readonly number[] };
      bendNorm: number;
      applyBend(t: number): void;
      mono: Record<string, ConstantSourceNode>;
    };
  }
  private ask(kind: Ask["kind"], t: number, a = 0, b = 0): Ask {
    const x: Ask = {
      t,
      rank:
        kind === "on"
          ? 1
          : kind === "live" || (this.asks ?? []).some((y) => y.kind === "on" && !y.gone && y.t === t && (kind !== "off" || y.a === a))
            ? 2
            : 0,
      id: ++this.ids,
      kind,
      a,
      b,
      glide: this.params.glide.value,
    };
    (this.asks ??= []).push(x);
    this.replay(t);
    return x;
  }
  private replay(from: number) {
    const m = new Float64Array(SIZE),
      rate = this.context.sampleRate,
      outs: Out[] = [];
    const live = Math.max(1, Math.min(this.voices, Math.round(this.asks.find((x) => x.kind === "live") ? this.voices : this.activeVoices)));
    R.start(m, live, rate);
    const at = (v: number, k: number) => m[v * R.F + k]!;
    let was = Array.from({ length: 16 }, () => [0, 0, 0, -1, 0, 0]);
    const look = (t: number, glide: number) => {
      for (let v = 0; v < this.voices; v++) {
        const now = [at(v, R.GOAL), at(v, R.GATE), at(v, R.VEL), at(v, R.TRIG), at(v, R.PULL), at(v, 2)],
          w = was[v]!;
        if (now[0] !== w[0]) outs.push({ t, kind: now[4]! > 0 ? "slide" : "pitch", v, x: now[0]!, g: glide });
        if (now[1] !== w[1]) outs.push({ t, kind: "gate", v, x: now[1]!, g: 0 });
        if (now[2] !== w[2]) outs.push({ t, kind: "velocity", v, x: now[2]!, g: 0 });
        if (now[3] !== w[3]) outs.push({ t, kind: "trig", v, x: now[3]! >= 0 ? 1 : 0, g: 0 });
        was[v] = now;
      }
    };
    let glide = 0;
    const until = (t: number) => {
      for (;;) {
        let next = Infinity;
        for (let v = 0; v < 16; v++) for (const k of [R.DUE, R.TRIG]) if (at(v, k) >= 0) next = Math.min(next, at(v, k));
        if (next === Infinity || next > t * rate) return;
        for (let v = 0; v < 16; v++) R.settle(m, v, next);
        look(next / rate, glide);
      }
    };
    for (const x of [...this.asks].filter((x) => !x.gone).sort((a, b) => a.t - b.t || a.rank - b.rank || a.id - b.id)) {
      until(x.t);
      m[R.GLIDE] = glide = x.glide;
      const t = x.t * rate;
      if (x.kind === "on") x.voice = R.noteOn(m, x.a, x.b, t);
      else if (x.kind === "off") R.noteOff(m, x.a, x.b < 0 ? -1 : x.b * rate);
      else if (x.kind === "pedal") R.pedal(m, x.a);
      else if (x.kind === "all") R.allOff(m);
      else {
        for (let v = x.a; v < 16; v++) if (at(v, R.HELD) > 0) R.drop(m, v);
        m[R.VOICES] = x.a;
      }
      look(x.t, glide);
    }
    until(Infinity);
    for (const k of ["pitch", "gate", "velocity", "trig"]) for (const n of this.self.per[k]!) n.offset.cancelScheduledValues(from);
    for (const o of outs) {
      if (o.t < from) continue;
      const k = o.kind === "slide" ? "pitch" : o.kind,
        p = this.self.per[k]![o.v]!.offset,
        x = o.x * this.self.levels[k]!;
      if (o.kind === "slide") p.setTargetAtTime(x, o.t, o.g / 3);
      else p.setValueAtTime(x, o.t);
    }
    this.outs = outs;
    this.self.finals.forEach((_, v) => (this.self.finals[v] = at(v, R.HELD) > 0 ? at(v, R.NOTE) : -1));
    this.self.notes.value = this.self.finals.slice();
  }
  override noteOn(note: number, o?: { velocity?: number; when?: number }) {
    const t = o?.when ?? this.context.currentTime,
      x = this.ask("on", t, note, Math.min(1, Math.max(0, o?.velocity ?? 1)));
    const event = withCancel(null, () => {
      x.gone = true;
      const off = this.asks.filter((y) => y.kind === "off" && !y.gone && y.a === note && y.t >= t).sort((a, b) => a.t - b.t)[0];
      if (off) off.gone = true;
      this.replay(t);
    });
    return {
      voice: x.voice!,
      cancel: (time?: number) => {
        const now = this.context.currentTime;
        if (t > now && t >= (time ?? now)) event.cancel(time);
      },
      onEnded: (l: never) => event.onEnded(l),
    } as never;
  }
  override noteOff(note: number, when?: number, since?: number) {
    this.ask("off", when ?? this.context.currentTime, note, since === undefined ? -1 : since + 1e-6);
  }
  override allNotesOff(when?: number) {
    this.ask("all", when ?? this.context.currentTime);
  }
  override scheduleMidi(d: Uint8Array, when: number) {
    if ((d[0]! & 0xf0) === 0xb0 && d[1] === 64) this.ask("pedal", when, d[2]! >= 64 ? 1 : 0);
    else super.scheduleMidi(d, when);
  }
  override get activeVoices() {
    return super.activeVoices;
  }
  override set activeVoices(n: number) {
    super.activeVoices = n;
    if (this.asks) this.ask("live", this.context.currentTime, n);
  }
}
