/** Browser S-KEY entry. Reads canonical PCM; the pinned graph owns the VQT. */
export const MODEL = Object.freeze({
  repo: 'openmirlab/skey-onnx',
  revision: '399b821bea196e8ec7b67e66604845a02cd209df',
  file: 'skey.onnx',
  url: 'https://huggingface.co/openmirlab/skey-onnx/resolve/399b821bea196e8ec7b67e66604845a02cd209df/skey.onnx',
  sha256: '3255ada85908d37cc7ba2820e03637cab66558e5748f17542cefb7c9074fea88',
  bytes: 328055,
  sampleRate: 22050,
  opset: 17,
  input: Object.freeze({ name: 'audio', type: 'float32', shape: Object.freeze([1, 'samples']) }),
  output: Object.freeze({ name: 'probs', type: 'float32', shape: Object.freeze([1, 24]) }),
});

const TONICS = ['A', 'Bb', 'B', 'C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#',
  'B', 'C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'Bb'];

function checkAbort(signal) {
  if (signal?.aborted) throw new DOMException('S-KEY analysis aborted', 'AbortError');
}

/** No runtime dependency: inject the application's onnxruntime-web namespace. */
export function createSKey({ ort, modelUrl = MODEL.url, modelSha256,
  fetch: fetchModel = globalThis.fetch, executionProviders = ['wasm'], onProgress } = {}) {
  if (typeof ort?.Tensor !== 'function' || typeof ort?.InferenceSession?.create !== 'function') {
    throw new TypeError('Provide the onnxruntime-web namespace as ort');
  }
  if (typeof modelUrl !== 'string' || !modelUrl) throw new TypeError('modelUrl must be nonempty');
  if (modelUrl !== MODEL.url && modelSha256 === undefined) {
    throw new TypeError('A custom modelUrl requires modelSha256');
  }
  const expectedHash = modelSha256 ?? MODEL.sha256;
  if (typeof expectedHash !== 'string' || !/^[a-f\d]{64}$/i.test(expectedHash)) {
    throw new TypeError('modelSha256 must be a SHA256 hex digest');
  }
  if (typeof fetchModel !== 'function') throw new TypeError('fetch must be a function');
  if (!Array.isArray(executionProviders) || !executionProviders.length) {
    throw new TypeError('executionProviders must be a nonempty array');
  }
  const providers = [...executionProviders];
  let session;
  let busy = false;

  async function load(signal, progress) {
    checkAbort(signal);
    progress?.({ stage: 'model', fraction: 0 });
    checkAbort(signal);
    const response = await fetchModel(modelUrl, { signal });
    if (!response.ok) throw new Error(`S-KEY download failed: HTTP ${response.status}`);
    const bytes = await response.arrayBuffer();
    checkAbort(signal);
    if (!globalThis.crypto?.subtle) throw new Error('SHA256 requires Web Crypto (HTTPS or localhost)');
    const digest = await globalThis.crypto.subtle.digest('SHA-256', bytes);
    const actual = Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, '0')).join('');
    if (actual !== expectedHash.toLowerCase()) throw new Error(`S-KEY SHA256 mismatch: ${actual}`);
    checkAbort(signal);
    const created = await ort.InferenceSession.create(new Uint8Array(bytes), { executionProviders: providers });
    try {
      checkAbort(signal);
      if (created.inputNames.length !== 1 || created.inputNames[0] !== 'audio' ||
          created.outputNames.length !== 1 || created.outputNames[0] !== 'probs') {
        throw new Error('S-KEY model must expose audio -> probs');
      }
      progress?.({ stage: 'model', fraction: 1 });
      return created;
    } catch (error) {
      await created.release();
      throw error;
    }
  }

  return {
    async analyze(audio, { signal, onProgress: progress = onProgress } = {}) {
      if (busy) throw new Error('S-KEY is busy; serialize analyze and dispose calls');
      if (!(audio instanceof Float32Array) || audio.length === 0) {
        throw new TypeError('audio must be a nonempty Float32Array of mono PCM at 22050 Hz');
      }
      for (const value of audio) if (!Number.isFinite(value)) throw new TypeError('audio must be finite');
      busy = true;
      let input;
      let outputs;
      try {
        checkAbort(signal);
        if (!session) session = await load(signal, progress);
        checkAbort(signal);
        progress?.({ stage: 'inference', fraction: 0 });
        checkAbort(signal);
        input = new ort.Tensor('float32', audio, [1, audio.length]);
        outputs = await session.run({ audio: input });
        checkAbort(signal);
        const output = outputs.probs;
        if (output?.type !== 'float32' || output.dims?.length !== 2 ||
            output.dims[0] !== 1 || output.dims[1] !== 24 ||
            !(output.data instanceof Float32Array) || output.data.length !== 24) {
          throw new Error('S-KEY output must be float32 probs [1, 24]');
        }
        const probs = new Float32Array(output.data);
        let sum = 0;
        let keyIndex = 0;
        for (let i = 0; i < probs.length; i++) {
          if (!Number.isFinite(probs[i]) || probs[i] < 0 || probs[i] > 1) {
            throw new Error('S-KEY output contains invalid probabilities');
          }
          sum += probs[i];
          if (probs[i] > probs[keyIndex]) keyIndex = i;
        }
        if (Math.abs(sum - 1) > 1e-4) throw new Error('S-KEY probabilities must sum to 1');
        const nativeTonic = TONICS[keyIndex];
        const mode = keyIndex < 12 ? 'major' : 'minor';
        progress?.({ stage: 'inference', fraction: 1 });
        checkAbort(signal);
        return { probs, keyIndex, key: `${nativeTonic} ${mode === 'major' ? 'Major' : 'minor'}`,
          tonic: nativeTonic === 'Bb' ? 'A#' : nativeTonic, mode, confidence: probs[keyIndex] };
      } finally {
        try {
          const tensors = new Set([input, ...Object.values(outputs ?? {})]);
          for (const tensor of tensors) tensor?.dispose();
        } finally {
          busy = false;
        }
      }
    },
    async dispose() {
      if (busy) throw new Error('S-KEY is busy; serialize analyze and dispose calls');
      busy = true;
      const previous = session;
      session = undefined;
      try { await previous?.release(); } finally { busy = false; }
    },
  };
}
