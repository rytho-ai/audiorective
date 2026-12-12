// P3 verification script (independent verifier). Evaluated in the page of http://127.0.0.1:5406 with `agent-browser eval --stdin`; load lib.js (then cap.js, bat.js) first. Not imported by the app.
(async () => {
  const { V, SR } = P3;
  // worklet variant with timed morph messages (test-only: the app applies 'm' on arrival; here it takes effect on frame `at`)
  P3.variant = (xf, timedM) => {
    let s = P3.W.BANK_SOURCE.replace("XF = 96", "XF = " + xf).replace(
      "registerProcessor('draw-bank'",
      "registerProcessor('p3-bank-" + xf + (timedM ? "m" : "") + "'",
    );
    if (timedM) {
      s = s
        .replace(
          "d.t === 'k' || d.t === 'h' || d.t === 's' || d.t === 'f')",
          "d.t === 'k' || d.t === 'h' || d.t === 's' || d.t === 'f' || d.t === 'm')",
        )
        .replace("else if (e.t === 'k') this.kicks", "else if (e.t === 'm') this.mT = e.v;\n    else if (e.t === 'k') this.kicks");
    }
    return s;
  };
  P3.render = async (o) => {
    const ctx = new OfflineAudioContext(1, Math.ceil(o.seconds * SR), SR);
    const nm = (o.xf ?? 96) + (o.timedM ? "m" : "");
    const url = URL.createObjectURL(new Blob([P3.variant(o.xf ?? 96, !!o.timedM)], { type: "text/javascript" }));
    await ctx.audioWorklet.addModule(url);
    const node = new AudioWorkletNode(ctx, "p3-bank-" + nm, { numberOfInputs: 0, numberOfOutputs: 3, outputChannelCount: [1, 1, 1] });
    if (o.dcStep) {
      const cs = new ConstantSourceNode(ctx, { offset: 0 });
      for (const [f, s] of o.dcStep) cs.offset.setValueAtTime(s, f / SR);
      cs.start();
      cs.connect(ctx.destination);
    }
    node.connect(ctx.destination, o.out ?? 0);
    let id = 0;
    for (const n of o.notes || [])
      node.port.postMessage({ t: "n", id: ++id, at: n.at, pc: n.pc, f: V.NOTES[n.pc], vel: n.vel ?? 0.9, dec: n.dec ?? 1, step: n.step ?? 0 });
    for (const d of o.drums || []) node.port.postMessage({ t: d.kind, id: ++id, at: d.at });
    for (const a of o.stops || []) node.port.postMessage({ t: "s", at: a });
    for (const f of o.fm || []) node.port.postMessage({ t: "f", id: 0, at: f.at, idx: f.idx, ratio: f.ratio, snap: !!f.snap });
    for (const m of o.morph || []) node.port.postMessage({ t: "m", v: m.v, at: m.at });
    for (const r of o.repl || []) node.port.postMessage({ t: "w", id: ++id, at: r.at, tab: Float32Array.from(r.tab) });
    await new Promise((res) => {
      const pid = Math.random();
      node.port.onmessage = (e) => {
        if (e.data.t === "pong" && e.data.id === pid) res();
      };
      node.port.postMessage({ t: "p", id: pid });
    });
    return (await ctx.startRendering()).getChannelData(0);
  };
  const rnd = (a, b) => a + Math.random() * (b - a);
  const pick = (a) => a[Math.floor(Math.random() * a.length)];
  const RAT = V.RATIOS;
  // state -> events
  const evOf = (st, at, snap) => ({
    repl: st.tab ? [{ at, tab: st.tab }] : [],
    fm: st.fm ? [{ at, idx: st.fm.idx, ratio: st.fm.ratio, snap }] : [],
    morph: st.m != null ? [{ at, v: st.m }] : [],
  });
  P3.battery = async ({ gen, n = 240, xf = 96, step = 0, base0 }) => {
    const slot = 24000,
      notes = [],
      stops = [],
      trials = [];
    const ev = { x: { repl: [], fm: [], morph: [] }, a: { repl: [], fm: [], morph: [] }, b: { repl: [], fm: [], morph: [] } };
    const add = (t, e) => {
      for (const k of ["repl", "fm", "morph"]) ev[t][k].push(...e[k]);
    };
    const timedM = true;
    for (let s = 0; s < n; s++) {
      const pc = s % 6,
        k = Math.floor(s / 6),
        phases = Math.ceil(n / 6);
      const base = s * slot + 4000,
        { A, B } = gen(s);
      stops.push(base - 3000);
      notes.push({ at: base, pc, dec: 1, step });
      const inc = V.NOTES[pc] / SR,
        target = k / phases;
      let d = Math.ceil(((((target - 0.125) % 1) + 1) % 1) / inc) + 6000;
      const F = base + d;
      add("x", evOf(A, base + 10, true));
      add("x", evOf(B, F, false));
      add("a", evOf(A, base + 10, true));
      add("b", evOf(A, base + 10, true));
      add("b", evOf(B, base + 400, true));
      trials.push({ s, pc, k, F, base });
    }
    const secs = (n * slot + 8000) / SR;
    const common = { seconds: secs, xf, notes, stops, timedM };
    const x = await P3.render({ ...common, ...ev.x }),
      xa = await P3.render({ ...common, ...ev.a }),
      xb = await P3.render({ ...common, ...ev.b });
    const g = [],
      l = [],
      ab = [];
    for (const t of trials) {
      const r = P3.ratioGlobal(x, t.F);
      if (r.ratio >= 0) g.push(r.ratio);
      const lr = P3.ratioLocal(x, xa, xb, t.F);
      l.push(lr.ratio);
      // absolute jump of the swap window vs the larger natural jump of the two static renders over the same window
      ab.push([P3.maxD(x, t.F, t.F + 112), Math.max(P3.maxD(xa, t.F, t.F + 112), P3.maxD(xb, t.F, t.F + 112))]);
    }
    const exc = ab.map(([a, b]) => a - b);
    return {
      n: trials.length,
      xf,
      global: { worst: +Math.max(...g).toFixed(3), median: +P3.q(g, 0.5).toFixed(3), over1_25: g.filter((v) => v > 1.25).length },
      local: { worst: +Math.max(...l).toFixed(2), median: +P3.q(l, 0.5).toFixed(2), over3: l.filter((v) => v > 3).length },
      absJump: {
        worstWindowJump: +Math.max(...ab.map((v) => v[0])).toFixed(4),
        worstExcessOverStatic: +Math.max(...exc).toFixed(4),
        medianExcess: +P3.q(exc, 0.5).toFixed(5),
      },
    };
  };
  // generators
  const brushes = ["pencil", "pencil", "fuzz", "smooth", "eraser"];
  P3.gens = {
    draw: () => {
      const w = V.presetPoints(Math.floor(Math.random() * 6));
      const A = Float32Array.from(w);
      for (let i = 0; i < 20; i++) {
        V.applyBrush(A, pick(brushes), { fuzz: 0.7 }, null, { index: Math.floor(Math.random() * 256), value: rnd(-1, 1) });
      }
      const B = Float32Array.from(A);
      const i0 = Math.floor(Math.random() * 256);
      V.applyBrush(
        B,
        pick(brushes),
        { fuzz: 0.7 },
        { index: i0, value: rnd(-1, 1) },
        { index: (i0 + 1 + Math.floor(Math.random() * 5)) % 256, value: rnd(-1, 1) },
      );
      return { A: { tab: P3.tab(A, 0.25) }, B: { tab: P3.tab(B, 0.25) } };
    },
    undo: () => {
      const g = P3.gens.draw();
      return { A: g.B, B: g.A };
    },
    preset: (s) => ({ A: { tab: P3.tab(V.presetPoints(s), 0.25) }, B: { tab: P3.tab(V.presetPoints(s + 1 + (s % 3)), 0.25) } }),
    smooth: () => {
      const w = V.presetPoints(Math.floor(Math.random() * 6));
      const a = Math.random(),
        b = Math.random();
      return { A: { tab: P3.tab(w, a) }, B: { tab: P3.tab(w, b) } };
    },
    morph: () => ({ A: { tab: P3.tab(V.presetPoints(2), 0), m: 0 }, B: { tab: P3.tab(V.presetPoints(2), 0), m: 1 } }),
    morphBack: () => ({ A: { tab: P3.tab(V.presetPoints(2), 0), m: 1 }, B: { tab: P3.tab(V.presetPoints(2), 0), m: 0 } }),
    fmDepth: () => {
      const r = pick(RAT);
      return {
        A: { tab: P3.tab(V.presetPoints(5), 0), fm: { idx: 8 * rnd(0, 0.5), ratio: r } },
        B: { tab: P3.tab(V.presetPoints(5), 0), fm: { idx: 8 * rnd(0.5, 1), ratio: r } },
      };
    },
    fmRatio: () => {
      const d = 8 * rnd(0.1, 1);
      let a = pick(RAT),
        b = pick(RAT);
      if (a === b) b = RAT[(RAT.indexOf(a) + 1) % 8];
      return {
        A: { tab: P3.tab(V.presetPoints(5), 0), fm: { idx: d, ratio: a } },
        B: { tab: P3.tab(V.presetPoints(5), 0), fm: { idx: d, ratio: b } },
      };
    },
  };
  return "ok";
})();
