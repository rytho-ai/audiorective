import { cell, readonlyCell, type ReadonlyCell } from "@audiorective/core";
import { LiveLoudness, type LiveLoudnessLevels } from "@audiorective/analysis/live";
import type { Channel } from "@audiorective/effects";

/** Post-fader peak in dBFS of the master output and of each track strip; -Infinity when silent. */
export type WorkspaceLevels = Readonly<{
  /** Post-fader master peak in dBFS, measured after the master volume; -Infinity when silent or the audio context is not running. */
  master: number;
  /** Post-fader peaks in dBFS keyed by opaque track ID, one entry per live track (a track added or removed by `sync()` appears or leaves); each silent track reads -Infinity. They fall to -Infinity when playback stops or the context is suspended. */
  tracks: Readonly<Record<string, number>>;
  /**
   * Loudness of the master output, from a worklet meter that updates about 10 times a second: momentary (400 ms) and short-term (3 s) loudness in LUFS, gated integrated
   * loudness in LUFS since the last `play()` from a stop or `resetLoudness()`, and the true peak in dBTP over the same span. `null` while undefined; momentary and short-term
   * are `null` while the context is not running. The meter is built with the first read, and an offline render workspace never builds it (read the loudness of a render from `renderMixRange` and `renderStems`).
   * Integrated (gated) and the true peak run since the last `play()` that started from a stop or the last `workspace.resetLoudness()`: a `pause()` followed by `play()` keeps integrating, and `stop()` keeps the last integrated value on show until the next fresh `play()` clears it.
   * Loudness is measured on the master only, because a K-weighted worklet meter costs about 0.7% of one CPU core; a track's own loudness comes from `renderStems`, and its live peak stays in `tracks`. A context without AudioWorklet keeps the peaks and reads `null` loudness.
   */
  loudness: LiveLoudnessLevels;
}>;

const NO_LOUDNESS: LiveLoudnessLevels = Object.freeze({ momentaryLUFS: null, shortTermLUFS: null, integratedLUFS: null, truePeakDbTP: null });
const SILENT: WorkspaceLevels = Object.freeze({ master: -Infinity, tracks: Object.freeze({}), loudness: NO_LOUDNESS });

const sameLoudness = (a: LiveLoudnessLevels, b: LiveLoudnessLevels): boolean =>
  a.momentaryLUFS === b.momentaryLUFS &&
  a.shortTermLUFS === b.shortTermLUFS &&
  a.integratedLUFS === b.integratedLUFS &&
  a.truePeakDbTP === b.truePeakDbTP;

/**
 * Samples the master output with its own analysers and reads each track's `Channel` `cells.level`, once per animation frame, into one cell.
 * The loop starts on the first read, so a Workspace nobody meters (an offline render) never builds analysers.
 */
export class LevelMeters {
  private readonly levels = cell<WorkspaceLevels>(SILENT);
  readonly cell: ReadonlyCell<WorkspaceLevels>;
  private stop?: () => void;
  private loudnessMeter?: LiveLoudness;
  private disposed = false;

  constructor(
    private readonly context: BaseAudioContext,
    private readonly master: AudioNode,
    private readonly strips: () => Iterable<readonly [string, Pick<Channel, "cells">]>,
  ) {
    this.cell = readonlyCell(() => {
      this.start();
      return this.levels.value;
    });
  }

  private start(): void {
    if (this.stop || this.disposed || typeof requestAnimationFrame !== "function") return;
    const splitter = new ChannelSplitterNode(this.context, { numberOfOutputs: 2 });
    const analysers = [0, 1].map(() => new AnalyserNode(this.context, { fftSize: 2048, smoothingTimeConstant: 0 }));
    this.master.connect(splitter);
    analysers.forEach((analyser, i) => splitter.connect(analyser, i));
    const data = new Float32Array(analysers[0]!.fftSize);
    // Master only: one K-weighted worklet meter costs about 0.7% of a core, so a meter per track would not scale.
    const loudness = new LiveLoudness(this.context);
    this.loudnessMeter = loudness;
    this.master.connect(loudness.input);
    loudness.ready.catch(() => {}); // a context without AudioWorklet keeps the peaks and reads null loudness
    let frame = 0;
    let stopped = false;
    const tick = () => {
      let peak = 0;
      for (const analyser of analysers) {
        analyser.getFloatTimeDomainData(data);
        for (let i = 0; i < data.length; i++) peak = Math.max(peak, Math.abs(data[i]!));
      }
      const running = this.context.state === "running";
      const master = running && peak > 0 ? 20 * Math.log10(peak) : -Infinity;
      const previous = this.levels.value;
      const measured = loudness.cells.levels.value;
      const loudnessNow: LiveLoudnessLevels = running ? measured : { ...measured, momentaryLUFS: null, shortTermLUFS: null };
      let same = previous.master === master && sameLoudness(previous.loudness, loudnessNow);
      const tracks: Record<string, number> = {};
      let count = 0;
      for (const [id, strip] of this.strips()) {
        const level = running ? strip.cells.level.value : -Infinity;
        tracks[id] = level;
        count++;
        if (previous.tracks[id] !== level) same = false;
      }
      if (!same || count !== Object.keys(previous.tracks).length)
        this.levels.value = Object.freeze({ master, tracks: Object.freeze(tracks), loudness: Object.freeze(loudnessNow) });
      if (!stopped) frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    this.stop = () => {
      stopped = true;
      cancelAnimationFrame(frame);
      this.master.disconnect(splitter);
      splitter.disconnect();
      for (const analyser of analysers) analyser.disconnect();
      this.master.disconnect(loudness.input);
      loudness.dispose();
      this.loudnessMeter = undefined;
    };
  }

  /** Forget the integrated loudness and true peak of the master; a no-op until the cell has been read. */
  resetLoudness(): void {
    if (!this.loudnessMeter) return;
    this.loudnessMeter.reset();
    // the next frame would read the same; do it now so a caller that resets and reads sees the fresh value
    this.levels.value = Object.freeze({ ...this.levels.value, loudness: NO_LOUDNESS });
  }

  dispose(): void {
    this.disposed = true;
    this.stop?.();
    this.stop = undefined;
  }
}
