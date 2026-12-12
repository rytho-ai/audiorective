// P3 verification script (independent verifier). Evaluated in the page of http://127.0.0.1:5406 with `agent-browser eval --stdin`; load lib.js (then cap.js, bat.js) first. Not imported by the app.
(async () => {
  const { V, SR } = P3;
  const f0 = V.NOTES[0];
  const mk = (amps) => {
    const sp = { re: new Float64Array(129), im: new Float64Array(129) };
    amps.forEach((a, i) => {
      sp.re[i + 1] = a * Math.cos(i * 0.7);
      sp.im[i + 1] = a * Math.sin(i * 0.7);
    });
    return sp;
  };
  const meas = async (sp, smooth) => {
    const x = await P3.render({ seconds: 0.6, notes: [{ at: 100, pc: 0, dec: 1 }], repl: [{ at: 1, tab: V.tablesFromSpectrum(sp, smooth, SR) }] });
    const o = [];
    for (let k = 1; k <= 32; k++) o.push(P3.amp(x, 4000, 16384, k * f0));
    return o;
  };
  const base = Array.from({ length: 32 }, (_, i) => (i < 16 ? 0.5 / (i + 1) : 0.01));
  const A = mk(base);
  const b2 = [...base];
  b2[4] = 0.3;
  const B = mk(b2);
  let pk = 0;
  {
    const t = V.tablesFromSpectrum(A, 0, SR);
    for (let n = 0; n < 1024; n++) pk = Math.max(pk, Math.abs(t[n]));
  }
  const mA = await meas(A, 0),
    mB = await meas(B, 0);
  const abs = mA.map((m, k) => 20 * Math.log10(m / (0.45 * base[k]))); // absolute match: output = 0.9*0.5*spoke
  const others = mA.map((m, k) => 20 * Math.log10(mB[k] / m)).filter((_, k) => k !== 4);
  const mS = await meas(A, 0.25),
    mS1 = await meas(A, 1);
  const sm = mS.map((m, k) => +(20 * Math.log10(m / mA[k])).toFixed(2)),
    sm1 = mS1.map((m, k) => +(20 * Math.log10(m / mA[k])).toFixed(1));
  return JSON.stringify({
    peakOfTable: pk,
    absMatchDb: {
      h1_16: [Math.min(...abs.slice(0, 16)), Math.max(...abs.slice(0, 16))].map((v) => +v.toFixed(3)),
      all32: [Math.min(...abs), Math.max(...abs)].map((v) => +v.toFixed(3)),
    },
    othersChangeMaxAbsDb: +Math.max(...others.map(Math.abs)).toFixed(4),
    smooth025_vs_spokes_dB: sm.slice(0, 32),
    smooth1_dB: sm1.slice(0, 16),
  });
})();
