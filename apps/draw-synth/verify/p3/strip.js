// P3 verification script (independent verifier). Evaluated in the page of http://127.0.0.1:5406 with `agent-browser eval --stdin`; load lib.js (then cap.js, bat.js) first. Not imported by the app.
(async () => {
  const app = window.__exam.app,
    sh = window.shell,
    SR = 48000,
    f0 = P3.V.NOTES[0];
  let played = null;
  const o = sh.setPlayedWave.bind(sh);
  sh.setPlayedWave = (a) => {
    played = a ? Array.from(a) : null;
    return o(a);
  };
  // trigger a views refresh by re-pressing the ratio pill twice (7 -> ... ) is intrusive; instead nudge depth slightly via app internals
  app.viewsDirty = true;
  await new Promise((r) => setTimeout(r, 200));
  if (!played) return "no played array";
  const rel = sh.getState().knobs.release;
  const RS = 0.06 + rel * 1.1,
    dec = Math.exp(-6.9 / (RS * SR));
  const c = P3.cap(P3.taps.voices, 8);
  c.start();
  await new Promise((r) => setTimeout(r, 4200));
  c.stop();
  const d = await c.dump();
  const a = d.a;
  const on = [];
  let z = 1e9;
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== 0) {
      if (z >= 3000) on.push(i);
      z = 0;
    } else z++;
  }
  const n0 = on.filter((v) => v > 1000)[0];
  const inc = f0 / SR;
  const dStart = Math.ceil((1 - 0.125) / inc) - 1; // first frame offset where carrier phase wraps to ~0 (ph = 0.125+(d+1)inc = 1)
  const T = 1 / inc;
  const out = {};
  for (const j of [0, 1]) {
    // cycle j begins at frame d0 = n0 + (0.875/inc - 1) + j*T  (fractional)
    const s0 = n0 + (0.875 / inc - 1) + (j + 3) * T; // skip 3 cycles of attack/settling; note modulator phase continues, so cycle parity matters: use j+3 -> parity (j+1)%2
    const x = [];
    for (let k = 0; k < 256; k++) {
      const t = s0 + (k * T) / 256;
      const i = Math.floor(t),
        fr = t - i;
      const v = a[i] * (1 - fr) + a[i + 1] * fr;
      const env = Math.pow(dec, t - n0 - 96);
      x.push(v / (0.45 * env));
    }
    // compare to played (strip) cycle: best of both parities
    const e = (sh) => {
      let m = 0;
      for (let k = 0; k < 256; k++) m = Math.max(m, Math.abs(x[(k + sh + 256) % 256] - played[k]));
      return m;
    };
    let best = 1e9;
    for (let sh = -6; sh <= 6; sh++) best = Math.min(best, e(sh));
    out["cycle" + ((j + 3) % 2)] = { maxAbsDiff: +best.toFixed(3) };
  }
  const pk = Math.max(...played.map(Math.abs));
  return JSON.stringify({ playedPeak: pk, fm: app.fm, out });
})();
