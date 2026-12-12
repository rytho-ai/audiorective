// P3 verification script (independent verifier). Evaluated in the page of http://127.0.0.1:5406 with `agent-browser eval --stdin`; load lib.js (then cap.js, bat.js) first. Not imported by the app.
(async () => {
  const app = window.__exam.app,
    ctx = app.ctx,
    bank = app.chain.voices,
    SR = 48000;
  const before = app.results.length;
  const tab = P3.tab(app.drawn, 0.25);
  for (let k = 0; k < 5; k++) {
    const F = Math.round((ctx.currentTime + 0.25) * SR);
    const cs = new ConstantSourceNode(ctx, { offset: 0 });
    const sgn = k % 2 ? -1 : 1;
    cs.offset.setValueAtTime(0, 0);
    cs.offset.setValueAtTime(0.3 * sgn, F / SR);
    cs.offset.setValueAtTime(0.3 * sgn, F / SR + 0.12);
    cs.offset.linearRampToValueAtTime(0, F / SR + 0.4);
    cs.connect(bank.meter, 0, 0);
    cs.start();
    bank.replace(900000 + k, Float32Array.from(tab), F);
    await new Promise((r) => setTimeout(r, 700));
    cs.stop();
    cs.disconnect();
  }
  const inj = app.results.slice(before).map((r) => +r.ratio.toFixed(2));
  await new Promise((r) => setTimeout(r, 600));
  return JSON.stringify({
    resultsDuringTest: inj,
    last20: app.results.slice(-20).map((r) => +r.ratio.toFixed(2)),
    status: document.body.innerText.match(/替換[^\n]*/)?.[0],
  });
})();
