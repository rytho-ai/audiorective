// Key-down to gate, as numbers. Installs a probe worklet (harness only: a raw node outside any processor) on MIDI·CV's Gate jack that reports the
// audio-clock time of every rising gate, and a capture-phase keydown listener. Press keys with real input (cdp4.mjs keydown/keyup), then read
// `await window.__lat()`: per press
//   evToHandler   ms from the event's timestamp to our handler running (browser input queue)
//   gateLead      ms of audio clock from the handler's `currentTime` to the gate's first high sample (what the graph adds: render quantum + scheduling)
//   toDevice      ms from the event timestamp to the moment that sample leaves the audio device, using getOutputTimestamp (includes output latency)
(async () => {
  const { engine } = window.rack;
  const ctx = engine.ctx;
  const kb = engine.modules.get("m1");
  const src = `class P extends AudioWorkletProcessor{constructor(){super();this.h=false}process(i){const x=i[0][0];if(x)for(let k=0;k<x.length;k++){const hi=x[k]>0.5;if(hi&&!this.h)this.port.postMessage({t:(currentFrame+k)/sampleRate});this.h=hi}return true}}registerProcessor('gate-probe',P)`;
  await ctx.audioWorklet.addModule(URL.createObjectURL(new Blob([src], { type: "text/javascript" })));
  const node = new AudioWorkletNode(ctx, "gate-probe", {
    numberOfInputs: 1,
    numberOfOutputs: 0,
    channelCount: 1,
    channelCountMode: "explicit",
    channelInterpretation: "discrete",
  });
  kb.outJacks.gate.connect(node);
  const presses = [];
  const edges = [];
  document.addEventListener(
    "keydown",
    (e) => {
      if (e.key !== "a" || e.repeat) return;
      const now = performance.now();
      presses.push({ evToHandler: now - e.timeStamp, ctxNow: ctx.currentTime, handlerAt: now, ts: e.timeStamp });
    },
    true,
  );
  node.port.onmessage = (m) => {
    const ts = ctx.getOutputTimestamp();
    edges.push({ t: m.data.t, perfOfEdge: ts.performanceTime + (m.data.t - ts.contextTime) * 1000, ts });
  };
  window.__lat = () => {
    const rows = presses.map((p, k) => {
      const e = edges[k];
      if (!e) return null;
      return {
        evToHandler: +p.evToHandler.toFixed(2),
        gateLead: +((e.t - p.ctxNow) * 1000).toFixed(2),
        toDevice: +(e.perfOfEdge - p.ts).toFixed(2),
      };
    });
    return { n: rows.filter(Boolean).length, baseLatency: ctx.baseLatency, outputLatency: ctx.outputLatency, sampleRate: ctx.sampleRate, rows };
  };
  return "latency probe ready";
})();
