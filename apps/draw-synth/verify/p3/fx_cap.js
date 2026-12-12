// P3 verification script (independent verifier). Evaluated in the page of http://127.0.0.1:5406 with `agent-browser eval --stdin`; load lib.js (then cap.js, bat.js) first. Not imported by the app.
(async () => {
  const secs = window.__FXSECS || 7;
  const cv = P3.cap(P3.taps.voices, secs + 3),
    cd = P3.cap(P3.taps.drums, secs + 3),
    cm = P3.cap(P3.taps.master, secs + 3);
  cv.start();
  cd.start();
  cm.start();
  await new Promise((r) => setTimeout(r, secs * 1000));
  cv.stop();
  cd.stop();
  cm.stop();
  P3.fx = { v: await cv.dump(), d: await cd.dump(), m: await cm.dump() };
  return "captured " + P3.fx.v.q;
})();
