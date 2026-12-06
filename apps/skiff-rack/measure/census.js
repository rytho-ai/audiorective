// Counts AudioNodes: every constructor is wrapped, every connect/disconnect is mirrored into an edge list,
// and a FinalizationRegistry notes which nodes the garbage collector has taken back.
(() => {
  const C = (window.__census = { created: 0, finalized: 0, byType: {}, edges: [], nodes: new Set(), ids: new WeakMap(), seq: 0, log: [] });
  const fr = new FinalizationRegistry((t) => {
    C.finalized++;
    C.byType[t].fin = (C.byType[t].fin || 0) + 1;
  });
  const names = [
    "GainNode",
    "DelayNode",
    "AnalyserNode",
    "AudioWorkletNode",
    "ChannelMergerNode",
    "ChannelSplitterNode",
    "BiquadFilterNode",
    "OscillatorNode",
    "ConstantSourceNode",
    "AudioBufferSourceNode",
    "DynamicsCompressorNode",
    "WaveShaperNode",
    "StereoPannerNode",
    "PannerNode",
    "ConvolverNode",
    "IIRFilterNode",
    "MediaStreamAudioSourceNode",
    "MediaStreamAudioDestinationNode",
  ];
  for (const n of names) {
    const Orig = window[n];
    if (!Orig) continue;
    window[n] = new Proxy(Orig, {
      construct(t, a, nt) {
        const o = Reflect.construct(t, a, nt);
        C.created++;
        C.byType[n] = C.byType[n] || { created: 0 };
        C.byType[n].created++;
        C.ids.set(o, ++C.seq);
        C.nodes.add(new WeakRef(o));
        fr.register(o, n);
        return o;
      },
    });
  }
  const oc = AudioNode.prototype.connect,
    od = AudioNode.prototype.disconnect;
  AudioNode.prototype.connect = function (dest, out = 0, inp = 0) {
    C.edges.push({ src: new WeakRef(this), dst: new WeakRef(dest), out, inp });
    return oc.apply(this, arguments);
  };
  AudioNode.prototype.disconnect = function (a, b, c) {
    const keep = [];
    for (const e of C.edges) {
      const s = e.src.deref();
      if (s !== this) {
        keep.push(e);
        continue;
      }
      let drop = false;
      if (a === undefined) drop = true;
      else if (typeof a === "number") drop = e.out === a;
      else {
        const d = e.dst.deref();
        if (d === a) {
          drop = b === undefined || e.out === b;
          if (drop && c !== undefined) drop = e.inp === c;
        }
      }
      if (!drop) keep.push(e);
    }
    C.edges = keep;
    return od.apply(this, arguments);
  };
  C.stats = () => {
    // edges whose ends are still alive
    const live = C.edges.filter((e) => e.src.deref() && e.dst.deref());
    const attached = new Set();
    for (const e of live) {
      attached.add(e.src.deref());
      const d = e.dst.deref();
      attached.add(d.constructor && d instanceof AudioNode ? d : d.__owner || d);
    }
    const aliveNodes = [...C.nodes].map((w) => w.deref()).filter(Boolean);
    return {
      created: C.created,
      finalized: C.finalized,
      alive: C.created - C.finalized,
      aliveByRef: aliveNodes.length,
      attachedToGraph: [...attached].filter((x) => x instanceof AudioNode).length,
      liveEdges: live.length,
      byType: Object.fromEntries(Object.entries(C.byType).map(([k, v]) => [k, { created: v.created, alive: v.created - (v.fin || 0) }])),
    };
  };
})();
