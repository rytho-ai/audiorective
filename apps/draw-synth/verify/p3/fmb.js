// P3 verification script (independent verifier). Evaluated in the page of http://127.0.0.1:5406 with `agent-browser eval --stdin`; load lib.js (then cap.js, bat.js) first. Not imported by the app.
(async () => {
  const { V, SR } = P3;
  const f0 = V.NOTES[0];
  const J = (n, x) => {
    let s = 0;
    const an = Math.abs(n);
    for (let m = 0; m < 60; m++) {
      let t = Math.pow(x / 2, 2 * m + an);
      let f = 1;
      for (let i = 2; i <= m; i++) f *= i;
      let g = 1;
      for (let i = 2; i <= m + an; i++) g *= i;
      s += ((m % 2 ? -1 : 1) * t) / (f * g);
    }
    return n < 0 && an % 2 ? -s : s;
  };
  const sine = P3.tab(V.sinePoints(), 0);
  const out = [];
  let worstAll = 0;
  for (const ratio of [3.5, 1, 2])
    for (const idx of [1, 2, 4, 7.2]) {
      const x = await P3.render({
        seconds: 0.9,
        notes: [{ at: 100, pc: 0, dec: 1 }],
        repl: [{ at: 1, tab: sine }],
        fm: [{ at: 1, idx, ratio, snap: true }],
      });
      // expected coefficient per |freq| (units of f0): signed sum, all terms sine-phase
      const A0 = 0.85 * 0.9 * 0.5;
      const co = new Map();
      for (let n = -40; n <= 40; n++) {
        const F = 1 + n * ratio;
        const key = Math.round(Math.abs(F) * 1000) / 1000;
        const sgn = F < 0 ? -1 : 1;
        co.set(key, (co.get(key) || 0) + sgn * J(n, idx));
      }
      let maxDb = 0,
        nComp = 0,
        worst = null;
      const rows = [];
      for (const [F, c] of [...co.entries()].sort((a, b) => a[0] - b[0])) {
        if (F < 0.01 || F * f0 > 0.45 * SR) continue;
        const e = A0 * Math.abs(c);
        if (e < A0 * 0.02) continue; // sidebands above 2 % of the carrier amplitude (-34 dB)
        const m = P3.amp(x, 3000, 16384, F * f0);
        const db = 20 * Math.log10(m / e);
        nComp++;
        if (Math.abs(db) > maxDb) {
          maxDb = Math.abs(db);
          worst = { F, db };
        }
      }
      worstAll = Math.max(worstAll, maxDb);
      out.push({ ratio, idx, components: nComp, maxAbsDb: +maxDb.toFixed(4), worst });
    }
  return JSON.stringify({ worstAll, out });
})();
