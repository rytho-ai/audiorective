// P3 verification script (independent verifier). Evaluated in the page of http://127.0.0.1:5406 with `agent-browser eval --stdin`; load lib.js (then cap.js, bat.js) first. Not imported by the app.
(async () => {
  const out = {};
  for (const [k, n] of [
    ["draw", 240],
    ["undo", 240],
    ["preset", 240],
    ["smooth", 240],
  ]) {
    out[k] = await P3.battery({ gen: P3.gens[k], n });
  }
  out["draw_HARD"] = await P3.battery({ gen: P3.gens.draw, n: 240, xf: 1 });
  out["preset_HARD"] = await P3.battery({ gen: P3.gens.preset, n: 240, xf: 1 });
  return JSON.stringify(out, null, 1);
})();
