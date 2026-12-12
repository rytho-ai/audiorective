// P3 verification script (independent verifier). Evaluated in the page of http://127.0.0.1:5406 with `agent-browser eval --stdin`; load lib.js (then cap.js, bat.js) first. Not imported by the app.
(() => {
  const app = window.__exam.app,
    ctx = app.ctx;
  const tick = () =>
    new Promise((r) => {
      const c = new MessageChannel();
      c.port1.onmessage = () => r();
      c.port2.postMessage(0);
    });
  const waitUntil = async (t) => {
    while (ctx.currentTime < t) {
      if (t - ctx.currentTime > 0.05) await new Promise((r) => setTimeout(r, 20));
      else await tick();
    }
  };
  P3.bar = { done: false };
  (async () => {
    const bpm = app.tl.bpm.value,
      barDur = 240 / bpm,
      sw = app.clockStartWhen;
    const cv = P3.cap(P3.taps.voices, 80),
      cd = P3.cap(P3.taps.drums, 80);
    cv.start();
    cd.start();
    const fr = [0.1, 0.3, 0.5, 0.75, 0.9, 0.97, 0.995, 0.9996, 0.003, 0.02, 0.5, 0.9, 0.985, 0.2];
    const plan = [];
    app.editLog.length = 0;
    let on = false;
    const cur = Math.floor((ctx.currentTime - sw) / barDur) + 1; // start from the next bar
    for (let i = 0; i < fr.length; i++) {
      const n = cur + i;
      const t = sw + n * barDur + fr[i] * barDur;
      await waitUntil(t);
      const before = ctx.currentTime;
      on = !on;
      P3.press(0, on ? 0 : 2);
      plan.push({ i, bar: n, frac: fr[i], intended: t, actualCtx: before, on });
    }
    await waitUntil(sw + (cur + fr.length + 2) * barDur);
    cv.stop();
    cd.stop();
    P3.bar = { done: true, plan, sw, barDur, bpm, editLog: app.editLog.slice(), dv: await cv.dump(), dd: await cd.dump() };
  })();
  return "started bpm=" + app.tl.bpm.value + " sw=" + app.clockStartWhen;
})();
