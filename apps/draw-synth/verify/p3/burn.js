// P3 verification script (independent verifier). Evaluated in the page of http://127.0.0.1:5406 with `agent-browser eval --stdin`; load lib.js (then cap.js, bat.js) first. Not imported by the app.
(async () => {
  const ctx = window.__exam.app.ctx;
  const SRC = `class B extends AudioWorkletProcessor{constructor(){super();this.n=0;} process(){ if(++this.n%400===0){const t=Date.now(); while(Date.now()-t<30);} return true;}} registerProcessor('p3-burn',B);`;
  await ctx.audioWorklet.addModule(URL.createObjectURL(new Blob([SRC], { type: "text/javascript" })));
  const c = P3.cap(P3.taps.master, 15);
  c.start();
  await new Promise((r) => setTimeout(r, 3000));
  const b = new AudioWorkletNode(ctx, "p3-burn", { numberOfInputs: 0, numberOfOutputs: 1 });
  const z = new GainNode(ctx, { gain: 0 });
  b.connect(z);
  z.connect(ctx.destination);
  await new Promise((r) => setTimeout(r, 8000));
  b.disconnect();
  c.stop();
  const d = await c.dump();
  const q = d.q;
  const lag = [];
  for (let i = 0; i < q; i++) lag.push(d.tw[i] - d.tw[0] - (d.fr[i] - d.fr[0]) / 48);
  const gaps = [];
  for (let i = 1; i < q; i++) {
    const g = d.tw[i] - d.tw[i - 1];
    if (g >= 2) gaps.push([i, g]);
  }
  const win = Math.round(48000 / 128);
  const exc = [];
  for (let i = 0; i + win < q; i += win) {
    let mn = 1e9,
      mx = -1e9;
    for (let j = i; j < i + win; j++) {
      mn = Math.min(mn, lag[j]);
      mx = Math.max(mx, lag[j]);
    }
    exc.push(+(mx - mn).toFixed(1));
  }
  const cleanGaps = gaps.filter(([i]) => i < 3 * 375).map((g) => g[1]),
    burnGaps = gaps.filter(([i]) => i >= 3 * 375 + 20).map((g) => g[1]);
  return JSON.stringify({
    clean: { n: cleanGaps.length, max: Math.max(...cleanGaps) },
    overloaded: {
      n: burnGaps.length,
      max: Math.max(...burnGaps),
      over20: burnGaps.filter((g) => g > 20).length,
      over30: burnGaps.filter((g) => g > 30).length,
    },
    excursionPerSecondMs: exc,
  });
})();
