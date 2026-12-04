/** Standalone DDC onset browser entry with verified assets and lazy session ownership.
 * Reads: frontend.js and caller-provided ONNX Runtime; file decoding stays with the host.
 */
import {DEFAULT_THRESHOLD, FRAME_RATE, SAMPLE_RATE, extractFeatures, pickOnsets, validateFrontend} from './frontend.js';

export {DEFAULT_THRESHOLD, FRAME_RATE, SAMPLE_RATE};
// Immutable model/DSP revision; public source snapshots may have later revisions.
export const MODEL = Object.freeze({
  repo: 'openmirlab/ddc-onset-onnx',
  revision: 'f30b26179313a7507fced84afd1767c138993314',
  model: Object.freeze({
    url: 'https://huggingface.co/openmirlab/ddc-onset-onnx/resolve/f30b26179313a7507fced84afd1767c138993314/ddc.onnx',
    sha256: '083c62ab98d0baded129c26da13fbee21574190e17e53ebcb69c33ff2c7d6d2e'
  }),
  frontend: Object.freeze({
    url: 'https://huggingface.co/openmirlab/ddc-onset-onnx/resolve/f30b26179313a7507fced84afd1767c138993314/frontend.json',
    sha256: '1d70a8e97c9528703aeb536aa280277243bd4f7a21f918ab503a07446d204717'
  })
});
const HASH = /^[a-f0-9]{64}$/i;

function abort(signal) {
  if (signal?.aborted) throw signal.reason instanceof Error ? signal.reason : new DOMException('The operation was aborted', 'AbortError');
}
function assetConfig(value, label) {
  if (!value || typeof value.url !== 'string' || !value.url || !HASH.test(value.sha256 ?? '')) throw new TypeError(`${label} requires an explicit URL and SHA256`);
  return value;
}
async function fetchVerified(asset, fetchAsset, signal) {
  abort(signal);
  const response = await fetchAsset(asset.url, {signal});
  if (!response.ok) throw new Error(`DDC asset download failed: HTTP ${response.status}`);
  const bytes = await response.arrayBuffer();
  abort(signal);
  if (!globalThis.crypto?.subtle) throw new Error('SHA256 requires Web Crypto (HTTPS or localhost)');
  const digest = await globalThis.crypto.subtle.digest('SHA-256', bytes);
  const hash = Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, '0')).join('');
  if (hash !== asset.sha256.toLowerCase()) throw new Error('DDC asset SHA256 mismatch');
  return bytes;
}

/** Create a lazy analyzer; analyze/dispose calls must be serialized. */
export function createDDCOnset({ort, model = MODEL.model, frontend = MODEL.frontend, fetch: fetchAsset = globalThis.fetch, executionProviders = ['wasm'], threshold = DEFAULT_THRESHOLD, onProgress} = {}) {
  if (!ort?.InferenceSession?.create || !ort?.Tensor) throw new TypeError('Provide an onnxruntime-web instance');
  assetConfig(model, 'model'); assetConfig(frontend, 'frontend');
  if (typeof fetchAsset !== 'function') throw new TypeError('Provide fetch');
  if (!Number.isFinite(threshold) || threshold < 0 || threshold > 1) throw new RangeError('threshold must be within [0,1]');
  let session, assets, busy = false;
  async function load(signal, progress) {
    progress?.({stage: 'model', fraction: 0});
    const [graph, constants] = await Promise.all([fetchVerified(model, fetchAsset, signal), fetchVerified(frontend, fetchAsset, signal)]);
    const prepared = validateFrontend(JSON.parse(new TextDecoder().decode(constants)));
    abort(signal);
    const created = await ort.InferenceSession.create(new Uint8Array(graph), {executionProviders});
    try {
      abort(signal);
      if (created.inputNames.length !== 1 || created.inputNames[0] !== 'features' || created.outputNames.length !== 1 || created.outputNames[0] !== 'salience') throw new Error('DDC graph contract must be features -> salience');
      progress?.({stage: 'model', fraction: 1});
      assets = prepared;
      return created;
    } catch (error) {await created.release();throw error;}
  }
  return {
    async analyze(audio, {signal, onProgress: progress = onProgress, threshold: perCallThreshold = threshold} = {}) {
      if (busy) throw new Error('DDC is busy; serialize analyze and dispose');
      if (!(audio instanceof Float32Array) || audio.length === 0 || !audio.every(Number.isFinite)) throw new TypeError('audio must be finite nonempty Float32Array mono PCM at 44100 Hz');
      if (!Number.isFinite(perCallThreshold) || perCallThreshold < 0 || perCallThreshold > 1) throw new RangeError('threshold must be within [0,1]');
      busy = true;
      let input, outputs;
      try {
        abort(signal);
        if (!session) session = await load(signal, progress);
        progress?.({stage: 'frontend', fraction: 0});
        const features = extractFeatures(audio, assets, () => abort(signal));
        abort(signal);
        progress?.({stage: 'frontend', fraction: 1});
        input = new ort.Tensor('float32', features.data, [features.frames, 80, 3]);
        progress?.({stage: 'inference', fraction: 0});
        abort(signal);
        outputs = await session.run({features: input});
        abort(signal);
        const output = outputs.salience;
        if (output?.type !== 'float32' || output.dims?.length !== 1 || output.dims[0] !== features.frames || !(output.data instanceof Float32Array) || output.data.length !== features.frames || !output.data.every(v => Number.isFinite(v) && v >= 0 && v <= 1)) throw new Error('DDC output must be finite salience [frames] within [0,1]');
        const salience = new Float32Array(output.data);
        progress?.({stage: 'inference', fraction: 1});
        return {salience, ...pickOnsets(salience, perCallThreshold), sampleRate: SAMPLE_RATE, frameRate: FRAME_RATE, threshold: perCallThreshold, difficulty: 'CHALLENGE'};
      } finally {
        input?.dispose?.();
        if (outputs) for (const value of Object.values(outputs)) value?.dispose?.();
        busy = false;
      }
    },
    async dispose() {
      if (busy) throw new Error('DDC is busy; serialize analyze and dispose');
      busy = true;
      try {if (session) await session.release();session = undefined;assets = undefined;} finally {busy = false;}
    }
  };
}
