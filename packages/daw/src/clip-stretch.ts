import { pcmFromAudioBuffer, type PCMData } from "@audiorective/core";
import type { WaveStretchAnchor, WaveStretchProcessor } from "@audiorective/player";
import { normalizeClipAnchors } from "./clip-time-map";
import { adoptRenderedStretch, audioFrameCount, awaitsPitchRender } from "./model";
import type { AudioClip, Project } from "./model";
import { allClips, findAudioClip } from "./project-lookup";
import { takeOpenedStretches } from "./internal/open-stretch";
import type { WarnFn } from "./workspace-warning";

export type PreparedClipStretch = Readonly<{
  /** Commits the prepared audio to its clip and returns it; refuses a clip changed since preparation. */
  apply(): AudioClip;
}>;

/**
 * Renders time-stretched audio clips from their retained source. It owns one cancellable job per
 * clip and hands the result back as a prepared edit; applying it is the caller's undo transaction,
 * and only that step writes to the Project.
 */
export class ClipStretch {
  private readonly jobs = new Map<string, AbortController>();

  constructor(
    private readonly project: () => Project,
    private readonly isDisposed: () => boolean,
  ) {}

  /** Whether a render of the clip is running, the app's own included. */
  busy(clipId: string): boolean {
    return this.jobs.has(clipId);
  }

  /** Abort every running job, such as when the workspace is disposed. */
  abortAll(): void {
    for (const job of this.jobs.values()) job.abort();
  }

  /** Render a clip from its retained source and defer the project mutation to the caller's undo transaction. */
  async prepare(
    clipId: string,
    ratio: number,
    processor?: WaveStretchProcessor,
    options: { signal?: AbortSignal; anchors?: readonly WaveStretchAnchor[] } = {},
    /** Replacing stand-in audio: applying swaps the clip's audio in place, as no Undo step and no new version (`adoptRenderedStretch`). */
    inPlace = false,
  ): Promise<PreparedClipStretch> {
    if (this.isDisposed()) throw new Error("Workspace is disposed.");
    options.signal?.throwIfAborted();
    const clip = findAudioClip(this.project(), clipId);
    if (!clip) throw new Error("Workspace clip stretch needs an audio clip.");
    const source = clip.stretch?.source ?? clip;
    const frames = audioFrameCount(source);
    const outputFrames = Math.round(frames * ratio);
    if (!Number.isFinite(ratio) || ratio <= 0 || outputFrames < 1 || !Number.isSafeInteger(outputFrames))
      throw new RangeError("Workspace clip stretch ratio must produce at least one sample.");
    const anchors = normalizeClipAnchors(options.anchors ?? [], frames, outputFrames);
    const usesRender = ratio !== 1 || anchors.length > 0;
    if (usesRender && !processor) throw new Error("Workspace clip stretch needs a processor.");

    this.jobs.get(clipId)?.abort();
    const job = new AbortController();
    const signal = options.signal ? AbortSignal.any([options.signal, job.signal]) : job.signal;
    this.jobs.set(clipId, job);
    const release = () => {
      signal.removeEventListener("abort", release);
      if (this.jobs.get(clipId) === job) this.jobs.delete(clipId);
    };
    const check = () => {
      signal.throwIfAborted();
      if (this.jobs.get(clipId) !== job || this.isDisposed()) throw new DOMException("Audio clip stretch was cancelled.", "AbortError");
    };
    signal.addEventListener("abort", release, { once: true });
    try {
      check();
      let rendered: PCMData | undefined;
      if (usesRender) {
        const channels = source.media
          ? await source.media.readFrames(source.startFrame, source.frameCount)
          : source.channels.map((channel) => channel.slice());
        check();
        const input = new AudioBuffer({ length: frames, numberOfChannels: channels.length, sampleRate: source.sampleRate });
        channels.forEach((channel, c) => input.copyToChannel(channel as Float32Array<ArrayBuffer>, c));
        const output = await processor!.process(input, { ratio, signal, ...(anchors.length ? { anchors } : {}) });
        rendered = pcmFromAudioBuffer(output);
        check();
      }
      return Object.freeze({
        apply: () => {
          try {
            check();
            if (!inPlace) return this.project().applyAudioClipStretch(clip, ratio, rendered, anchors);
            adoptRenderedStretch(this.project(), clip, rendered!);
            return findAudioClip(this.project(), clipId)!;
          } finally {
            release();
          }
        },
      });
    } catch (error) {
      release();
      throw error;
    }
  }
}

let builtIn: Promise<WaveStretchProcessor | undefined> | undefined;

/**
 * The engine that keeps the pitch of stretched clips: the app's `stretch` option, else the built-in Signalsmith engine, loaded once per page the first time it is
 * needed. Undefined when `warpStretch` is `false` or the engine cannot load; the next call tries again.
 */
export async function stretchProcessorOf(
  options: Readonly<{ stretch?: WaveStretchProcessor; warpStretch?: unknown }>,
): Promise<WaveStretchProcessor | undefined> {
  if (options.stretch) return options.stretch;
  if (options.warpStretch === false) return undefined;
  builtIn ??= import("@audiorective/effects/time-stretch").then(({ TimeStretch }) => TimeStretch.load()).catch(() => (builtIn = undefined));
  return builtIn;
}

/**
 * Opening a file that stretches audio clips: the reader gave each such clip varispeed audio (the right length, the pitch moved with the speed).
 * Every one is rendered pitch-preserving with `stretchProcessorOf(options)`, one after the other, and swapped in place before the song plays; an engine failure on
 * one clip leaves its varispeed audio and warns. Without an engine the clips stay as they are and one warning says how to fix the pitch.
 */
export async function renderOpenedStretches(
  project: Project,
  options: Parameters<typeof stretchProcessorOf>[0],
  warn: WarnFn,
  isDisposed: () => boolean,
): Promise<void> {
  const opened = takeOpenedStretches(project).filter(({ clip }) => findAudioClip(project, clip.id) === clip);
  if (!opened.length) return;
  const processor = await stretchProcessorOf(options);
  if (isDisposed()) return;
  if (!processor) {
    warn(
      `${opened.length} audio ${opened.length === 1 ? "clip is" : "clips are"} time-stretched by the file's warp markers and play with the right length and position ` +
        'but a changed pitch (varispeed), because no stretch engine is available. Install the optional package "signalsmith-stretch", or pass a processor as the `stretch` option, to keep the pitch.',
      "stretch.varispeed",
    );
    return;
  }
  const stretch = new ClipStretch(() => project, isDisposed);
  for (const { clip, name } of opened) {
    try {
      const { ratio, anchors } = clip.stretch!;
      (await stretch.prepare(clip.id, ratio, processor, anchors?.length ? { anchors } : {}, true)).apply();
    } catch (error) {
      if (isDisposed()) return;
      warn(
        `Audio clip "${name}" could not be stretched with the stretch processor (${error instanceof Error ? error.message : String(error)}); ` +
          "it plays with a changed pitch.",
        "stretch.render-failed",
      );
    }
  }
}

/**
 * Gives clips whose `"stretch"` warp was turned off in a running song their pitch back: each plays a changed-pitch stand-in until its render replaces it in place.
 * Renders run one at a time beside playback. A clip edited meanwhile is rendered again as it is now, and one the app is rendering itself is left to the app.
 */
export class PitchRenders {
  private running?: Promise<void>;
  /** Clips whose render failed. An edit makes a new clip object, which is tried again. */
  private readonly failed = new WeakSet<AudioClip>();
  private warnedMissing = false;

  constructor(
    private readonly host: Readonly<{
      project(): Project;
      stretch: ClipStretch;
      /** The app's processor or the built-in one; undefined when there is none. */
      processor(): Promise<WaveStretchProcessor | undefined>;
      warn: WarnFn;
      isDisposed(): boolean;
    }>,
  ) {}

  private next(): (AudioClip & { stretch: NonNullable<AudioClip["stretch"]> }) | undefined {
    if (this.host.isDisposed()) return undefined;
    for (const clip of allClips(this.host.project()))
      if (awaitsPitchRender(clip) && !this.failed.has(clip) && !this.host.stretch.busy(clip.id)) return clip;
    return undefined;
  }

  /** Start rendering the clips that need it, if any and if not already running. */
  start(): void {
    if (this.running || !this.next()) return;
    this.running = this.run().finally(() => {
      this.running = undefined;
      // An edit made after the last look.
      this.start();
    });
  }

  /** Resolves when no clip is waiting for its render. */
  async settled(): Promise<void> {
    this.start();
    while (this.running) await this.running;
  }

  private async run(): Promise<void> {
    // The edit that made the stand-in may still be open; the app may also start its own render of the clip right after it.
    await Promise.resolve();
    for (let clip = this.next(); clip; clip = this.next()) {
      const processor = await this.host.processor();
      if (this.host.isDisposed()) return;
      if (!processor) {
        this.failed.add(clip);
        if (!this.warnedMissing)
          this.host.warn(
            "An audio clip whose warp was turned off plays with a changed pitch (varispeed), because no stretch engine is available: " +
              'install the optional package "signalsmith-stretch", or pass a processor as the `stretch` option.',
            "stretch.varispeed",
          );
        this.warnedMissing = true;
        continue;
      }
      if (this.host.stretch.busy(clip.id) || findAudioClip(this.host.project(), clip.id) !== clip) continue;
      try {
        const { ratio, anchors } = clip.stretch;
        (await this.host.stretch.prepare(clip.id, ratio, processor, anchors?.length ? { anchors } : {}, true)).apply();
      } catch (error) {
        if (this.host.isDisposed()) return;
        // Edited, removed, or taken over by the app while it rendered: look again at the song as it is now.
        if (findAudioClip(this.host.project(), clip.id) !== clip || this.host.stretch.busy(clip.id)) continue;
        this.failed.add(clip);
        this.host.warn(
          `Audio clip "${clip.id}" could not be stretched after its warp was turned off (${error instanceof Error ? error.message : String(error)}); ` +
            "it plays with a changed pitch.",
          "stretch.render-failed",
        );
      }
    }
  }
}
