/**
 * Beat detection for one audio clip, without a view: the part of "Analyze beats" the Waveform tab and the `analyze_beats` MCP tool share.
 * It reads the clip's source, finds the saved result in the cache or runs Beat This! in the Worker, snaps the beats to their hits and builds the grid
 * the studio would save (a trustworthy detection is extended over the whole clip; a weak one is kept as found). It never writes the song.
 */
import { defaultAnalyzerId } from "@audiorective/analysis";
import type { AudioClip } from "@audiorective/daw/project";
import {
  absoluteModelUrl,
  cacheGet,
  cachePut,
  checkModel,
  hashAudio,
  modelAddress,
  effectiveModelSetting,
  parseModelSetting,
  runAnalysis,
  downloadBytes,
  DEFAULT_MODEL_URL,
  type AnalysisResult,
  type AnalysisStage,
  type AnalyzeRun,
} from "./beat-analysis";
import { extendGrid, gridFromAnalysis, gridWeakness, nearest, refineBeats, type BeatGrid, type GridWeakness } from "./beat-grid";

/** Sizes above this ask before downloading (the small model is 10.5 MB; the large one 83 MB). */
export const BIG_MODEL = 30e6;
/** Model URLs the person agreed to download this session. */
export const approvedModels = new Set<string>();

/** The clip's source audio mixed down to mono (the audio a detection and its cache key are made from). */
export async function readClipMono(clip: AudioClip): Promise<Float32Array> {
  const src = clip.stretch?.source ?? clip;
  const channels = src.media ? await src.media.readFrames(src.startFrame, src.frameCount) : src.channels!;
  const mono = new Float32Array(channels[0]!.length);
  for (const ch of channels) for (let i = 0; i < mono.length; i++) mono[i]! += ch[i]!;
  if (channels.length > 1) for (let i = 0; i < mono.length; i++) mono[i]! /= channels.length;
  return mono;
}

/** What `detectClipBeats` found, or why it could not run. */
export type ClipBeats =
  | {
      status: "found";
      /** The grid the studio saves for this detection. */
      grid: BeatGrid;
      /** The model's own answer (beats and downbeats in clip-source seconds, before snapping and extending). */
      result: AnalysisResult;
      /** Why the detection is not trustworthy (too few beats, too short a span, uneven spacing), or null. */
      weakness: GridWeakness | null;
      /** The result came from the cache; the model did not run. */
      cached: boolean;
      /** Seconds of source audio analysed. */
      seconds: number;
    }
  | { status: "model-missing"; url: string; reason: "missing" | "network" }
  /** A model above `BIG_MODEL` that is not the default and the person has not agreed to download. */
  | { status: "needs-approval"; url: string; bytes: number };

export interface DetectHooks {
  /** Receives the running analysis so the caller can cancel it. */
  onRun?(run: AnalyzeRun): void;
  onProgress?(stage: AnalysisStage, fraction: number): void;
  /** The person already agreed to download a large model. */
  confirmed?: boolean;
  /** Called with the mono audio, once read (the tab uses it to show the "reading" stage first). */
  onRead?(): void;
}

/**
 * Detects the beats of `clip` with the model the setting `modelUrl` names (`small0`, `final0`, the default path, or a URL with `#sha256=`; see `parseModelSetting`).
 * `analyzer` is the chosen `catalog("beats")` id: it decides what the default path means and which analyzer runs a custom URL (see `effectiveModelSetting`).
 * Rejects with an error that names the problem when a custom URL has no SHA-256. Rejects with an `AbortError` when the run is cancelled and with the worker's error when the model fails (a model that does not match its SHA-256 included). */
export async function detectClipBeats(clip: AudioClip, modelUrl: string, hooks: DetectHooks = {}, analyzer?: string): Promise<ClipBeats> {
  const src = clip.stretch?.source ?? clip;
  const origin = src.sourceOffset;
  const sr = clip.sampleRate;
  const sourceFrames = src.media ? src.frameCount : src.channels![0]!.length;
  const seconds = sourceFrames / sr;
  modelUrl = effectiveModelSetting(analyzer ?? defaultAnalyzerId("beats"), modelUrl);
  const pinned = modelUrl.trim() === "small0" || modelUrl.trim() === "final0";
  const mono = await readClipMono(clip);
  hooks.onRead?.();
  const hash = `${await hashAudio(mono, sr)}|${pinned ? `pinned:${modelUrl.trim()}` : absoluteModelUrl(modelAddress(modelUrl))}${pinned || !analyzer || analyzer === defaultAnalyzerId("beats") ? "" : `|${analyzer}`}`;
  let result = await cacheGet(hash);
  const cached = !!result;
  if (!result) {
    // a pinned download comes from Hugging Face with a known size; a model by URL is looked up first, so a missing file is reported as missing
    const model = pinned
      ? ({ ok: true, bytes: downloadBytes(parseModelSetting(modelUrl).analyzer) } as const)
      : await checkModel(modelAddress(modelUrl));
    if (!model.ok) return { status: "model-missing", url: modelUrl, reason: model.reason };
    const spec = parseModelSetting(modelUrl, analyzer);
    if (modelUrl !== DEFAULT_MODEL_URL && model.bytes > BIG_MODEL && !hooks.confirmed && !approvedModels.has(modelUrl))
      return { status: "needs-approval", url: modelUrl, bytes: model.bytes };
    approvedModels.add(modelUrl);
    const run = runAnalysis(mono.slice(), sr, spec, (stage, fraction) => hooks.onProgress?.(stage, fraction));
    hooks.onRun?.(run);
    result = await run.result;
    await cachePut(hash, result);
  }
  // snap the model's 20 ms beats to the hits they belong to; downbeats follow their beat
  // fewer than two beats still gives a (weak, empty) grid, so the weak message shows and a tapped tempo can fill it
  const fine = refineBeats(mono, sr, result.beats);
  const down = result.downbeats.map((b) => fine[nearest(result.beats, b)] ?? b);
  // a trustworthy detection is extended over the whole clip (the model misses the edge beats); a weak one is kept as found
  const found = gridFromAnalysis({ ...result, beats: fine, downbeats: down }, origin, hash);
  const weakness = gridWeakness(found.beats, seconds);
  return { status: "found", grid: weakness ? found : extendGrid(found, origin, origin + seconds), result, weakness, cached, seconds };
}
