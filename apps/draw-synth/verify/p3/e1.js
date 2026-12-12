// P3 verification script (independent verifier). Evaluated in the page of http://127.0.0.1:5406 with `agent-browser eval --stdin`; load lib.js (then cap.js, bat.js) first. Not imported by the app.
(async () => {
  const { V, SR } = P3;
  const run = async (A, B, xf, { phases = 64, dc = 0 } = {}) => {
    const slot = 24000,
      notes = [],
      stops = [],
      trials = [];
    const tA = P3.tab(A),
      tB = P3.tab(B);
    let s = 0;
    const replAB = [],
      replA = [],
      replB = [],
      dcs = [];
    for (let pc = 0; pc < 6; pc++)
      for (let k = 0; k < phases; k++) {
        const base = s * slot + 4000;
        stops.push(base - 3000);
        notes.push({ at: base, pc, dec: 1 });
        const inc = V.NOTES[pc] / SR,
          target = k / phases;
        let d = Math.ceil(((((target - 0.125) % 1) + 1) % 1) / inc) + 6000;
        const F = base + d;
        replAB.push({ at: base + 10, tab: tA }, { at: F, tab: tB });
        replA.push({ at: base + 10, tab: tA });
        replB.push({ at: base + 10, tab: tB });
        if (dc) dcs.push([F, (s % 2 ? 1 : -1) * 0]);
        trials.push({ pc, k, F, base });
        s++;
      }
    const secs = (s * slot + 8000) / SR;
    const mk = (repl, extra = {}) => {
      const stopsEv = stops.map((a) => ({}));
      return P3.render({ seconds: secs, xf, notes, repl, ...extra });
    };
    // stops: add via fm? stops are msg 's'; extend render: use notes with finite decay instead
    return { trials, secs, notes, replAB, replA, replB };
  };
  // simpler: use finite-lifetime notes by posting stop messages through render option
  const origRender = P3.render;
  P3.render = async (o) => {
    // add stops support
    const ctx = new OfflineAudioContext(1, Math.ceil(o.seconds * SR), SR);
    const name = await P3.loadVariant(ctx, o.xf ?? 96);
    const node = new AudioWorkletNode(ctx, name, { numberOfInputs: 0, numberOfOutputs: 3, outputChannelCount: [1, 1, 1] });
    if (o.dcStep) {
      const cs = new ConstantSourceNode(ctx, { offset: 0 });
      for (const [f, s] of o.dcStep) cs.offset.setValueAtTime(s, f / SR);
      cs.start();
      cs.connect(ctx.destination);
    }
    node.connect(ctx.destination, o.out ?? 0);
    let id = 0;
    const V = P3.V;
    for (const n of o.notes || [])
      node.port.postMessage({ t: "n", id: ++id, at: n.at, pc: n.pc, f: V.NOTES[n.pc], vel: n.vel ?? 0.9, dec: n.dec ?? 1, step: n.step ?? 0 });
    for (const d of o.drums || []) node.port.postMessage({ t: d.kind, id: ++id, at: d.at });
    for (const a of o.stops || []) node.port.postMessage({ t: "s", at: a });
    for (const f of o.fm || []) node.port.postMessage({ t: "f", id: 0, at: f.at, idx: f.idx, ratio: f.ratio, snap: !!f.snap });
    if (o.morph != null) node.port.postMessage({ t: "m", v: o.morph });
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
  const bat = async (A, B, xf, label, dcSize = 0) => {
    const r = await run(A, B, xf);
    const slotStops = r.trials.map((t) => t.base - 3000);
    const common = { seconds: r.secs, xf, notes: r.notes, stops: slotStops };
    const dcStep = dcSize ? r.trials.map((t) => [t.F, dcSize]).flatMap((e, i) => [e, [e[0] + 1, 0]]) : undefined; // step lasting 1 sample? use persistent per-slot step: set at F, reset at next slot base
    const x = await P3.render({ ...common, repl: r.replAB });
    const xa = await P3.render({ ...common, repl: r.replA });
    const xb = await P3.render({ ...common, repl: r.replB });
    const g = r.trials.map((t) => P3.ratioGlobal(x, t.F).ratio).filter((v) => v >= 0);
    const l = r.trials.map((t) => P3.ratioLocal(x, xa, xb, t.F));
    const gw = Math.max(...g),
      lw = Math.max(...l.map((v) => v.ratio));
    const worstTrial = r.trials[l.findIndex((v) => v.ratio === lw)];
    return {
      label,
      xf,
      n: r.trials.length,
      global: { worst: +gw.toFixed(3), median: +P3.q(g, 0.5).toFixed(3), over1_25: g.filter((v) => v > 1.25).length },
      local: {
        worst: +lw.toFixed(3),
        median: +P3.q(
          l.map((v) => v.ratio),
          0.5,
        ).toFixed(3),
        over2: l.filter((v) => v.ratio > 2).length,
        worstAt: l.find((v) => v.ratio === lw).at,
        worstTrial,
      },
    };
  };
  const sine = V.sinePoints(),
    sq = V.presetPoints(2),
    saw = V.presetPoints(1),
    tri = V.presetPoints(3),
    organ = V.presetPoints(5);
  const out = [];
  out.push(await bat(sine, sq, 96, "sine->square app XF=96"));
  out.push(await bat(sine, sq, 1, "sine->square HARD (XF=1) positive control"));
  out.push(await bat(sine, saw, 96, "sine->saw app"));
  out.push(await bat(sine, saw, 1, "sine->saw HARD"));
  out.push(await bat(sine, organ, 96, "sine->organ app"));
  out.push(await bat(sine, organ, 1, "sine->organ HARD"));
  return JSON.stringify(out, null, 1);
})();
