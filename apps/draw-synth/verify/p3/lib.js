// P3 verification script (independent verifier). Evaluated in the page of http://127.0.0.1:5406 with `agent-browser eval --stdin`; load lib.js (then cap.js, bat.js) first. Not imported by the app.
(async () => {
  if (window.P3 && window.P3.v === 1) return "already";
  const W = await import("/src/engine/worklets.ts");
  const V = await import("/src/engine/wave.ts");
  const SR = 48000;
  const P3 = { v: 1, W, V, SR };
  window.P3 = P3;
  const mods = new Map();
  P3.variant = (xf) => {
    // source with crossfade length xf
    return W.BANK_SOURCE.replace("XF = 96", "XF = " + xf).replace("registerProcessor('draw-bank'", "registerProcessor('p3-bank-" + xf + "'");
  };
  P3.loadVariant = async (ctx, xf) => {
    const url = URL.createObjectURL(new Blob([P3.variant(xf)], { type: "text/javascript" }));
    await ctx.audioWorklet.addModule(url);
    return "p3-bank-" + xf;
  };
  // offline render of the bank (voices bus = output 0, drums = 1)
  P3.render = async (o) => {
    const ctx = new OfflineAudioContext(1, Math.ceil(o.seconds * SR), SR);
    const name = await P3.loadVariant(ctx, o.xf ?? 96);
    const node = new AudioWorkletNode(ctx, name, { numberOfInputs: 0, numberOfOutputs: 3, outputChannelCount: [1, 1, 1] });
    let sink = ctx.destination;
    if (o.dcStep) {
      // inject a DC step of size s at frame f (positive control, outside the bank)
      const cs = new ConstantSourceNode(ctx, { offset: 0 });
      cs.offset.setValueAtTime(0, 0);
      for (const [f, s] of o.dcStep) cs.offset.setValueAtTime(s, f / SR);
      cs.start();
      cs.connect(ctx.destination);
    }
    node.connect(sink, o.out ?? 0);
    let id = 0;
    for (const n of o.notes || [])
      node.port.postMessage({ t: "n", id: ++id, at: n.at, pc: n.pc, f: V.NOTES[n.pc], vel: n.vel ?? 0.9, dec: n.dec ?? 1, step: n.step ?? 0 });
    for (const d of o.drums || []) node.port.postMessage({ t: d.kind, id: ++id, at: d.at });
    for (const f of o.fm || []) node.port.postMessage({ t: "f", id: 0, at: f.at, idx: f.idx, ratio: f.ratio, snap: !!f.snap });
    if (o.morph != null) node.port.postMessage({ t: "m", v: o.morph });
    for (const r of o.repl || []) node.port.postMessage({ t: "w", id: ++id, at: r.at, tab: Float32Array.from(r.tab) });
    await new Promise((res) => {
      const pid = Math.random();
      const h = (e) => {
        if (e.data.t === "pong" && e.data.id === pid) {
          res();
        }
      };
      node.port.onmessage = h;
      node.port.postMessage({ t: "p", id: pid });
    });
    const buf = await ctx.startRendering();
    return buf.getChannelData(0);
  };
  P3.tab = (pts, smooth = 0) => V.tablesFromSpectrum(V.spectrumOf(pts), smooth, SR);
  const maxD = (x, a, b) => {
    let m = 0;
    for (let i = Math.max(1, a); i < Math.min(x.length, b); i++) {
      const d = Math.abs(x[i] - x[i - 1]);
      if (d > m) m = d;
    }
    return m;
  };
  P3.maxD = maxD;
  // the app's metric re-implemented (global max baseline)
  P3.ratioGlobal = (x, F, span = 2400, W = 112) => {
    const around = maxD(x, F, F + W),
      b = maxD(x, F - span, F),
      a = maxD(x, F + W, F + W + span);
    const base = Math.max(a, b);
    return { around, before: b, after: a, ratio: base > 1e-7 ? around / base : -1 };
  };
  // local-control metric: the swapped output's jump at each sample against the jump of the A-only and B-only renders at the same frames (+-2)
  P3.ratioLocal = (x, xa, xb, F, W = 112) => {
    let worst = 0,
      wi = -1;
    for (let i = F - 1; i < F + W; i++) {
      const d = Math.abs(x[i] - x[i - 1]);
      let nat = 0;
      for (let k = -2; k <= 2; k++) {
        nat = Math.max(nat, Math.abs(xa[i + k] - xa[i + k - 1]), Math.abs(xb[i + k] - xb[i + k - 1]));
      }
      const r = d / Math.max(nat, 1e-4);
      if (r > worst) {
        worst = r;
        wi = i - F;
      }
    }
    return { ratio: worst, at: wi };
  };
  P3.q = (v, q) => {
    const s = [...v].sort((a, b) => a - b);
    return s[Math.min(s.length - 1, Math.floor(q * s.length))];
  };
  // exact-frequency Hann DFT amplitude
  P3.amp = (x, a, len, f) => {
    let re = 0,
      im = 0;
    for (let n = 0; n < len; n++) {
      const w = 0.5 - 0.5 * Math.cos((2 * Math.PI * n) / len);
      const ph = (2 * Math.PI * f * n) / SR;
      re += x[a + n] * w * Math.cos(ph);
      im -= x[a + n] * w * Math.sin(ph);
    }
    return (4 * Math.hypot(re, im)) / len;
  };
  return "ok";
})();
