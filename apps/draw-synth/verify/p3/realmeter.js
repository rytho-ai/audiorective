// P3 verification script (independent verifier). Evaluated in the page of http://127.0.0.1:5406 with `agent-browser eval --stdin`; load lib.js (then cap.js, bat.js) first. Not imported by the app.
(async () => {
  const { V, SR, W } = P3;
  const run = async (xf, to, label) => {
    const slot = 24000,
      n = 64,
      secs = (n * slot + 8000) / SR;
    const ctx = new OfflineAudioContext(1, Math.ceil(secs * SR), SR);
    await ctx.audioWorklet.addModule(URL.createObjectURL(new Blob([P3.variant(xf)], { type: "text/javascript" })));
    await ctx.audioWorklet.addModule(URL.createObjectURL(new Blob([W.METER_SOURCE], { type: "text/javascript" })));
    const bank = new AudioWorkletNode(ctx, "p3-bank-" + xf, { numberOfInputs: 0, numberOfOutputs: 3, outputChannelCount: [1, 1, 1] });
    const meter = new AudioWorkletNode(ctx, "draw-meter", { numberOfInputs: 2, numberOfOutputs: 1, outputChannelCount: [1] });
    bank.connect(meter, 0, 0);
    bank.connect(meter, 2, 1);
    meter.connect(ctx.destination);
    const results = [];
    meter.port.onmessage = (e) => {
      if (e.data.t === "r") results.push(e.data);
    };
    const tA = P3.tab(V.sinePoints()),
      tB = P3.tab(to);
    let id = 0;
    const Fs = [];
    for (let s = 0; s < n; s++) {
      const pc = s % 6,
        k = Math.floor(s / 6),
        base = s * slot + 4000;
      bank.port.postMessage({ t: "s", at: base - 3000 });
      bank.port.postMessage({ t: "n", id: ++id, at: base, pc, f: V.NOTES[pc], vel: 0.9, dec: 1, step: 0 });
      const inc = V.NOTES[pc] / SR;
      let d = Math.ceil(((((k / 11 - 0.125) % 1) + 1) % 1) / inc) + 6000;
      const F = base + d;
      Fs.push(F);
      bank.port.postMessage({ t: "w", id: ++id, at: base + 10, tab: Float32Array.from(tA) });
      bank.port.postMessage({ t: "w", id: ++id, at: F, tab: Float32Array.from(tB) });
    }
    await new Promise((res) => {
      const pid = Math.random();
      bank.port.onmessage = (e) => {
        if (e.data.t === "pong" && e.data.id === pid) res();
      };
      bank.port.postMessage({ t: "p", id: pid });
    });
    await ctx.startRendering();
    await new Promise((r) => setTimeout(r, 200));
    const mine = results.filter((r) => Fs.includes(r.frame));
    const rr = mine.map((r) => r.ratio).filter((v) => v >= 0);
    return {
      label,
      xf,
      measured: rr.length,
      worst: +Math.max(...rr).toFixed(3),
      median: +P3.q(rr, 0.5).toFixed(3),
      flaggedOver1_25: rr.filter((v) => v > 1.25).length,
    };
  };
  const out = [];
  out.push(await run(96, V.presetPoints(2), "real meter, app XF, sine->square"));
  out.push(await run(1, V.presetPoints(2), "real meter, HARD switch, sine->square"));
  out.push(await run(1, V.presetPoints(1), "real meter, HARD switch, sine->saw"));
  out.push(await run(1, V.presetPoints(5), "real meter, HARD switch, sine->organ"));
  return JSON.stringify(out, null, 1);
})();
