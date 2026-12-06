window.__m = null;
(async () => {
  const r = rack,
    ctx = r.engine.ctx,
    sleep = (ms) => new Promise((x) => setTimeout(x, ms));
  const edits = [];
  const d = (label, cmd, zone = "out") => {
    const t = ctx.currentTime;
    const res = r.store.dispatch(cmd);
    edits.push({ label, zone, t, ok: res.ok, why: res.why || "", id: res.id });
    return res;
  };
  await rack.capture.start();
  await sleep(8000); // untouched control stretch
  for (let round = 1; round <= 3; round++) {
    const add = d("add module (VCO, unpatched)", { type: "addModule", moduleType: "vco" });
    const nv = add.id;
    await sleep(1800);
    d("move module (idle VCO to row 1 slot 3, pushes ECHO and OUT to row 2)", { type: "moveModule", id: nv, row: 0, slot: 3 });
    await sleep(1800);
    const st = d("stack cable (SEQ CV also to idle VCO V/Oct)", {
      type: "connect",
      from: { module: "m1", jack: "cv" },
      to: { module: nv, jack: "voct" },
    });
    await sleep(1800);
    d("move cable end (to idle VCO FM)", { type: "moveCable", id: st.id, to: { module: nv, jack: "fm" } });
    await sleep(1800);
    d("remove module not in path (idle VCO)", { type: "removeModule", id: nv });
    await sleep(1800);
    d("move in-path module (VCF to row 2, then back)", { type: "moveModule", id: "m3", row: 1, slot: 0 });
    await sleep(1800);
    d("move in-path module back", { type: "moveModule", id: "m3", row: 0, slot: 2 });
    await sleep(1800);
  }
  const l = r.store.patch.cables.find((c) => c.from.module === "m6" && c.from.jack === "outl");
  d("IN: unplug ECHO Out L -> OUT L", { type: "disconnect", id: l.id }, "in");
  await sleep(1500);
  d("IN: plug ECHO Out L -> OUT L back", { type: "connect", from: { module: "m6", jack: "outl" }, to: { module: "m7", jack: "l" }, id: "cL" }, "in");
  await sleep(1500);
  const rr = r.store.patch.cables.find((c) => c.from.module === "m6" && c.from.jack === "outr");
  d("IN: move ECHO Out R end from OUT R to OUT L", { type: "moveCable", id: rr.id, to: { module: "m7", jack: "l" } }, "in");
  await sleep(1500);
  d("IN: remove ECHO (in path)", { type: "removeModule", id: "m6" }, "in");
  await sleep(1500);
  const take = await rack.capture.stop();
  const sr = take.sampleRate,
    L = take.channels[0],
    R = take.channels[1],
    n = L.length,
    t0 = take.startTime;
  const idx = (t) => Math.round((t - t0) * sr);
  const maxJump = (a, b) => {
    let m = 0;
    for (let c = 0; c < 2; c++) {
      const x = take.channels[c];
      for (let i = Math.max(1, a); i < Math.min(n, b); i++) {
        const j = Math.abs(x[i] - x[i - 1]);
        if (j > m) m = j;
      }
    }
    return m;
  };
  const longestQuiet = (a, b, th = 1e-4) => {
    let best = 0,
      run = 0;
    for (let i = Math.max(0, a); i < Math.min(n, b); i++) {
      if (Math.abs(L[i]) < th && Math.abs(R[i]) < th) {
        run++;
        if (run > best) best = run;
      } else run = 0;
    }
    return best;
  };
  const rms = (a, b) => {
    let s = 0,
      k = 0;
    for (let i = Math.max(0, a); i < Math.min(n, b); i++) {
      s += L[i] * L[i] + R[i] * R[i];
      k++;
    }
    return Math.sqrt(s / (2 * Math.max(1, k)));
  };
  const W0 = Math.round(0.05 * sr),
    W1 = Math.round(0.25 * sr),
    step = Math.round(0.05 * sr);
  const firstIn = idx(edits.find((e) => e.zone === "in").t);
  const zones = edits.filter((e) => e.zone === "out").map((e) => [idx(e.t) - Math.round(0.7 * sr), idx(e.t) + Math.round(0.7 * sr)]);
  const ctl = (from, to, skip) => {
    let mx = 0,
      sum = 0,
      w = 0,
      q = 0;
    for (let a = from; a + W0 + W1 < to; a += step) {
      if (skip && zones.some(([x, y]) => a < y && a + W0 + W1 > x)) continue;
      const j = maxJump(a, a + W0 + W1);
      mx = Math.max(mx, j);
      sum += j;
      w++;
      q = Math.max(q, longestQuiet(a, a + W0 + W1));
    }
    return { maxJump: +mx.toFixed(5), meanWindowMax: +(sum / w).toFixed(5), longestQuietRun: q, windows: w };
  };
  const A = ctl(idx(t0) + Math.round(0.3 * sr), idx(edits[0].t) - 1000, false);
  const B = ctl(idx(edits[0].t), firstIn - Math.round(0.2 * sr), true);
  const out = {
    sr,
    sec: +(n / sr).toFixed(2),
    outputLatencySec: ctx.outputLatency,
    baseLatencySec: ctx.baseLatency,
    controlA_first8s: A,
    controlB_untouched_windows_between_edits: B,
    edits: [],
  };
  const ref = Math.max(A.maxJump, B.maxJump);
  const quiet = (arr, i) => {
    for (let k = 0; k < 128; k++) if (Math.abs(arr[i + k]) >= 1e-6) return false;
    return true;
  };
  for (const e of edits) {
    const i0 = idx(e.t),
      a = i0 - W0,
      b = i0 + W1;
    const row = {
      edit: e.label,
      zone: e.zone,
      ok: e.ok,
      maxJump: +maxJump(a, b).toFixed(5),
      longestQuietRun: longestQuiet(a, b),
      rmsBefore: +rms(i0 - Math.round(0.1 * sr), i0).toFixed(4),
      rmsAfter: +rms(i0 + Math.round(0.06 * sr), i0 + Math.round(0.2 * sr)).toFixed(4),
    };
    row.jumpVsControlMax = +(row.maxJump / ref).toFixed(3);
    if (e.zone === "in") {
      let resp = null;
      const lim = Math.min(n - 130, i0 + Math.round(0.4 * sr)),
        s = i0 - Math.round(0.05 * sr);
      if (e.label.includes("plug ECHO Out L -> OUT L back")) {
        for (let i = i0; i < lim; i++)
          if (Math.abs(L[i]) > 1e-4) {
            resp = ((i - i0) / sr) * 1000;
            break;
          }
      } else if (e.label.includes("unplug")) {
        for (let i = s; i < lim; i++)
          if (quiet(L, i)) {
            resp = ((i - i0) / sr) * 1000;
            break;
          }
      } else if (e.label.includes("move ECHO Out R")) {
        for (let i = s; i < lim; i++)
          if (quiet(R, i)) {
            resp = ((i - i0) / sr) * 1000;
            break;
          }
      } else if (e.label.includes("remove ECHO")) {
        for (let i = s; i < lim; i++)
          if (quiet(L, i) && quiet(R, i)) {
            resp = ((i - i0) / sr) * 1000;
            break;
          }
      }
      row.changeAfterMs = resp === null ? null : +resp.toFixed(2);
    }
    out.edits.push(row);
  }
  out.summary = {
    controlMaxJump: ref,
    outsideEdits: out.edits.filter((e) => e.zone === "out").length,
    outsideMaxJump: Math.max(...out.edits.filter((e) => e.zone === "out").map((e) => e.maxJump)),
    outsideWorstRatio: Math.max(...out.edits.filter((e) => e.zone === "out").map((e) => e.jumpVsControlMax)),
    outsideLongestQuietRun: Math.max(...out.edits.filter((e) => e.zone === "out").map((e) => e.longestQuietRun)),
    controlLongestQuietRun: Math.max(A.longestQuietRun, B.longestQuietRun),
  };
  return out;
})().then(
  (x) => (window.__m = JSON.stringify(x)),
  (e) => (window.__m = "ERR " + e + e.stack),
);
("started");
