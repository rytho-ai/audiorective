// VCO: saw, pulse and triangle computed with polyBLEP at 4x the sample rate and decimated by a 191-tap Kaiser FIR (stopband from 24 kHz),
// sine as is (delayed by the filter's delay so all four outputs line up); pitch 1 V/oct, exponential FM, PWM, hard sync.
// polyBLEP alone leaves harmonics just above Nyquist folded back at only -35 dB at C6 (measured); the oversampling brings that below -70 dB.
const OS = 4,
  TAPS = 191,
  GROUP = (TAPS - 1) / 2 / OS; // 23.75 samples at the output rate
const FIR = (() => {
  const bessel = (x) => {
    let s = 1,
      t = 1;
    for (let k = 1; k < 40; k++) {
      t *= (x / (2 * k)) * (x / (2 * k));
      s += t;
    }
    return s;
  };
  const fc = 22000 / (sampleRate * OS); // cycles per sample at the oversampled rate
  const beta = 8,
    h = new Float64Array(TAPS);
  let sum = 0;
  for (let n = 0; n < TAPS; n++) {
    const m = n - (TAPS - 1) / 2;
    const sinc = m === 0 ? 2 * fc : Math.sin(2 * Math.PI * fc * m) / (Math.PI * m);
    const r = (2 * n) / (TAPS - 1) - 1;
    h[n] = sinc * (bessel(beta * Math.sqrt(1 - r * r)) / bessel(beta));
    sum += h[n];
  }
  for (let n = 0; n < TAPS; n++) h[n] /= sum;
  return h;
})();
const SIN_DELAY = Math.round(GROUP);
function polyBlep(t, dt) {
  if (t < dt) {
    t /= dt;
    return t + t - t * t - 1;
  }
  if (t > 1 - dt) {
    t = (t - 1) / dt;
    return t * t + t + t + 1;
  }
  return 0;
}
/** one decimating FIR: push OS values, read one output */
class Decimator {
  constructor() {
    this.buf = new Float64Array(TAPS * 2);
    this.w = 0;
  }
  push(x) {
    this.buf[this.w] = x;
    this.buf[this.w + TAPS] = x;
    this.w = this.w + 1 === TAPS ? 0 : this.w + 1;
  }
  read() {
    const b = this.buf,
      base = this.w - 1 + TAPS; // the newest value
    let y = 0;
    for (let k = 0; k < TAPS; k++) y += FIR[k] * b[base - k];
    return y;
  }
}
/** the state of one voice: its phase, its integrator, the sync Schmitt trigger, three decimators and the delay line of the sine */
class VcoVoice {
  constructor() {
    this.phase = 0;
    this.tri = 0;
    this.syncHigh = false;
    this.dSaw = new Decimator();
    this.dSqr = new Decimator();
    this.dTri = new Decimator();
    this.sinBuf = new Float64Array(SIN_DELAY + 1);
    this.sinW = 0;
  }
}
// Ports: 0..3 are the polyphonic V/Oct, FM, PWM and Sync (channel v is voice v); 4..7 are the same jacks' mono ports, added to every voice.
// Outputs: sin, tri, saw, sqr, eight channels each; only the first `nv` voices are computed (the most channels any polyphonic port carries).
class RackVco extends AudioWorkletProcessor {
  static get parameterDescriptors() {
    const k = "k-rate";
    return [
      { name: "frequency", defaultValue: 110, minValue: 1, maxValue: 20000, automationRate: k },
      { name: "fine", defaultValue: 0, minValue: -100, maxValue: 100, automationRate: k },
      { name: "fm", defaultValue: 0.15, minValue: 0, maxValue: 1, automationRate: k },
      { name: "pw", defaultValue: 0.5, minValue: 0.02, maxValue: 0.98, automationRate: k },
    ];
  }
  constructor() {
    super();
    this.voices = Array.from({ length: MAXV }, () => new VcoVoice());
    this.want = { saw: true, sqr: true, tri: true }; // outputs with a cable; the others are not computed
    this.alive = true;
    this.port.postMessage({ ready: true });
    this.port.onmessage = (e) => {
      const m = e.data || {};
      if (m.dispose) this.alive = false;
      if (m.seq) this.port.postMessage({ ack: m.seq }); // the engine waits for this before an offline render starts (P5)
      if (m.patchedOut) this.want = { saw: !!m.patchedOut.saw, sqr: !!m.patchedOut.sqr, tri: !!m.patchedOut.tri };
    };
  }
  process(inputs, outputs, parameters) {
    const pVo = inputs[0],
      pFm = inputs[1],
      pPw = inputs[2],
      pSy = inputs[3];
    const mVo = inputs[4][0],
      mFm = inputs[5][0],
      mPw = inputs[6][0],
      mSy = inputs[7][0];
    const nv = voicesOf(pVo, pFm, pPw, pSy);
    const n = outputs[0][0].length,
      fs = sampleRate;
    const base = parameters.frequency[0] * Math.pow(2, parameters.fine[0] / 1200);
    const fmAmt = parameters.fm[0] * 2,
      pwK = parameters.pw[0];
    const wantSaw = this.want.saw,
      wantSqr = this.want.sqr,
      wantTri = this.want.tri;
    const leak = Math.pow(0.9995, 1 / OS);
    for (let v = 0; v < nv; v++) {
      const st = this.voices[v];
      const vo = pVo[v],
        fmIn = pFm[v],
        pwmIn = pPw[v],
        sync = pSy[v];
      const hasSync = !!(sync || mSy);
      const sin = outputs[0][v],
        tri = outputs[1][v],
        saw = outputs[2][v],
        sqr = outputs[3][v];
      const dSaw = st.dSaw,
        dSqr = st.dSqr,
        dTri = st.dTri,
        sinBuf = st.sinBuf;
      let ph = st.phase,
        tr = st.tri,
        sh = st.syncHigh,
        sw = st.sinW;
      for (let i = 0; i < n; i++) {
        const oct = two(vo, mVo, i) / V + two(fmIn, mFm, i) * fmAmt;
        let f = base * Math.pow(2, oct);
        if (f > fs * 0.45) f = fs * 0.45;
        const dt = f / fs;
        if (hasSync) {
          const s = two(sync, mSy, i);
          if (!sh && s > GATE_ON) {
            sh = true;
            ph = 0;
          } else if (sh && s < GATE_OFF) sh = false;
        }
        let pw = pwK + two(pwmIn, mPw, i) * 0.4;
        pw = pw < 0.05 ? 0.05 : pw > 0.95 ? 0.95 : pw;
        // the sine, delayed so that it lines up with the filtered waves
        sinBuf[sw] = Math.sin(6.283185307179586 * ph);
        sw = sw + 1 > SIN_DELAY ? 0 : sw + 1;
        sin[i] = sinBuf[sw];
        if (wantSaw || wantSqr || wantTri) {
          const dto = dt / OS;
          for (let j = 0; j < OS; j++) {
            if (wantSaw) dSaw.push(2 * ph - 1 - polyBlep(ph, dto));
            if (wantSqr) {
              let sq = ph < pw ? 1 : -1;
              sq += polyBlep(ph, dto);
              let t2 = ph - pw;
              if (t2 < 0) t2 += 1;
              sq -= polyBlep(t2, dto);
              dSqr.push(sq);
            }
            if (wantTri) {
              // triangle: leaky integral of a 50 % band-limited square
              let s5 = ph < 0.5 ? 1 : -1;
              s5 += polyBlep(ph, dto);
              let t3 = ph - 0.5;
              if (t3 < 0) t3 += 1;
              s5 -= polyBlep(t3, dto);
              tr = tr * leak + 4 * dto * s5;
              dTri.push(tr);
            }
            ph += dto;
            if (ph >= 1) ph -= 1;
          }
          saw[i] = wantSaw ? dSaw.read() : 0;
          sqr[i] = wantSqr ? dSqr.read() : 0;
          tri[i] = wantTri ? dTri.read() : 0;
        } else {
          ph += dt;
          if (ph >= 1) ph -= 1;
          saw[i] = sqr[i] = tri[i] = 0;
        }
      }
      st.phase = ph;
      st.tri = tr;
      st.syncHigh = sh;
      st.sinW = sw;
    }
    return this.alive;
  }
}
registerProcessor("rack-vco", RackVco);
