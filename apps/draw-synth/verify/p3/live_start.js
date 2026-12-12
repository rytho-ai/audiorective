// P3 verification script (independent verifier). Evaluated in the page of http://127.0.0.1:5406 with `agent-browser eval --stdin`; load lib.js (then cap.js, bat.js) first. Not imported by the app.
(() => {
  const app = window.__exam.app;
  window.__exam.resetLive();
  P3.lc = { m: P3.cap(P3.taps.master, 40), v: P3.cap(P3.taps.voices, 40), t0: performance.now() };
  P3.lc.m.start();
  P3.lc.v.start();
  P3.lc.resCount0 = app.results.length;
  return "started tool=" + window.shell.getState().tool;
})();
