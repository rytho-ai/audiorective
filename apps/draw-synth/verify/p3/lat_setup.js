// P3 verification script (independent verifier). Evaluated in the page of http://127.0.0.1:5406 with `agent-browser eval --stdin`; load lib.js (then cap.js, bat.js) first. Not imported by the app.
(async () => {
  const app = window.__exam.app,
    ctx = app.ctx;
  const f0 = P3.V.NOTES[0];
  if (ctx.state !== "running") await ctx.resume();
  P3.lat = { ev: [], ots: [] };
  document.addEventListener(
    "pointerdown",
    (e) => {
      P3.lat.ev.push({ ts: e.timeStamp, now: performance.now(), x: e.clientX, y: e.clientY, ctxT: ctx.currentTime });
    },
    true,
  );
  P3.lat.c = P3.cap(P3.taps.voices, 30);
  P3.lat.c.start();
  P3.lat.iv = setInterval(() => {
    const o = ctx.getOutputTimestamp();
    P3.lat.ots.push([o.contextTime, o.performanceTime, ctx.currentTime, performance.now()]);
  }, 200);
  app.chain.voices.note(99999, 0, 0, f0, 0.9, 1, 0);
  return JSON.stringify({ fm: app.fm, tool: window.shell.getState().tool, out: ctx.outputLatency, base: ctx.baseLatency });
})();
