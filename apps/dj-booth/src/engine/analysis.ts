// engine/analysis.ts: the beat analysis service. One Worker, calls run one after another, each with its own progress cell.
// Progress is real: "model" (first call only) 0-10 %, "spectrogram" 10-20 %, "inference" 20-100 %, from the analyzer's per-call onProgress.
// The result of a call is cached by track key; the default cache is sessionStorage (a reload in the same tab skips the work), and the
// library feature replaces `cache` with its own store.
import type { BeatsResult } from "@audiorective/analysis";
import { pcmFromAudioBuffer, type Cell } from "@audiorective/core";
import type { BeatReply, BeatRequest } from "./beat.worker";
import { gridOf, type BeatGrid } from "./grid";

export interface TrackAnalysis {
  raw: BeatsResult;
  grid: BeatGrid;
  /** worker wall time of the call, model download included on the first one */
  ms: number;
}
export type AnalysisState =
  | { kind: "idle" }
  | { kind: "queued" }
  | { kind: "running"; fraction: number; stage: string }
  | { kind: "done"; analysis: TrackAnalysis }
  | { kind: "failed"; message: string }
  | { kind: "cancelled" };

/** `variant` names how a result was made (model and clean-up, e.g. "small0+dbn"): a result of another variant is a miss */
export interface AnalysisCache {
  get(key: string, variant: string): { raw: BeatsResult; ms: number } | undefined;
  set(key: string, value: { raw: BeatsResult; ms: number }, variant: string): void;
}
export const sessionCache: AnalysisCache = {
  get(key, variant) {
    try {
      const s = sessionStorage.getItem(`dj-booth:beats:${variant}:${key}`);
      return s ? (JSON.parse(s) as { raw: BeatsResult; ms: number }) : undefined;
    } catch {
      return undefined;
    }
  },
  set(key, value, variant) {
    try {
      sessionStorage.setItem(`dj-booth:beats:${variant}:${key}`, JSON.stringify(value));
    } catch {
      /* full: the next load analyses again */
    }
  },
};

const STAGE: Record<string, [number, number]> = { model: [0, 0.1], spectrogram: [0.1, 0.1], inference: [0.2, 0.8] };

export class BeatService {
  cache: AnalysisCache = sessionCache;
  /** model file name under /models/ without extension; changing it takes effect on the next call */
  model = "small0";
  /** how the logits become beats; changing it takes effect on the next call (cached results of the other kind are misses) */
  postprocessing: "dbn" | "peaks" = "dbn";
  /** what a cached result must have been made with */
  get variant(): string {
    return this.postprocessing === "dbn" ? `${this.model}+dbn` : this.model;
  }
  readonly log: { key: string; seconds: number; ms: number; bpm?: number }[] = [];
  private worker = new Worker(new URL("./beat.worker.ts", import.meta.url), { type: "module" });
  private nextId = 1;
  private pending = new Map<
    number,
    { resolve: (r: { raw: BeatsResult; ms: number }) => void; reject: (e: Error) => void; states: Set<Cell<AnalysisState>>; last: AnalysisState }
  >();
  /** one worker job per track: a second request for a track already in flight (a deck and the library queue) shares it */
  private inflight = new Map<string, { id: number; raw: Promise<{ raw: BeatsResult; ms: number }> }>();

  constructor() {
    this.worker.onmessage = (event: MessageEvent<BeatReply>) => {
      const msg = event.data;
      const p = this.pending.get(msg.id);
      if (!p) return;
      if (msg.type === "progress") {
        const [base, span] = STAGE[msg.stage] ?? [0, 1];
        p.last = { kind: "running", fraction: base + span * msg.fraction, stage: msg.stage };
        for (const st of p.states) st.value = p.last;
      } else if (msg.type === "done") {
        this.pending.delete(msg.id);
        p.resolve({ raw: msg.result as BeatsResult, ms: msg.ms });
      } else {
        this.pending.delete(msg.id);
        p.reject(Object.assign(new Error(msg.message), { name: msg.name }));
      }
    };
  }

  /**
   * Analyse a decoded track. `state` is written while the call runs (queued, running N %, done, failed, cancelled). Resolves with the
   * fitted grid; rejects if cancelled, failed, or the beats are too few to fit a grid.
   */
  analyze(key: string, buffer: AudioBuffer, state: Cell<AnalysisState>): { promise: Promise<TrackAnalysis>; cancel: () => void } {
    const finish = (raw: BeatsResult, ms: number): TrackAnalysis => {
      const grid = gridOf(raw);
      if (!grid) throw Object.assign(new Error("too few steady beats to fit a grid"), { name: "NoGrid" });
      return { raw, grid, ms };
    };
    const variant = this.variant;
    const hit = this.cache.get(key, variant);
    if (hit) {
      try {
        const a = finish(hit.raw, hit.ms);
        state.value = { kind: "done", analysis: a };
        return { promise: Promise.resolve(a), cancel() {} };
      } catch {
        /* a stale cache entry: analyse again */
      }
    }
    let job = this.inflight.get(key);
    if (job) {
      // already analysing this track for someone else: follow that job instead of queueing the same work behind it
      const p = this.pending.get(job.id);
      if (p) {
        p.states.add(state);
        state.value = p.last;
      }
    } else {
      const id = this.nextId++;
      const pcm = pcmFromAudioBuffer(buffer);
      // an AudioBuffer's channels cannot be transferred: copy them so the worker owns its own
      const channels = pcm.channels.map((c) => c.slice());
      state.value = { kind: "queued" };
      const states = new Set<Cell<AnalysisState>>([state]);
      const rawJob = new Promise<{ raw: BeatsResult; ms: number }>((resolve, reject) =>
        this.pending.set(id, { resolve, reject, states, last: { kind: "queued" } }),
      );
      const threads =
        Number(new URLSearchParams(location.search).get("threads")) || Math.min(4, Math.max(1, Math.floor((navigator.hardwareConcurrency || 2) / 2)));
      const request: BeatRequest = {
        type: "analyze",
        id,
        channels,
        sampleRate: pcm.sampleRate,
        modelUrl: new URL(`models/beat_this_${this.model}.onnx`, location.href).href,
        postprocessing: this.postprocessing,
        threads,
      };
      this.worker.postMessage(
        request,
        channels.map((c) => c.buffer),
      );
      job = { id, raw: rawJob };
      this.inflight.set(key, job);
      const clear = () => {
        if (this.inflight.get(key) === job) this.inflight.delete(key);
      };
      rawJob.then(
        ({ raw: r, ms }) => {
          // once per job, not once per follower
          this.cache.set(key, { raw: r, ms }, variant);
          this.log.push({ key, seconds: buffer.duration, ms, bpm: r.bpm });
        },
        () => {},
      );
      rawJob.then(clear, clear);
    }
    const shared = job;
    const raw = shared.raw;
    // a cancelled follower never writes its state again (the cell may already belong to the next track on that deck)
    let dropped = false;
    const promise = raw.then(
      ({ raw: r, ms }) => {
        const a = finish(r, ms);
        if (dropped) throw Object.assign(new Error("analysis cancelled"), { name: "AbortError" });
        state.value = { kind: "done", analysis: a };
        return a;
      },
      (e: Error) => {
        throw e;
      },
    );
    promise.catch((e: Error) => {
      if (dropped) return;
      state.value = e.name === "AbortError" ? { kind: "cancelled" } : { kind: "failed", message: e.message };
    });
    // cancelling one follower only stops the shared job when nobody else is waiting for it
    const cancel = () => {
      if (dropped) return;
      dropped = true;
      const p = this.pending.get(shared.id);
      p?.states.delete(state);
      state.value = { kind: "cancelled" };
      if (!p || p.states.size === 0) this.worker.postMessage({ type: "cancel", id: shared.id } satisfies BeatRequest);
    };
    return { promise, cancel };
  }
}
