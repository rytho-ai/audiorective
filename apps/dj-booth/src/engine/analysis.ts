// engine/analysis.ts: the beat analysis service. One Worker, calls run one after another, each with its own progress cell.
// Progress is real, from the analyzers' per-call onProgress: beats are "model" (first call only) 0-9 %, "spectrogram" 9-18 %, "inference"
// 18-90 %; the key (S-KEY, about a second) takes the last 10 %, or 90-95 % with the sound tags (EfficientAT, a few seconds) taking 95-100 %. A call
// returns the beats, the key and the tags; the result is a TrackAnalysis.
// The result of a call is cached by track key; the default cache is sessionStorage (a reload in the same tab skips the work), and the
// library feature replaces `cache` with its own store.
import { defaultAnalyzerId, type BeatsResult } from "@audiorective/analysis";
import { modelChoice } from "./models";
import { pcmFromAudioBuffer, type Cell } from "@audiorective/core";
import type { BeatReply, BeatRequest } from "./beat.worker";
import { gridOf, type BeatGrid } from "./grid";
import type { TrackKey } from "./key";
import type { TrackTag } from "./tags";

export interface TrackAnalysis {
  raw: BeatsResult;
  /** the musical key; absent when the key model could not run */
  key?: TrackKey;
  /** the best sound tags (EfficientAT); absent when tag analysis is off or the tag model could not run */
  tags?: TrackTag[];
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

/** what is cached per track: the beats, the key and how long the beats took */
export interface CachedAnalysis {
  raw: BeatsResult;
  key?: TrackKey;
  tags?: TrackTag[];
  ms: number;
}
/** `variant` names how a result was made (the analyzers and the clean-up, e.g. "small0+dbn+key1", with the tag analyzer's name last when tags are on): a result of another variant is a miss */
export interface AnalysisCache {
  get(key: string, variant: string): CachedAnalysis | undefined;
  set(key: string, value: CachedAnalysis, variant: string): void;
}
export const sessionCache: AnalysisCache = {
  get(key, variant) {
    try {
      const s = sessionStorage.getItem(`dj-booth:beats:${variant}:${key}`);
      return s ? (JSON.parse(s) as CachedAnalysis) : undefined;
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

const STAGE: Record<string, [number, number]> = { model: [0, 0.09], spectrogram: [0.09, 0.09], inference: [0.18, 0.72], key: [0.9, 0.1] };
/** the same with the tag stage after the key */
const STAGE_TAGS: Record<string, [number, number]> = { ...STAGE, key: [0.9, 0.05], tags: [0.95, 0.05] };

/** short names of the catalog ids in a cache variant; they are what the first versions wrote, so existing caches still match */
const VARIANT_NAME: Record<string, string> = {
  "beats/beat-this-small0": "small0",
  "beats/beat-this-final0": "final0",
  "key/s-key": "key1",
  "key/dsp": "keydsp",
  "tags/efficientat": "tags-efficientat",
};

/** what a worker job resolves with */
interface Done extends CachedAnalysis {
  keyMs: number;
  tagsMs: number;
}

export class BeatService {
  cache: AnalysisCache = sessionCache;
  /** the beat analyzer, a `catalog("beats")` id; changing it takes effect on the next call */
  beatModel: string = defaultAnalyzerId("beats");
  /** the key analyzer, a `catalog("key")` id; changing it takes effect on the next call */
  keyModel: string = defaultAnalyzerId("key");
  /** the tag analyzer, a `catalog("tags")` id, or null for no tags; changing it takes effect on the next call */
  tagModel: string | null = defaultAnalyzerId("tags");
  /** how the logits become beats; changing it takes effect on the next call (cached results of the other kind are misses) */
  postprocessing: "dbn" | "peaks" = "dbn";
  /**
   * What a cached result must have been made with: the beat analyzer, its clean-up and the key analyzer, so switching a model analyses
   * again and switching back finds the earlier result. The default models keep the names earlier caches used ("small0+dbn+key1"); the tag analyzer
   * is added last, so a cache written before tags existed (or with tags off) still matches while tags are off, and tracks get tags when they are analysed again.
   */
  get variant(): string {
    const beat = VARIANT_NAME[this.beatModel] ?? this.beatModel;
    const key = VARIANT_NAME[this.keyModel] ?? this.keyModel;
    const tags = this.tagModel ? `+${VARIANT_NAME[this.tagModel] ?? this.tagModel}` : "";
    return `${this.postprocessing === "dbn" ? `${beat}+dbn` : beat}+${key}${tags}`;
  }
  readonly log: { key: string; seconds: number; ms: number; keyMs: number; tagsMs: number; bpm?: number }[] = [];
  private worker = new Worker(new URL("./beat.worker.ts", import.meta.url), { type: "module" });
  private nextId = 1;
  private pending = new Map<
    number,
    { resolve: (r: Done) => void; reject: (e: Error) => void; states: Set<Cell<AnalysisState>>; last: AnalysisState; withTags: boolean }
  >();
  /** one worker job per track: a second request for a track already in flight (a deck and the library queue) shares it */
  private inflight = new Map<string, { id: number; raw: Promise<Done> }>();

  constructor() {
    this.worker.onmessage = (event: MessageEvent<BeatReply>) => {
      const msg = event.data;
      const p = this.pending.get(msg.id);
      if (!p) return;
      if (msg.type === "progress") {
        const [base, span] = (p.withTags ? STAGE_TAGS : STAGE)[msg.stage] ?? [0, 1];
        p.last = { kind: "running", fraction: base + span * msg.fraction, stage: msg.stage };
        for (const st of p.states) st.value = p.last;
      } else if (msg.type === "done") {
        this.pending.delete(msg.id);
        p.resolve({
          raw: msg.result as BeatsResult,
          key: msg.key ?? undefined,
          tags: msg.tags ?? undefined,
          ms: msg.ms,
          keyMs: msg.keyMs,
          tagsMs: msg.tagsMs,
        });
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
    const finish = ({ raw, key, tags, ms }: CachedAnalysis): TrackAnalysis => {
      const grid = gridOf(raw);
      if (!grid) throw Object.assign(new Error("too few steady beats to fit a grid"), { name: "NoGrid" });
      return { raw, key, tags, grid, ms };
    };
    const variant = this.variant;
    const hit = this.cache.get(key, variant);
    if (hit) {
      try {
        const a = finish(hit);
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
      const tagModel = this.tagModel;
      const rawJob = new Promise<Done>((resolve, reject) =>
        this.pending.set(id, { resolve, reject, states, last: { kind: "queued" }, withTags: tagModel !== null }),
      );
      const threads =
        Number(new URLSearchParams(location.search).get("threads")) || Math.min(4, Math.max(1, Math.floor((navigator.hardwareConcurrency || 2) / 2)));
      const request: BeatRequest = {
        type: "analyze",
        id,
        channels,
        sampleRate: pcm.sampleRate,
        beat: modelChoice(this.beatModel),
        key: modelChoice(this.keyModel),
        tags: tagModel ? modelChoice(tagModel) : null,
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
        ({ raw: r, key: k, tags, ms, keyMs, tagsMs }) => {
          // once per job, not once per follower; a result whose key could not be found (model missing, a failed fetch) is used but
          // not stored, so the key is tried again on the next load instead of staying "—" under this variant. Tags are a bonus on top of
          // that: a result without them (the tag model could not be downloaded, say offline) is stored, so the beats are not computed again on every load
          if (k) this.cache.set(key, { raw: r, key: k, tags, ms }, variant);
          this.log.push({ key, seconds: buffer.duration, ms, keyMs, tagsMs, bpm: r.bpm });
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
      ({ raw: r, key: k, tags, ms }) => {
        const a = finish({ raw: r, key: k, tags, ms });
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
