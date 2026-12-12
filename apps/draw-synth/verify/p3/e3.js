// P3 verification script (independent verifier). Evaluated in the page of http://127.0.0.1:5406 with `agent-browser eval --stdin`; load lib.js (then cap.js, bat.js) first. Not imported by the app.
(async () => {
  const out = {};
  out.morph_0to1 = await P3.battery({ gen: P3.gens.morph, n: 120, step: 8 });
  out.morph_1to0 = await P3.battery({ gen: P3.gens.morphBack, n: 120, step: 8 });
  out.fmDepth = await P3.battery({ gen: P3.gens.fmDepth, n: 240 });
  out.fmRatio = await P3.battery({ gen: P3.gens.fmRatio, n: 240 });
  return JSON.stringify(out);
})();
