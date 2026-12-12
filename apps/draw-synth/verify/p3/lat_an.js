// P3 verification script (independent verifier). Evaluated in the page of http://127.0.0.1:5406 with `agent-browser eval --stdin`; load lib.js (then cap.js, bat.js) first. Not imported by the app.
(async () => {
  const app = window.__exam.app,
    SR = 48000,
    f0 = P3.V.NOTES[0];
  clearInterval(P3.lat.iv);
  P3.lat.c.stop();
  const d = await P3.lat.c.dump();
  const a = d.a,
    c0 = d.fr[0];
  // perf <-> frame map from output timestamps (use median offset of (performanceTime - contextTime*1000))
  const offs = P3.lat.ots.map((o) => o[1] - o[0] * 1000).sort((x, y) => x - y);
  const off = offs[Math.floor(offs.length / 2)];
  const perfOfFrame = (F) => off + (F / SR) * 1000;
  // also offset between currentTime and perf (render-side)
  const roff = P3.lat.ots.map((o) => o[3] - o[2] * 1000).sort((x, y) => x - y)[Math.floor(P3.lat.ots.length / 2)];
  const res = [];
  const evs = P3.lat.ev.filter((e, i) => i % 2 === 0); // the preset-next clicks
  for (const e of P3.lat.ev) {
    if (Math.hypot(e.x - 720, e.y - 425) > 1000) continue;
  }
  const nextClicks = P3.lat.ev.filter((e) => e.y < 130 && e.x > 980); // the pill arrows: next = right arrow x~981
  for (const e of nextClicks) {
    const Fr = Math.round(e.ctxT * SR); // frame being rendered at event time
    const b0 = Fr - 14000 - c0,
      b1 = Fr - 3000 - c0;
    if (b0 < 0) continue;
    // complex fit at f0 over the baseline
    let re = 0,
      im = 0,
      n = 0;
    for (let i = b0; i < b1; i++) {
      const ph = (2 * Math.PI * f0 * i) / SR;
      re += a[i] * Math.cos(ph);
      im += a[i] * Math.sin(ph);
      n++;
    }
    re *= 2 / n;
    im *= 2 / n;
    const model = (i) => re * Math.cos((2 * Math.PI * f0 * i) / SR) + im * Math.sin((2 * Math.PI * f0 * i) / SR);
    let base = 0;
    for (let i = b0; i < b1; i++) base = Math.max(base, Math.abs(a[i] - model(i)));
    let hit = -1;
    for (let i = Fr - 3000 - c0; i < Fr + 20000 - c0; i++) {
      if (Math.abs(a[i] - model(i)) > Math.max(3e-3, 6 * base)) {
        hit = i;
        break;
      }
    }
    if (hit < 0) continue;
    const F = hit + c0;
    res.push({
      click: e.ts,
      heardPerf: perfOfFrame(F),
      lat: perfOfFrame(F) - e.ts,
      renderLat: (F / SR) * 1000 + roff - e.ts,
      base,
      framesAfterRenderPos: F - Fr,
    });
  }
  const L = res.map((r) => r.lat),
    R = res.map((r) => r.renderLat);
  return JSON.stringify({
    n: res.length,
    heard: { median: P3.q(L, 0.5), min: Math.min(...L), max: Math.max(...L) },
    renderedOnly: { median: P3.q(R, 0.5), min: Math.min(...R), max: Math.max(...R) },
    baseNoise: Math.max(...res.map((r) => r.base)),
    outputLatencyMs: app.ctx.outputLatency * 1000,
    off,
    roff,
    sample: res.slice(0, 3),
  });
})();
