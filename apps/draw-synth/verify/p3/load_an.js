// P3 verification script (independent verifier). Evaluated in the page of http://127.0.0.1:5406 with `agent-browser eval --stdin`; load lib.js (then cap.js, bat.js) first. Not imported by the app.
(async () => {
  P3.lcap.stop();
  const d = await P3.lcap.dump();
  P3.ld = d;
  const R = window.P3run;
  const q = d.q;
  let fgap = 0;
  for (let i = 1; i < q; i++) if (d.fr[i] - d.fr[i - 1] !== 128) fgap++;
  const lag = new Float64Array(q);
  for (let i = 0; i < q; i++) lag[i] = d.tw[i] - d.tw[0] - (d.fr[i] - d.fr[0]) / 48;
  // burst gaps
  const gaps = [];
  for (let i = 1; i < q; i++) {
    const g = d.tw[i] - d.tw[i - 1];
    if (g >= 2) gaps.push(g);
  }
  let nan = 0,
    clip = 0,
    pk = 0,
    maxd = 0;
  const a = d.a;
  for (let i = 0; i < a.length; i++) {
    const v = a[i];
    if (!Number.isFinite(v)) nan++;
    const av = Math.abs(v);
    if (av >= 0.9999) clip++;
    if (av > pk) pk = av;
    if (i && Math.abs(v - a[i - 1]) > maxd) maxd = Math.abs(v - a[i - 1]);
  }
  // lag excursion: windowed (1 s) min..max
  const win = Math.round(48000 / 128);
  const exc = [];
  for (let i = 0; i + win < q; i += win) {
    let mn = 1e9,
      mx = -1e9;
    for (let j = i; j < i + win; j++) {
      if (lag[j] < mn) mn = lag[j];
      if (lag[j] > mx) mx = lag[j];
    }
    exc.push(mx - mn);
  }
  const s = R.samples;
  const act = [];
  const res = s.map((x) => x.results);
  for (let i = 1; i < s.length; i++) if (res[i] > res[i - 1]) act.push(i);
  const rf = [...R.raf].sort((x, y) => x - y);
  const last = s[s.length - 1],
    first = s[act[0]];
  return JSON.stringify({
    seconds: (q * 128) / 48000,
    quanta: q,
    nonContiguousQuanta: fgap,
    lagMs: { min: Math.min(...lag), max: Math.max(...lag), end: lag[q - 1] },
    lagWindowExcursionMs: { median: P3.q(exc, 0.5), max: Math.max(...exc) },
    burstGapsMs: {
      n: gaps.length,
      median: P3.q(gaps, 0.5),
      p99: P3.q(gaps, 0.99),
      max: Math.max(...gaps),
      over20: gaps.filter((g) => g > 20).length,
      over30: gaps.filter((g) => g > 30).length,
    },
    out: { nan, clipSamples: clip, peak: pk, maxSampleJump: maxd },
    rAF: {
      n: rf.length,
      median: P3.q(rf, 0.5),
      p99: P3.q(rf, 0.99),
      max: rf[rf.length - 1],
      over50: rf.filter((v) => v > 50).length,
      over100: rf.filter((v) => v > 100).length,
    },
    bank: {
      late: last.late,
      stolen: last.stolen,
      created: last.created,
      freed: last.freed,
      maxSounding: Math.max(...s.map((x) => x.sounding)),
      recvDelta: last.recv - first.recv,
      activeS: s[act[act.length - 1]].t - s[act[0]].t,
      pendingMax: Math.max(...s.map((x) => x.pending)),
    },
    live: window.__exam.live().latencyMs,
    status: document.body.innerText.match(/替換[^\n]*/)?.[0],
  });
})();
