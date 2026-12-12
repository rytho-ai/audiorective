// AudioWorklet sources (plain JS in strings; registered with registerWorklet from @audiorective/core).
// The library has no wavetable voice, so the voice bank is ours (see friction log, P1).

export const BANK_NAME = "draw-bank";
export const METER_NAME = "draw-meter";

/**
 * draw-bank: 3 outputs, no inputs.
 *   out 0  the voices (mono): wavetable voices with a 2 ms attack and an exponential decay
 *   out 1  the drums (mono): kick and quiet hat
 *   out 2  markers (mono): bit 1 = a waveform replacement took effect on this frame, bit 2 = a note started on this frame, bit 4 = an FM change took effect
 * Messages carry the context frame they take effect on (`at`), so edits and notes are sample accurate; an event whose
 * frame has passed runs at once and is counted in `late`.
 * The wave is 6 band-limited tables (one per note) of TL points. A replacement crossfades old -> new over XF frames,
 * and every voice reads both tables at its own phase, so the swap never makes a step.
 */
export const BANK_SOURCE = /* js */ `
const TL = 1024, NP = 6, XF = 96, AN = 96, MAXV = 24;
function weight(step) { return 0.5 - 0.5 * Math.cos(2 * Math.PI * step / 16); }
class DrawBank extends AudioWorkletProcessor {
  constructor() {
    super();
    this.alive = true;
    this.cur = new Float32Array(NP * TL);
    for (let p = 0; p < NP; p++) for (let n = 0; n < TL; n++) this.cur[p * TL + n] = 0.85 * Math.sin(2 * Math.PI * n / TL);
    this.nxt = null; this.t = 1; this.nxtId = 0;
    this.ev = []; this.voices = []; this.kicks = []; this.hats = [];
    this.m = 0; this.mT = 0;
    this.fi = 0; this.fiT = 0; this.fr = 1; this.frT = 1; this.fmEv = 0;
    this.created = 0; this.freed = 0; this.late = 0; this.recv = 0; this.dropped = 0; this.applied = 0; this.stolen = 0;
    this.lastPost = 0; this.seed = 12345;
    this.hatX = 0;
    this.port.onmessage = (e) => this.onMsg(e.data);
  }
  onMsg(d) {
    if (d.dispose) { this.alive = false; return; }
    if (d.t === 'w') this.recv++;
    if (d.t === 'w' || d.t === 'n' || d.t === 'k' || d.t === 'h' || d.t === 's' || d.t === 'f') {
      const at = d.at || 0; let i = this.ev.length;
      while (i > 0 && this.ev[i - 1].at > at) i--;
      this.ev.splice(i, 0, d);
    } else if (d.t === 'm') this.mT = d.v;
    else if (d.t === 'c') {
      for (let i = 0; i < this.ev.length; i++) if (this.ev[i].id === d.id) { this.ev.splice(i, 1); this.port.postMessage({ t: 'e', id: d.id, cancelled: true }); break; }
    } else if (d.t === 'p') this.port.postMessage({ t: 'pong', frame: currentFrame, id: d.id });
  }
  rnd() { this.seed = (this.seed * 1664525 + 1013904223) >>> 0; return this.seed / 4294967296 * 2 - 1; }
  apply(e, i, mk) {
    if (e.t === 'w') {
      if (this.nxt) { // fold a half-finished crossfade into cur so the output stays continuous
        const t = this.t * this.t * (3 - 2 * this.t), c = this.cur, x = this.nxt;
        for (let k = 0; k < c.length; k++) c[k] += (x[k] - c[k]) * t;
        this.dropped++;
      }
      this.nxt = e.tab; this.t = 0; this.nxtId = e.id; this.applied++;
      mk[i] += 1;
      this.port.postMessage({ t: 'a', id: e.id, frame: currentFrame + i });
    } else if (e.t === 'f') { // FM: modulation index (radians) and modulator ratio; smoothed per sample unless snap
      this.fiT = e.idx; this.frT = e.ratio; this.fmEv++;
      if (e.snap) { this.fi = e.idx; this.fr = e.ratio; }
      mk[i] += 4;
    } else if (e.t === 'n') {
      if (this.voices.length >= MAXV) { const o = this.voices[0]; o.dec = 0.97; o.kill = true; this.stolen++; }
      this.created++;
      this.voices.push({ id: e.id, pc: e.pc, inc: e.f / sampleRate, ph: 0.125, mp: (0.125 * this.fr) % 1, env: 0, k: 0, dec: e.dec, vel: e.vel, wm: weight(e.step), kill: false });
      mk[i] += 2;
    } else if (e.t === 'k') this.kicks.push({ ph: 0, tt: 0, k: 0 });
    else if (e.t === 'h') this.hats.push({ tt: 0, k: 0 });
    else if (e.t === 's') for (const v of this.voices) { v.dec = 0.9985; v.kill = true; }
  }
  process(inputs, outputs) {
    if (!this.alive) return false;
    const o0 = outputs[0][0], o1 = outputs[1][0], o2 = outputs[2][0];
    const n = o0.length, base = currentFrame, sr = sampleRate;
    o0.fill(0); o1.fill(0); o2.fill(0);
    let i = 0;
    while (i < n) {
      while (this.ev.length && this.ev[0].at <= base + i) {
        const e = this.ev.shift();
        if (e.at > 0 && e.at < base) this.late++;
        this.apply(e, i, o2);
      }
      let end = n;
      if (this.ev.length) end = Math.min(n, Math.max(i + 1, this.ev[0].at - base));
      for (let j = i; j < end; j++) {
        let xf = this.t * this.t * (3 - 2 * this.t); // smoothstep: the fade starts and ends with zero slope
        if (this.nxt) { this.t += 1 / XF; if (this.t >= 1) { this.cur.set(this.nxt); this.nxt = null; this.t = 1; this.dropped++; xf = 1; } }
        this.m += (this.mT - this.m) * 0.004;
        this.fi += (this.fiT - this.fi) * 0.002; this.fr += (this.frT - this.fr) * 0.0015; // ~10 ms and ~14 ms
        const fi = this.fi * 0.15915494309189535, fmr = this.fr, fmOn = this.fi > 1e-6;
        const cur = this.cur, nxt = this.nxt, m = this.m;
        let s = 0;
        for (let v = this.voices.length - 1; v >= 0; v--) {
          const vo = this.voices[v];
          if (vo.k < AN) { vo.k++; vo.env = vo.k / AN; } else vo.env *= vo.dec;
          vo.ph += vo.inc; if (vo.ph >= 1) vo.ph -= 1;
          vo.mp += fmr * vo.inc; if (vo.mp >= 1) vo.mp -= 1;
          // phase modulation: the wave is read at ph + (index / 2pi) sin(2 pi mp); mp runs at ratio x the note's frequency and never jumps
          let pp = vo.ph;
          if (fmOn) { pp += fi * Math.sin(6.283185307179586 * vo.mp); pp -= Math.floor(pp); }
          const pos = pp * TL, i0 = pos | 0, fr = pos - i0, i1 = (i0 + 1) & (TL - 1), b = vo.pc * TL;
          let w = cur[b + i0] + (cur[b + i1] - cur[b + i0]) * fr;
          if (nxt) { const w2 = nxt[b + i0] + (nxt[b + i1] - nxt[b + i0]) * fr; w += (w2 - w) * xf; }
          const a = m * vo.wm;
          const sn = 0.85 * Math.sin(6.283185307179586 * pp);
          s += (w + (sn - w) * a) * vo.env * vo.vel;
          if (vo.env < 0.0005 && vo.k >= AN) {
            this.voices.splice(v, 1); this.freed++;
            this.port.postMessage({ t: 'e', id: vo.id });
          }
        }
        o0[j] = s * 0.5;
        let d = 0;
        for (let q = this.kicks.length - 1; q >= 0; q--) {
          const kk = this.kicks[q]; kk.tt += 1 / sr;
          const f = 46 + 130 * Math.exp(-kk.tt / 0.028);
          kk.ph += f / sr; if (kk.ph >= 1) kk.ph -= 1;
          const att = kk.k < 48 ? ++kk.k / 48 : 1;
          const env = att * Math.exp(-kk.tt / 0.11);
          d += 0.55 * Math.sin(6.283185307179586 * kk.ph) * env;
          if (kk.tt > 0.7) this.kicks.splice(q, 1);
        }
        for (let q = this.hats.length - 1; q >= 0; q--) {
          const hh = this.hats[q]; hh.tt += 1 / sr;
          const att = hh.k < 24 ? ++hh.k / 24 : 1;
          const x = this.rnd(); const y = x - this.hatX; this.hatX = x;
          d += 0.1 * y * att * Math.exp(-hh.tt / 0.022);
          if (hh.tt > 0.25) this.hats.splice(q, 1);
        }
        o1[j] = d;
      }
      i = end;
    }
    if (base - this.lastPost > sr * 0.1) {
      this.lastPost = base;
      this.port.postMessage({ t: 'st', frame: base, sounding: this.voices.length, created: this.created, freed: this.freed, late: this.late,
        fm: this.fmEv, recv: this.recv, dropped: this.dropped, applied: this.applied, stolen: this.stolen, pending: this.ev.length, stored: this.recv - this.dropped });
    }
    return true;
  }
}
registerProcessor('draw-bank', DrawBank);
`;

/**
 * draw-meter: in 0 = the audio under test, in 1 = the bank's marker channel. One silent output (keeps the node pulled).
 * For every waveform replacement it measures the largest sample-to-sample jump |x[n]-x[n-1]| in the window that starts
 * on the replacement frame and covers the crossfade (XF + 16 frames), and the largest jump of the untouched output
 * in the span before and the span after the replacement (from the previous replacement's window to this one's start,
 * and from this window's end to the next replacement). ratio = around / max(before, after).
 * It also keeps a ring of the last RING frames of audio + markers for offline analysis (message {t:'dump'}).
 */
export const METER_SOURCE = /* js */ `
const XFW = 96 + 16, MINSPAN = 48, CAP = 4096, RING = 48000 * 24;
class DrawMeter extends AudioWorkletProcessor {
  constructor() {
    super();
    this.alive = true;
    this.prev = 0; this.span = 0; this.spanLen = 0; this.around = 0; this.aroundLeft = 0;
    this.rec = null; // replacement waiting for its "after" span: { frame, around, before }
    this.lastSpan = 0; this.lastSpanLen = 0;
    this.ring = new Float32Array(RING); this.mring = new Uint8Array(RING); this.wp = 0; this.first = -1;
    this.port.onmessage = (e) => {
      const d = e.data;
      if (d.dispose) this.alive = false;
      else if (d.t === 'dump') {
        const total = Math.min(this.wp, RING), start = this.wp - total;
        const a = new Float32Array(total), m = new Uint8Array(total);
        for (let k = 0; k < total; k++) { a[k] = this.ring[(start + k) % RING]; m[k] = this.mring[(start + k) % RING]; }
        this.port.postMessage({ t: 'dump', id: d.id, firstFrame: this.first + start, a, m }, [a.buffer, m.buffer]);
      } else if (d.t === 'reset') { this.first = -1; this.wp = 0; }
    };
  }
  closeSpan(force) {
    // the untouched span that ends here
    if (this.spanLen >= MINSPAN || force) {
      if (this.rec) { this.finish(this.rec, this.span, this.spanLen); this.rec = null; }
      this.lastSpan = this.span; this.lastSpanLen = this.spanLen;
    }
  }
  finish(r, after, afterLen) {
    const before = r.before, base = Math.max(r.beforeLen >= MINSPAN ? before : 0, afterLen >= MINSPAN ? after : 0);
    this.port.postMessage({ t: 'r', frame: r.frame, around: r.around, before, after, base, ratio: base > 1e-7 ? r.around / base : -1 });
  }
  process(inputs, outputs) {
    if (!this.alive) return false;
    const x = inputs[0] && inputs[0][0], mk = inputs[1] && inputs[1][0];
    const n = 128, base = currentFrame;
    if (this.first < 0) this.first = base;
    for (let j = 0; j < n; j++) {
      const s = x ? x[j] : 0, m = mk ? mk[j] : 0;
      const dj = Math.abs(s - this.prev); this.prev = s;
      const w = this.wp % RING; this.ring[w] = s; this.mring[w] = m; this.wp++;
      if (m & 1) { // a replacement takes effect on this frame
        if (this.aroundLeft > 0 && this.rec) { /* overlapping windows: extend */ this.aroundLeft = XFW; }
        else {
          this.closeSpan(false);
          this.rec = { frame: base + j, around: 0, before: this.lastSpan, beforeLen: this.lastSpanLen };
          this.aroundLeft = XFW; this.span = 0; this.spanLen = 0;
        }
      }
      if (this.aroundLeft > 0) { if (this.rec && dj > this.rec.around) this.rec.around = dj; this.aroundLeft--; if (this.aroundLeft === 0) { this.span = 0; this.spanLen = 0; } }
      else { if (dj > this.span) this.span = dj; this.spanLen++; if (this.spanLen >= CAP) { this.closeSpan(true); this.span = 0; this.spanLen = 0; } }
    }
    return true;
  }
}
registerProcessor('draw-meter', DrawMeter);
`;
