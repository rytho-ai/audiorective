// P3 verification script (independent verifier). Evaluated in the page of http://127.0.0.1:5406 with `agent-browser eval --stdin`; load lib.js (then cap.js, bat.js) first. Not imported by the app.
(() => {
  const B = P3.bar;
  if (!B.done) return "not done";
  const onsets = (d) => {
    const a = d.a,
      f0 = d.fr[0],
      o = [];
    let z = 1e9;
    for (let i = 0; i < a.length; i++) {
      if (a[i] !== 0) {
        if (z >= 3000) o.push(f0 + i);
        z = 0;
      } else z++;
    }
    return o;
  };
  const ov = onsets(B.dv),
    od = onsets(B.dd);
  const SR = 48000,
    barF = B.barDur * SR;
  const barFrame = (n) => Math.round(B.sw * SR + n * barF);
  const rows = B.plan.map((p, i) => {
    const e = B.editLog[i];
    const effBar = p.bar + 1;
    const exp = barFrame(effBar);
    const near = (arr, f) => {
      let best = null;
      for (const v of arr) {
        if (best === null || Math.abs(v - f) < Math.abs(best - f)) best = v;
      }
      return best;
    };
    const noteOn = near(ov, exp),
      kick = near(od, exp);
    const msBefore = (barFrame(p.bar + 1) / SR - p.actualCtx) * 1000;
    return {
      i,
      editInBar: p.bar,
      fracIntended: p.frac,
      msBeforeNextBarLine: +msBefore.toFixed(1),
      action: p.on ? "add C at step 0" : "clear step 0",
      effectiveBarLogged: e && e.effective,
      expectedBar: effBar,
      expectedFrame: exp,
      firstNoteOnsetMinusExpected: p.on ? noteOn - exp : null,
      nearestNoteOnsetDelta: noteOn === null ? null : noteOn - exp,
      kickOnsetMinusExpected: kick - exp,
      noteInBarOfEdit: ov.some((v) => Math.abs(v - barFrame(p.bar)) < 50),
      noteInEffBar: ov.some((v) => Math.abs(v - exp) < 50),
    };
  });
  return JSON.stringify({ nNoteOnsets: ov.length, nKick: od.length, rows }, null, 0);
})();
