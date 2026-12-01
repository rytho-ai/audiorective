/**
 * A pitch-preserving time stretcher (WSOLA) that fits the `WaveStretchProcessor` shape `workspace.prepareAudioClipStretch`
 * borrows: `process(input: AudioBuffer, { ratio, signal }) -> AudioBuffer`. The library ships `TimeStretch` (Rubber Band) but
 * not its WASM binary, so the studio brings its own engine. Time-domain, good for speech/loops, no anchors.
 */
export interface Wsola {
  process(input: AudioBuffer, options: { ratio: number; signal?: AbortSignal }): Promise<AudioBuffer>;
  dispose(): void;
  /** Progress 0..1 of the running job (set by the caller). */
  onProgress?: (fraction: number) => void;
}

const N = 2048; // window
const HS = 512; // synthesis hop (75% overlap)
const TOL = 384; // search range around the nominal analysis position
const STEP = 2; // correlation decimation

export function createWsola(): Wsola {
  const win = new Float32Array(N);
  for (let i = 0; i < N; i++) win[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / N);
  const self: Wsola = {
    dispose() {},
    async process(input, { ratio, signal }) {
      if (!(ratio > 0) || !Number.isFinite(ratio)) throw new RangeError("ratio must be positive");
      const n = input.length;
      const outLen = Math.max(1, Math.round(n * ratio));
      const chCount = input.numberOfChannels;
      const src = Array.from({ length: chCount }, (_, c) => input.getChannelData(c));
      const mono = new Float32Array(n);
      for (const ch of src) for (let i = 0; i < n; i++) mono[i] += ch[i]! / chCount;
      const out = Array.from({ length: chCount }, () => new Float32Array(outLen + N));
      const norm = new Float32Array(outLen + N);
      const frames = Math.ceil(outLen / HS) + 1;
      let prev = 0; // analysis start chosen for the previous frame
      let last = performance.now();
      for (let k = 0; k < frames; k++) {
        if (signal?.aborted) throw new DOMException("stretch cancelled", "AbortError");
        const outPos = k * HS;
        const nominal = Math.round(outPos / ratio);
        let pos = nominal;
        if (k > 0) {
          // the natural continuation of the previous frame; pick the candidate that matches it best
          const target = prev + HS;
          let best = Infinity;
          const lo = Math.max(0, nominal - TOL);
          const hi = Math.min(n - 1, nominal + TOL);
          for (let cand = lo; cand <= hi; cand += 1) {
            let sum = 0;
            for (let i = 0; i < HS; i += STEP) {
              const a = target + i < n ? mono[target + i]! : 0;
              const b = cand + i < n ? mono[cand + i]! : 0;
              sum += Math.abs(a - b);
              if (sum >= best) break;
            }
            if (sum < best) {
              best = sum;
              pos = cand;
            }
          }
        }
        prev = pos;
        for (let c = 0; c < chCount; c++) {
          const o = out[c]!;
          const s = src[c]!;
          for (let i = 0; i < N; i++) {
            const v = pos + i < n ? s[pos + i]! : 0;
            o[outPos + i] += v * win[i]!;
          }
        }
        for (let i = 0; i < N; i++) norm[outPos + i] += win[i]!;
        if (performance.now() - last > 30) {
          self.onProgress?.(k / frames);
          await new Promise((r) => setTimeout(r, 0));
          last = performance.now();
        }
      }
      const result = new AudioBuffer({ length: outLen, numberOfChannels: chCount, sampleRate: input.sampleRate });
      for (let c = 0; c < chCount; c++) {
        const dst = result.getChannelData(c);
        const o = out[c]!;
        for (let i = 0; i < outLen; i++) dst[i] = norm[i]! > 1e-4 ? o[i]! / norm[i]! : 0;
      }
      self.onProgress?.(1);
      return result;
    },
  };
  return self;
}
