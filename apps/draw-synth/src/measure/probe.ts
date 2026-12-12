// Opt-in (?count): counts Web Audio nodes created and disconnected by anyone (the app, the library), to check for leaks over a long run.
// `get_state` reports the counts when it is on. Installing patches the node constructors and `disconnect`, so it must run before the engine is built.
const names = [
  "GainNode",
  "AudioBufferSourceNode",
  "OscillatorNode",
  "ConstantSourceNode",
  "DelayNode",
  "WaveShaperNode",
  "BiquadFilterNode",
  "ChannelMergerNode",
  "ChannelSplitterNode",
  "StereoPannerNode",
  "AudioWorkletNode",
  "DynamicsCompressorNode",
  "ConvolverNode",
];
export interface NodeStats {
  created: number;
  disconnectedAll: number;
  collected: number;
  byType: Record<string, number>;
}
export let nodeStats: NodeStats | null = null;

export function installNodeCount(): NodeStats {
  if (nodeStats) return nodeStats;
  const stats: NodeStats = { created: 0, disconnectedAll: 0, collected: 0, byType: {} };
  nodeStats = stats;
  const seen = new WeakSet<object>();
  const reg = new FinalizationRegistry(() => stats.collected++);
  for (const n of names) {
    const Orig = (window as any)[n];
    if (!Orig) continue;
    (window as any)[n] = new Proxy(Orig, {
      construct(t, args, nt) {
        const o = Reflect.construct(t, args, nt);
        stats.created++;
        stats.byType[n] = (stats.byType[n] ?? 0) + 1;
        reg.register(o, 0);
        return o;
      },
    });
  }
  const d = AudioNode.prototype.disconnect;
  AudioNode.prototype.disconnect = function (this: AudioNode, ...a: unknown[]) {
    if (a.length === 0 && !seen.has(this)) {
      seen.add(this);
      stats.disconnectedAll++;
    }
    return (d as any).apply(this, a);
  };
  return stats;
}
