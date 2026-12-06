(async () => {
  const r = rack,
    ctx = r.engine.ctx;
  const take = await r.capture.stop();
  const edits = window.__ev.filter((e) => e.type !== "setValue");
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
  const W0 = Math.round(0.05 * sr),
    W1 = Math.round(0.25 * sr),
    step = Math.round(0.05 * sr);
  const zones = edits.map((e) => [idx(e.t) - Math.round(0.7 * sr), idx(e.t) + Math.round(0.7 * sr)]);
  let cm = 0,
    cq = 0,
    cw = 0;
  for (let a = idx(t0) + Math.round(0.3 * sr); a + W0 + W1 < n; a += step) {
    if (zones.some(([x, y]) => a < y && a + W0 + W1 > x)) continue;
    cm = Math.max(cm, maxJump(a, a + W0 + W1));
    cq = Math.max(cq, longestQuiet(a, a + W0 + W1));
    cw++;
  }
  const rows = edits.map((e) => {
    const i0 = idx(e.t);
    return {
      cmd: e.type,
      ok: e.ok,
      why: e.why,
      maxJump: +maxJump(i0 - W0, i0 + W1).toFixed(5),
      ratio: +(maxJump(i0 - W0, i0 + W1) / cm).toFixed(3),
      longestQuiet: longestQuiet(i0 - W0, i0 + W1),
    };
  });
  return JSON.stringify({ sec: +(n / sr).toFixed(1), controlMaxJump: +cm.toFixed(5), controlWindows: cw, controlLongestQuiet: cq, edits: rows });
})();
