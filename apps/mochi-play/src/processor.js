// Stereo insert. Keep the live signal running under each captured gesture.
const clamp01 = (x) => Math.min(1, Math.max(0, x));
// Each segment has its own endpoints so a step can jump exactly on a beat.
function at(curve, position) {
  const k = Math.floor(position);
  return curve[2 * k] + (position - k) * (curve[2 * k + 1] - curve[2 * k]);
}
function read(tape, mask, position) {
  const i = Math.floor(position);
  return tape[i & mask] + (position - i) * (tape[(i + 1) & mask] - tape[i & mask]);
}
class MochiFX extends AudioWorkletProcessor {
  constructor() {
    super();
    // One bar at the lowest allowed BPM. Leave room for another bar of live input
    // while copying a held gesture, one sample per frame, off the rolling tape.
    this.history = Math.ceil((sampleRate * 240) / 50);
    this.size = 2 ** Math.ceil(Math.log2(2 * this.history));
    this.lanes = [0, 1].map(() => ({ tape: new Float32Array(this.size), held: new Float32Array(this.history), lp: 0 }));
    this.n = 0;
    this.origin = this.delay = this.previous = 0;
    this.splice = this.level = 1;
    this.warp = 0;
    this.lag = 0;
    this.drag = 0;
    this.fade = 0;
    this.mode = "";
    this.phase = 0;
    this.p = { bpm: 88, beats: 1, bend: 0, fx: "", grain: 0.3, release: 0.15, mix: 1, echo: 0, tone: 1 };
    this.port.onmessage = (e) => {
      if (e.data.preroll) {
        const [l, r] = e.data.preroll;
        for (let c = 0; c < 2; c++) {
          const buf = c ? r : l,
            ring = this.lanes[c].tape;
          for (let j = 1; j <= buf.length; j++) ring[(this.n - j) & (this.size - 1)] = buf[buf.length - j];
        }
        this.anchor = this.n;
        this.origin = this.n + (e.data.startFrame === undefined ? 0 : e.data.startFrame - currentFrame);
        this.delay = this.previous = 0;
        this.splice = this.level = 1;
        this.warp = this.lag = this.drag = this.fade = 0;
        return;
      }
      const v = (this.p = e.data);
      if (v.fx && (v.fx !== this.mode || this.pulse !== v.pulse)) {
        this.pulse = v.pulse;
        this.mode = v.fx;
        this.anchor = this.n;
        this.phase = 0;
        this.fade = 0;
      }
    };
  }
  process(inputs, outputs) {
    const p = this.p,
      i = inputs[0],
      o = outputs[0],
      sr = sampleRate;
    const beat = (60 * sr) / p.bpm,
      cycle = beat * p.beats,
      span = Math.floor(cycle),
      mask = this.size - 1;
    const smooth = 90 / sr,
      slew = 1 / (0.009 * sr);
    for (let f = 0; f < o[0].length; f++) {
      const n = this.n++;
      // Index the source clock, independently of held pads or edits. A line
      // descending by half a cycle reads the tape at half its normal speed.
      const position = ((Math.max(0, n - this.origin) % cycle) / cycle) * 16;
      const delay = p.time ? at(p.time, position) * cycle : 0;
      if (Math.abs(delay - this.delay) > 17) {
        this.previous = this.delay;
        this.splice = 0;
      }
      this.delay = delay;
      this.splice = Math.min(1, this.splice + 1 / (sr * 0.004));
      const level = p.level ? at(p.level, position) : 1;
      this.level += Math.min(1, 800 / sr) * (level - this.level);
      this.drag += (p.bend - this.drag) * smooth;
      if (p.fx) this.fade = Math.min(1, this.fade + slew);
      else this.fade = Math.max(0, this.fade - slew);
      let u = n,
        v = n,
        blend = 0,
        phase = this.phase;
      if (this.fade > 0) {
        if (this.mode === "freeze") {
          const len = 2 * Math.floor(((0.024 + 0.232 * p.grain) * sr) / 2),
            r = phase % len;
          u = this.anchor - len + r;
          v = this.anchor - len + ((r + len / 2) % len);
          blend = 0.5 + 0.5 * Math.cos((2 * Math.PI * r) / len);
        } else {
          // Fade the splice inside the beat, keeping the period exactly span samples.
          const r = phase % span;
          u = this.anchor - (this.mode === "reverse" ? 1 + r : span - r);
          v = this.anchor - (this.mode === "reverse" ? span - r : 1 + r);
          const distance = Math.min(r, span - 1 - r);
          blend = 0.5 * Math.max(0, 1 - distance / (0.002 * sr));
        }
        this.phase++;
      }
      // Pull slows the playhead. Letting go blends back to the live beat.
      this.warp = clamp01(this.warp + (p.bend > 0 ? 1 : -1) / (sr * (p.bend > 0 ? 0.037 : 0.025 + p.release * 0.45)));
      if (this.warp > 0) {
        this.lag += this.drag * 0.9 * (1 - this.lag / span);
      } else this.lag = 0;
      const offset = this.lag,
        whole = Math.floor(offset),
        frac = offset - whole;
      for (let c = 0; c < 2; c++) {
        const lane = this.lanes[c],
          b = lane.tape;
        const x = i[c]?.[f] || 0;
        b[n & mask] = x;
        const bent = b[(n - whole) & mask] * (1 - frac) + b[(n - whole - 1) & mask] * frac;
        let shaped = delay ? read(b, mask, n - delay) : x;
        if (this.splice < 1) shaped += (1 - this.splice) * (read(b, mask, n - this.previous) - shaped);
        const direct = shaped + (bent - shaped) * this.warp;
        let captured = 0;
        if (this.fade > 0) {
          const first = this.anchor - this.history;
          if (phase < this.history) {
            lane.held[phase] = b[(first + phase) & mask];
            captured = b[u & mask] * (1 - blend) + b[v & mask] * blend;
          } else {
            captured = lane.held[u - first] * (1 - blend) + lane.held[v - first] * blend;
          }
        }
        const amt = Math.max(this.warp, this.fade);
        const fx = direct + this.fade * (captured - direct);
        lane.lp += (0.02 + 0.98 * p.tone) * (fx - lane.lp);
        const echo = b[(n - Math.floor(beat * 0.75)) & mask] * p.echo * 0.6;
        o[c][f] = x + p.mix * ((fx + amt * (lane.lp - fx + echo)) * this.level - x);
      }
    }
    return true;
  }
}
registerProcessor("mochi-play", MochiFX);
