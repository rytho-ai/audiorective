// P3 verification script (independent verifier). Evaluated in the page of http://127.0.0.1:5406 with `agent-browser eval --stdin`; load lib.js (then cap.js, bat.js) first. Not imported by the app.
(async () => {
  const app = window.__exam.app;
  P3.lc.m.stop();
  P3.lc.v.stop();
  const dm = await P3.lc.m.dump(),
    dv = await P3.lc.v.dump();
  P3.lc.dm = dm;
  P3.lc.dv = dv;
  return JSON.stringify({ qm: dm.q, qv: dv.q, firstFrame: dm.fr[0], nres: app.results.length, live: window.__exam.live() });
})();
