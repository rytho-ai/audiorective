/**
 * Recipe preview: the recipe is built as a real project, rendered offline with the library's own mix render (the same path as
 * export), cached per recipe for the session and played as a buffer. One preview at a time; the playhead follows the audio clock.
 */
import { duckerEffect } from "../views/devices/ducker";
import { Workspace } from "@audiorective/daw/runtime";
import type { App } from "../app";
import { renderMixChunked } from "../io/export";
import { buildRecipe, recipeById, type RecipeId } from "./recipes";

export type PreviewState = "idle" | "pending" | "playing" | "failed";

export interface PreviewStatus {
  state: PreviewState;
  /** 0..1 while pending. */
  progress: number;
  /** Playhead 0..1 of the recipe's length while playing. */
  position: number;
  message?: string;
}

export interface Preview {
  status(id: RecipeId): PreviewStatus;
  toggle(id: RecipeId): void;
  stop(): void;
  /** Called whenever any status changed (also every frame while playing). */
  onChange(fn: () => void): () => void;
  dispose(): void;
}

const TAIL_BARS = 1; // rendered after the last bar so the final notes ring out

export function createPreview(app: App): Preview {
  const cache = new Map<string, AudioBuffer>();
  const listeners = new Set<() => void>();
  const failed = new Map<string, string>();
  let wanted: RecipeId | null = null; // the recipe the person last pressed
  let pending: { id: RecipeId; progress: number; abort: AbortController } | null = null;
  let playing: { id: RecipeId; src: AudioBufferSourceNode; t0: number; seconds: number; gain: GainNode } | null = null;
  let raf = 0;
  const analyser = app.ctx.createAnalyser();
  analyser.fftSize = 2048;
  analyser.connect(app.ctx.destination);
  const emit = () => listeners.forEach((fn) => fn());

  // test / console handle: the highest sample of the preview output right now
  const buf = new Float32Array(analyser.fftSize);
  (window as unknown as { startPreview?: unknown }).startPreview = {
    peak() {
      analyser.getFloatTimeDomainData(buf);
      let m = 0;
      for (const v of buf) m = Math.max(m, Math.abs(v));
      return m;
    },
  };

  async function render(id: RecipeId, signal: AbortSignal, onProgress: (f: number) => void): Promise<AudioBuffer> {
    const cached = cache.get(id);
    if (cached) return cached;
    const spec = recipeById(id)!;
    const project = buildRecipe(id, spec.name, app.ctx.sampleRate);
    // a render workspace of its own: no destination, so nothing is heard while it renders and the open song is untouched
    const ws = await Workspace.create(app.ctx, project, { ownsProject: true, effects: [duckerEffect] });
    try {
      const r = await renderMixChunked({ ws, project }, { startBeat: 0, endBeat: (spec.bars + TAIL_BARS) * 4 }, { signal, onProgress });
      if (!("audio" in r)) throw new Error("the recipe changed while it rendered");
      const { channels, sampleRate } = r.audio;
      const out = app.ctx.createBuffer(channels.length, channels[0]!.length, sampleRate);
      channels.forEach((c, i) => out.copyToChannel(c as Float32Array<ArrayBuffer>, i));
      cache.set(id, out);
      return out;
    } finally {
      ws.dispose();
    }
  }

  function frame() {
    if (!playing) return;
    emit();
    raf = requestAnimationFrame(frame);
  }

  function stop() {
    wanted = null;
    pending?.abort.abort();
    pending = null;
    if (playing) {
      const p = playing;
      playing = null;
      cancelAnimationFrame(raf);
      p.src.onended = null;
      try {
        p.src.stop();
      } catch {
        /* already ended */
      }
      p.src.disconnect();
      p.gain.disconnect();
    }
    emit();
  }

  async function start(id: RecipeId) {
    stop();
    wanted = id;
    failed.delete(id);
    void app.ctx.resume(); // inside the click: the browser allows sound now
    const abort = new AbortController();
    pending = { id, progress: 0, abort };
    emit();
    try {
      const buffer = await render(id, abort.signal, (f) => {
        if (pending?.abort === abort) {
          pending.progress = f;
          emit();
        }
      });
      if (wanted !== id || abort.signal.aborted) return; // another recipe was pressed, or stop
      pending = null;
      const src = app.ctx.createBufferSource();
      src.buffer = buffer;
      const gain = app.ctx.createGain();
      gain.gain.value = 1;
      src.connect(gain).connect(analyser);
      const t0 = app.ctx.currentTime + 0.05;
      src.start(t0);
      playing = { id, src, t0, seconds: (recipeById(id)!.bars * 240) / recipeById(id)!.bpm, gain };
      src.onended = () => {
        if (playing?.src === src) stop();
      };
      raf = requestAnimationFrame(frame);
      emit();
    } catch (err) {
      if (abort.signal.aborted || (err instanceof DOMException && err.name === "AbortError")) return;
      console.warn("recipe preview failed (shown on its tile)", err);
      if (pending?.abort === abort) pending = null;
      failed.set(id, err instanceof Error ? err.message : String(err));
      if (wanted === id) wanted = null;
      emit();
    }
  }

  return {
    status(id) {
      if (playing?.id === id) {
        const position = Math.min(1, Math.max(0, (app.ctx.currentTime - playing.t0) / playing.seconds));
        return { state: "playing", progress: 1, position };
      }
      if (pending?.id === id) return { state: "pending", progress: pending.progress, position: 0 };
      const message = failed.get(id);
      if (message !== undefined) return { state: "failed", progress: 0, position: 0, message };
      return { state: "idle", progress: 0, position: 0 };
    },
    toggle(id) {
      if (playing?.id === id || pending?.id === id) stop();
      else void start(id);
    },
    stop,
    onChange(fn) {
      listeners.add(fn);
      return () => void listeners.delete(fn);
    },
    dispose() {
      stop();
      listeners.clear();
      analyser.disconnect();
    },
  };
}
