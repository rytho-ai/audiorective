// P3 verification script (independent verifier). Evaluated in the page of http://127.0.0.1:5406 with `agent-browser eval --stdin`; load lib.js (then cap.js, bat.js) first. Not imported by the app.
(() => {
  const app = window.__exam.app,
    lc = P3.lc;
  const res = app.results
    .slice(lc.resCount0)
    .map((r) => r.frame)
    .sort((a, b) => a - b);
  const W = 112;
  const analyse = (d, label) => {
    const x = d.a,
      f0 = d.fr[0];
    const idx = res.map((f) => f - f0).filter((i) => i > 2000 && i < x.length - 2000);
    const ratio = (arr, i, prevEnd, nextStart) => {
      const around = P3.maxD(arr, i, i + W);
      const sB = Math.max(prevEnd, i - 300),
        sA = Math.min(nextStart, i + W + 300);
      if (i - sB < 150 || sA - (i + W) < 150) return -1;
      const b = P3.maxD(arr, sB, i),
        a = P3.maxD(arr, i + W, sA);
      const base = Math.max(a, b);
      return base > 1e-6 ? around / base : -1;
    };
    const rr = [];
    for (let k = 0; k < idx.length; k++) {
      const pe = k ? idx[k - 1] + W : 0,
        ns = k + 1 < idx.length ? idx[k + 1] : 1e12;
      const r = ratio(x, idx[k], pe, ns);
      if (r >= 0) rr.push(r);
    }
    // null: random frames with no replacement within +-W+... use same span rule
    const rs = new Set();
    const nullr = [];
    let tries = 0;
    while (nullr.length < rr.length && tries < 100000) {
      tries++;
      const i = 2000 + Math.floor(Math.random() * (x.length - 4000)); // need no replacement within [i-300,i+W+300]
      let bad = false;
      for (const j of idx) {
        if (j > i - 300 && j < i + W + 300) {
          bad = true;
          break;
        }
      }
      if (bad) continue;
      nullr.push(ratio(x, i, i - 300, i + W + 300));
    }
    const nr = nullr.filter((v) => v >= 0);
    if (!nr.length) nr.push(0);
    const st = (v) => ({
      n: v.length,
      median: +P3.q(v, 0.5).toFixed(3),
      p99: +P3.q(v, 0.99).toFixed(3),
      worst: +Math.max(...v).toFixed(3),
      over1_25: v.filter((z) => z > 1.25).length,
    });
    // positive control: persistent DC step of size s at replacement frames
    const pc = {};
    for (const s of [0.002, 0.005, 0.01, 0.02, 0.05, 0.1]) {
      const y = Float32Array.from(x);
      const hit = [];
      for (let k = 0; k < idx.length; k++) {
        const i = idx[k];
        const end = k + 1 < idx.length ? Math.min(idx[k + 1], i + 1500) : i + 1500;
        for (let j = i; j < end; j++) y[j] += s * (k % 2 ? -1 : 1);
      } // alternate sign so steps do not accumulate
      // after-step the signal returns by -s at 'end' (the next step), fine: measure only around
      let det = 0,
        n = 0;
      for (let k = 0; k < idx.length; k++) {
        const r = ratio(y, idx[k], k ? idx[k - 1] + W : 0, k + 1 < idx.length ? idx[k + 1] : 1e12);
        if (r >= 0) {
          n++;
          if (r > 1.25) det++;
        }
      }
      pc[s] = det + "/" + n;
    }
    return { label, frames: x.length, replacementsMeasured: rr.length, replacement: st(rr), nullRandomFrames: st(nr), injectedStepDetected: pc };
  };
  return JSON.stringify({ master: analyse(lc.dm, "master"), voices: analyse(lc.dv, "voices"), nRes: res.length }, null, 1);
})();
