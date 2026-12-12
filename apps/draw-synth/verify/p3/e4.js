// P3 verification script (independent verifier). Evaluated in the page of http://127.0.0.1:5406 with `agent-browser eval --stdin`; load lib.js (then cap.js, bat.js) first. Not imported by the app.
(async () => {
  const { V, SR } = P3;
  const TAU = 2 * Math.PI;
  const sine = P3.tab(V.sinePoints(), 0);
  const run = async (kind, n, { hard = false } = {}) => {
    const slot = 24000,
      notes = [],
      stops = [],
      fm = [],
      trials = [];
    const pc = 2,
      inc = V.NOTES[pc] / SR;
    for (let s = 0; s < n; s++) {
      const base = s * slot + 4000,
        F = base + 6000 + Math.floor(Math.random() * 400);
      const RAT = V.RATIOS;
      let ra = RAT[Math.floor(Math.random() * 8)],
        rb = RAT[Math.floor(Math.random() * 8)];
      let da = 8 * Math.random(),
        db = 8 * Math.random();
      if (kind === "depth") {
        rb = ra;
      }
      if (kind === "ratio") {
        db = da;
        if (rb === ra) rb = RAT[(RAT.indexOf(ra) + 3) % 8];
      }
      stops.push(base - 3000);
      fm.push({ at: base - 1000, idx: da, ratio: ra, snap: true });
      notes.push({ at: base, pc, dec: 1 });
      fm.push({ at: F, idx: db, ratio: rb, snap: hard });
      trials.push({ base, F, ra, rb, da, db });
    }
    const secs = (n * slot + 8000) / SR;
    const x = await P3.render({ seconds: secs, notes, stops, fm, repl: [{ at: 1, tab: sine }] });
    // reference: y = 0.5*0.9*0.85*sin(2pi(ph + I/2pi sin(2pi mp))), ph,mp phases with smoothed I,r; hard => snap
    const out = [];
    for (const t of trials) {
      let I = t.da,
        r = t.ra,
        ph = 0.125,
        mp = (0.125 * t.ra) % 1,
        IT = t.da,
        rT = t.ra;
      const len = (F_len = 0);
      const n0 = t.base,
        nEnd = t.F + 5000;
      let maxErr = 0,
        maxD = 0,
        worstBound = 0,
        prev = null,
        ratioBound = 0,
        maxDnoBound = 0,
        maxIr = 0;
      let ref = new Float64Array(nEnd - n0 + 1);
      for (let f = n0; f <= nEnd; f++) {
        if (f === t.F) {
          IT = t.db;
          rT = t.rb;
          if (hard) {
            I = IT;
            r = rT;
          }
        }
        I += (IT - I) * 0.002;
        r += (rT - r) * 0.0015;
        ph += inc;
        if (ph >= 1) ph -= 1;
        mp += r * inc;
        if (mp >= 1) mp -= 1;
        const env = f - n0 < 96 ? (f - n0 + 1) / 96 : 1; // attack counts k++ before use: sample j=0 -> env 1/96
        let pp = ph;
        if ((I * 0.15915494309189535 * 8) / 8 > -1) {
          pp += I * 0.15915494309189535 * Math.sin(TAU * mp);
          pp -= Math.floor(pp);
        }
        ref[f - n0] = 0.5 * 0.9 * env * 0.85 * Math.sin(TAU * pp);
        maxIr = Math.max(maxIr, I * r);
      }
      // compare over event region
      for (let f = t.F - 200; f <= nEnd; f++) {
        const e = Math.abs(x[f] - ref[f - n0]);
        if (e > maxErr) maxErr = e;
      }
      // observed slope vs analytic bound: |dy/dn| <= 0.5*0.9*0.85*TAU*inc*(1 + I*r_inst) (instantaneous), per-sample
      let I2 = t.da,
        r2 = t.ra,
        IT2 = t.da,
        rT2 = t.ra;
      let worstFrac = 0;
      for (let f = n0; f <= nEnd; f++) {
        if (f === t.F) {
          IT2 = t.db;
          rT2 = t.rb;
          if (hard) {
            I2 = IT2;
            r2 = rT2;
          }
        }
        I2 += (IT2 - I2) * 0.002;
        r2 += (rT2 - r2) * 0.0015;
        if (f >= t.F - 200) {
          const d = Math.abs(x[f] - x[f - 1]);
          const bound = 0.5 * 0.9 * 0.85 * TAU * inc * (1 + I2 * r2) * 1.02;
          const fr = d / bound;
          if (fr > worstFrac) worstFrac = fr;
          if (d > maxD) maxD = d;
        }
      }
      const ps = P3.ratioGlobal(x, t.F, 2400, 3000);
      out.push({ maxErr, worstFrac, ratio: ps.ratio, peakProd: maxIr, endProd: Math.max(t.da * t.ra, t.db * t.rb) });
    }
    const sel = (k) => out.map((o) => o[k]);
    return {
      kind,
      hard,
      n,
      maxErrVsAnalytic: Math.max(...sel("maxErr")),
      medianErr: P3.q(sel("maxErr"), 0.5),
      worstSlopeOverBound: +Math.max(...sel("worstFrac")).toFixed(3),
      jumpRatio: {
        worst: +Math.max(...sel("ratio")).toFixed(3),
        median: +P3.q(sel("ratio"), 0.5).toFixed(3),
        over1_25: sel("ratio").filter((v) => v > 1.25).length,
      },
      eventsOverEndpointsProduct: out.filter((o) => o.peakProd > o.endProd * 1.001).length,
    };
  };
  const res = [];
  res.push(await run("both", 240));
  res.push(await run("depth", 120));
  res.push(await run("ratio", 120));
  res.push(await run("both", 120, { hard: true }));
  return JSON.stringify(res, null, 1);
})();
