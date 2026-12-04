/** Beat This! PCM-to-beat inference, with verified lazy model acquisition.
 * Reads: caller-owned ONNX Runtime/fetch, pinned model metadata, reference DSP and DBN.
 * No Python, DOM, npm runtime dependency or audiorective types are required.
 */
import { MODELS } from "./models.js";
import { CHUNK, FrameAssembler, chunkInput, chunkStarts } from "./frames.js";
import { MEL_BANDS, MODEL_SAMPLE_RATE, logMelFrames, melFrameCount } from "./mel.js";
import { beatsFromLogits } from "./peaks.js";
import { dbnBeatsFromLogits } from "./dbn.js";

export { MODELS } from "./models.js";
export const SAMPLE_RATE = MODEL_SAMPLE_RATE;
const nextTask = () => new Promise((resolve) => setTimeout(resolve, 0));
const checkAbort = (signal) => signal?.throwIfAborted();

function requirePostprocessing(value) {
  if (value !== "minimal" && value !== "dbn")
    throw new RangeError("postprocessing must be minimal or dbn");
  return value;
}

function requireAudio(audio) {
  if (!(audio instanceof Float32Array) || !audio.length)
    throw new TypeError("audio must be a nonempty Float32Array of mono PCM at 22050 Hz");
  for (const sample of audio) if (!Number.isFinite(sample))
    throw new TypeError("audio must contain only finite samples");
}

async function verifiedDownload(url, expected, send, signal, report) {
  checkAbort(signal);
  const response = await send(url, { signal });
  if (!response.ok) throw new Error(`Beat This! model request failed: HTTP ${response.status}`);
  const bytes = new Uint8Array(await response.arrayBuffer());
  checkAbort(signal);
  if (!globalThis.crypto?.subtle) throw new Error("SHA-256 requires Web Crypto (HTTPS or localhost)");
  const digest = [...new Uint8Array(await crypto.subtle.digest("SHA-256", bytes))]
    .map((n) => n.toString(16).padStart(2, "0")).join("");
  checkAbort(signal);
  if (digest !== expected) throw new Error("Beat This! model SHA-256 mismatch");
  report?.({ stage: "model", fraction: 1 });
  return bytes;
}

/** Create a reusable, lazy tracker. The host supplies decoded mono PCM at SAMPLE_RATE. */
export function createBeatThis(options = {}) {
  const { ort, model = "small0", modelUrl, modelSha256, executionProviders = ["wasm"] } = options;
  const postprocessing = requirePostprocessing(options.postprocessing === undefined ? "minimal" : options.postprocessing);
  if (!ort?.InferenceSession?.create || typeof ort.Tensor !== "function")
    throw new TypeError("Provide the caller's ONNX Runtime module as ort");
  const selected = MODELS[model];
  if (!selected) throw new RangeError("model must be small0 or final0");
  if (modelUrl !== undefined && modelSha256 === undefined)
    throw new TypeError("A custom modelUrl requires its explicit modelSha256");
  const expected = modelSha256 ?? selected.sha256;
  if (typeof expected !== "string" || !/^[a-f0-9]{64}$/.test(expected))
    throw new TypeError("modelSha256 must be a lowercase SHA-256 digest");
  if (!Array.isArray(executionProviders) || !executionProviders.length)
    throw new TypeError("executionProviders must be a nonempty array");
  const send = options.fetch ?? globalThis.fetch;
  if (typeof send !== "function") throw new TypeError("Provide fetch in this environment");
  let session;
  let busy = false;

  async function getSession(signal, report) {
    if (session) return session;
    report?.({ stage: "model", fraction: 0 });
    const bytes = await verifiedDownload(modelUrl ?? selected.url, expected, send, signal, report);
    const created = await ort.InferenceSession.create(bytes, { executionProviders });
    try {
      checkAbort(signal);
      if (JSON.stringify(created.inputNames) !== '["spect"]' ||
          JSON.stringify(created.outputNames) !== '["beat","downbeat"]')
        throw new Error("Unexpected Beat This! tensor names or output order");
    } catch (error) {
      await created.release?.();
      throw error;
    }
    session = created;
    return session;
  }

  return {
    async analyze(audio, analyzeOptions = {}) {
      if (busy) throw new Error("Beat This! is busy; await the current operation first");
      const selectedPostprocessing = requirePostprocessing(
        analyzeOptions.postprocessing === undefined ? postprocessing : analyzeOptions.postprocessing);
      requireAudio(audio);
      const { signal } = analyzeOptions;
      checkAbort(signal);
      const report = analyzeOptions.onProgress ?? options.onProgress;
      busy = true;
      try {
        const current = await getSession(signal, report);
        checkAbort(signal);
        const frames = melFrameCount(audio.length);
        const spect = new Float32Array(frames * MEL_BANDS);
        for (let from = 0; from < frames; from += CHUNK) {
          checkAbort(signal);
          const to = Math.min(frames, from + CHUNK);
          spect.set(logMelFrames(audio, from, to), from * MEL_BANDS);
          report?.({ stage: "spectrogram", fraction: to / frames });
          await nextTask();
        }
        const assembler = new FrameAssembler(frames);
        const starts = chunkStarts(frames);
        for (let i = 0; i < starts.length; i++) {
          checkAbort(signal);
          const { rows, data } = chunkInput(spect, frames, starts[i]);
          const input = new ort.Tensor("float32", data, [1, rows, MEL_BANDS]);
          let outputs;
          try {
            outputs = await current.run({ spect: input });
            checkAbort(signal);
            for (const name of ["beat", "downbeat"]) {
              const tensor = outputs[name];
              if (!(tensor?.data instanceof Float32Array) || tensor.data.length !== rows ||
                  (tensor.dims && JSON.stringify(tensor.dims) !== JSON.stringify([1, rows])))
                throw new Error(`Invalid Beat This! ${name} tensor`);
              for (const value of tensor.data) if (!Number.isFinite(value))
                throw new Error(`Non-finite Beat This! ${name} logits`);
            }
            assembler.add(starts[i], outputs.beat.data, outputs.downbeat.data);
          } finally {
            input.dispose?.();
            for (const value of new Set(Object.values(outputs ?? {}))) value.dispose?.();
          }
          report?.({ stage: "inference", fraction: (i + 1) / starts.length });
          await nextTask();
        }
        checkAbort(signal);
        const postprocess = selectedPostprocessing === "dbn" ? dbnBeatsFromLogits : beatsFromLogits;
        const times = postprocess(assembler.beat, assembler.downbeat);
        checkAbort(signal);
        return { ...times,
          beatLogits: assembler.beat, downbeatLogits: assembler.downbeat,
          fps: 50, durationSeconds: audio.length / SAMPLE_RATE };
      } finally {
        busy = false;
      }
    },
    async dispose() {
      if (busy) throw new Error("Beat This! is busy; await the current operation first");
      busy = true;
      const previous = session;
      session = undefined;
      try { await previous?.release?.(); } finally { busy = false; }
    },
  };
}
