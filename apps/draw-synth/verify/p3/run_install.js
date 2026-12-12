// P3 verification script (independent verifier). Evaluated in the page of http://127.0.0.1:5406 with `agent-browser eval --stdin`; load lib.js (then cap.js, bat.js) first. Not imported by the app.
(async () => {
  // node counters
  const cnt = { created: {}, connect: 0, disconnect: 0, start: {} };
  const names = [
    "GainNode",
    "AudioWorkletNode",
    "DelayNode",
    "BiquadFilterNode",
    "ConstantSourceNode",
    "OscillatorNode",
    "WaveShaperNode",
    "StereoPannerNode",
    "ChannelMergerNode",
    "ChannelSplitterNode",
    "AnalyserNode",
    "AudioBufferSourceNode",
    "DynamicsCompressorNode",
    "ConvolverNode",
    "IIRFilterNode",
    "PannerNode",
  ];
  for (const n of names) {
    const C = window[n];
    if (!C) continue;
    window[n] = new Proxy(C, {
      construct(t, a, nt) {
        cnt.created[n] = (cnt.created[n] || 0) + 1;
        return Reflect.construct(t, a, nt);
      },
    });
  }
  for (const k of Object.getOwnPropertyNames(BaseAudioContext.prototype))
    if (/^create/.test(k) && typeof BaseAudioContext.prototype[k] === "function") {
      const o = BaseAudioContext.prototype[k];
      BaseAudioContext.prototype[k] = function (...a) {
        cnt.created[k] = (cnt.created[k] || 0) + 1;
        return o.apply(this, a);
      };
    }
  const oc = AudioNode.prototype.connect,
    od = AudioNode.prototype.disconnect;
  AudioNode.prototype.connect = function (...a) {
    cnt.connect++;
    return oc.apply(this, a);
  };
  AudioNode.prototype.disconnect = function (...a) {
    cnt.disconnect++;
    return od.apply(this, a);
  };
  window.P3run = { cnt, samples: [], raf: [], t0: performance.now() };
  const app = window.__exam.app;
  const R = window.P3run;
  let last = performance.now();
  const loop = () => {
    const n = performance.now();
    R.raf.push(n - last);
    last = n;
    if (R.raf.length > 40000) R.raf.shift();
    R.rafId = requestAnimationFrame(loop);
  };
  loop();
  const expected = () => {
    // voices the pattern needs: notes started within the last 0.55 s
    if (!app.playing) return 0;
    const tl = app.tl,
      bpm = tl.bpm.value;
    const beat = tl.timeToBeat(app.ctx.currentTime);
    if (beat < 0) return 0;
    const stepDur = 60 / bpm / 4;
    let c = 0;
    const cur = beat * 4;
    for (let s = Math.floor(cur); s > cur - 0.55 / stepDur - 0; s--) {
      if (s < 0) break;
      const cyc = Math.floor(s / 16),
        st = s % 16;
      const slot = app.pattern.at(cyc)[st];
      if (slot > 0) c++;
    }
    return c;
  };
  R.iv = setInterval(() => {
    const s = app.stats || {};
    const m = performance.memory;
    const ots = app.ctx.getOutputTimestamp();
    R.samples.push({
      t: +((performance.now() - R.t0) / 1000).toFixed(1),
      heap: m.usedJSHeapSize,
      heapTot: m.totalJSHeapSize,
      sounding: s.sounding,
      expected: expected(),
      created: s.created,
      freed: s.freed,
      stolen: s.stolen,
      late: s.late,
      recv: s.recv,
      applied: s.applied,
      dropped: s.dropped,
      pending: s.pending,
      stored: s.stored,
      ended: app.ended.size,
      replInfo: app.replInfo.size,
      results: app.results.length,
      lat: app.latencies.length,
      nodes: Object.values(cnt.created).reduce((a, b) => a + b, 0),
      conn: cnt.connect,
      disc: cnt.disconnect,
      ctxTime: app.ctx.currentTime,
      ots: [ots.contextTime, ots.performanceTime],
      perf: performance.now(),
    });
  }, 1000);
  window.__exam.resetLive();
  return "installed; nodesSoFar=" + JSON.stringify(cnt.created);
})();
