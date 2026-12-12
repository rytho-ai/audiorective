// P3 verification script (independent verifier). Evaluated in the page of http://127.0.0.1:5406 with `agent-browser eval --stdin`; load lib.js (then cap.js, bat.js) first. Not imported by the app.
(async () => {
  const f0 = P3.V.NOTES[0];
  const c = P3.cap(P3.taps.voices, 8);
  c.start();
  await new Promise((r) => setTimeout(r, 5200));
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
  const spk = window.__spk.slice();
  const res = [];
  for (const o of on.filter((v) => v > 1000).slice(0, 2)) {
    const s = o + 3000,
      len = 8192;
    const amps = [];
    for (let k = 1; k <= 32; k++) amps.push(P3.amp(a, s, len, k * f0));
    res.push(amps);
  }
  return JSON.stringify({ onsets: on, spk, meas: res });
})();
