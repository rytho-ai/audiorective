import { AudioProcessor, Cell, Param, Sampler } from "@audiorective/core";
import { Clock, CycleBarRuler, LinearBarRuler, Timeline, type CycleBarPoint, type TickSource } from "@audiorective/clock";
import type { DrumKit, DrumVoiceId } from "./drumKit";
import { PATTERN_PRESETS, SOFT_VELOCITY, type PatternPreset } from "./presets";
import { DEFAULT_PATTERN_LENGTH, STEPS_PER_BAR } from "./stepFromPattern";

/**
 * Two rulers, two questions, one timeline — rulers are stateless, so stacking
 * them costs nothing:
 *
 * - `pattern` is the scheduling coordinate. Its cycle length *is* the pattern
 *   length, so a grid point's `step` indexes the pattern array directly.
 * - `bar` is the display coordinate: absolute bars counted forever, for the
 *   `bar : beat` readout, which a cycling ruler deliberately can't give.
 */
type SequencerRulers = { bar: LinearBarRuler; pattern: CycleBarRuler };

export interface DrumTrack {
  readonly id: DrumVoiceId;
  readonly label: string;
  readonly sampler: Sampler;
  readonly pattern: Cell<boolean[]>;
  /** Per-step level, 0..1, read only where `pattern` is on. Defaults to 1 everywhere. */
  readonly velocity: Cell<number[]>;
  readonly muted: Param<boolean>;
}

export interface DrumMachineOptions {
  audioContext: AudioContext;
  kit: DrumKit;
  bpm?: number;
  /**
   * Steps in one pass of the pattern. Drives both the cycle ruler's division
   * and the pattern array length, so the two can't drift apart — a 32 here
   * gives a two-bar pattern with no other change.
   */
  patternLength?: number;
  /**
   * What drives the clock's ticks. Defaults to the clock's own worker timer;
   * an offline render hands in the tick source `renderTimeline` provides, so
   * the same machine schedules a WAV export exactly as it schedules live.
   */
  tickSource?: TickSource;
}

const TRACK_LABELS: Record<DrumVoiceId, string> = {
  kick: "Kick",
  snare: "Snare",
  hat: "Hat",
  clap: "Clap",
};

/** Four-on-the-floor kick, backbeat snare, offbeat hats — legible on press-play. */
const DEFAULT_PATTERNS: Record<DrumVoiceId, number[]> = {
  kick: [0, 4, 8, 12],
  snare: [4, 12],
  hat: [2, 6, 10, 14],
  clap: [],
};

function patternFromSteps(steps: number[], length: number): boolean[] {
  const pattern = Array<boolean>(length).fill(false);
  for (const step of steps) if (step < length) pattern[step] = true;
  return pattern;
}

/**
 * The headless audio core: owns the Timeline, the Clock, and one Sampler per
 * track. No DOM, no framework — runs entirely inside a unit test.
 *
 * Sits on both of the system's axes (see `docs/architecture.md`): an
 * `AudioProcessor` on the space axis — it owns the master gain and four
 * samplers, and exposes `output` — that consumes a `Clock` on the time axis.
 * Holding a clock is the point; reimplementing one would be the error.
 *
 * The whole scheduling story is the `onTick` handler below: iterate the
 * pattern ruler's grid and trigger. No cursors, no modulo, nothing to reset on
 * a transport jump — `step` is derived from position rather than counted, and
 * the ruler folds it into the cycle before handing it over.
 */
export class DrumMachine extends AudioProcessor<{}, {}> {
  readonly tracks: readonly DrumTrack[];
  /** Steps in one pass — the cycle ruler's division and the pattern length. */
  readonly patternLength: number;

  /** Swing 0..0.6: how far, as a fraction of a sixteenth, every off-beat sixteenth is delayed. */
  readonly swing = new Param<number>({ default: 0, min: 0, max: 0.6, label: "Swing" });

  private readonly _master: GainNode;
  private readonly _timeline: Timeline<SequencerRulers>;
  private readonly _patternRuler: CycleBarRuler;
  private readonly _clock: Clock<SequencerRulers>;
  /** Context time `play()` last anchored beat 0 at — before it, nothing of this segment has sounded. */
  private _segmentStart = 0;

  constructor(options: DrumMachineOptions) {
    const { audioContext, kit, bpm = 120, patternLength = DEFAULT_PATTERN_LENGTH, tickSource } = options;
    // Empty params/cells registries: the reactive surface is per-track
    // (`pattern`, `muted` on each DrumTrack) plus `bpm`/`state`, which belong
    // to the Timeline and Clock respectively.
    super(audioContext, () => ({ params: {}, cells: {} }));

    // Not connected to `destination` here -- the caller wires `output`, so the
    // machine can be routed through an EQ, reverb, or mixer like any processor.
    this._master = new GainNode(audioContext, { gain: 0.8 });
    this.patternLength = patternLength;

    const ids: DrumVoiceId[] = ["kick", "snare", "hat", "clap"];
    this.tracks = ids.map((id) => {
      // polyphony > 1 so a fast pattern's tail isn't cut off by its own next hit
      const sampler = new Sampler(audioContext, { sound: kit[id], polyphony: 4 });
      sampler.output.connect(this._master);
      return {
        id,
        label: TRACK_LABELS[id],
        sampler,
        pattern: new Cell(patternFromSteps(DEFAULT_PATTERNS[id], patternLength)),
        velocity: new Cell(Array<number>(patternLength).fill(1)),
        muted: new Param<boolean>({ default: false, label: `${TRACK_LABELS[id]} mute` }),
      };
    });

    // Steps are sixteenths, so the pattern spans `patternLength / STEPS_PER_BAR`
    // bars -- 16 steps is one bar, 32 is two. The cycle region therefore holds
    // exactly one pass of the pattern, which is what makes a grid point's
    // `step` a direct index into it.
    this._patternRuler = new CycleBarRuler({ numerator: 4, denominator: 4, bars: patternLength / STEPS_PER_BAR });
    this._timeline = new Timeline({ audioContext, bpm })
      .addRuler("bar", new LinearBarRuler({ numerator: 4, denominator: 4 }))
      .addRuler("pattern", this._patternRuler);

    this._clock = new Clock({
      timeline: this._timeline,
      tickSource,
      onTick: (window) => {
        // `step` is already folded into the cycle, so it indexes the pattern
        // directly -- and it stays in range across the loop wrap and any seek.
        for (const { when: gridWhen, step } of window.rulers.pattern.grid(patternLength)) {
          // Swing delays odd sixteenths in the scheduled time itself, so it is
          // sample-accurate and follows tempo changes.
          const when = step % 2 === 1 ? gridWhen + this.swing.value * (60 / this._timeline.bpm.value / 4) : gridWhen;
          for (const track of this.tracks) {
            if (track.muted.value) continue;
            if (!track.pattern.value[step]) continue;
            track.sampler.trigger({ when, velocity: track.velocity.value[step] ?? 1 });
          }
        }
      },
    });
  }

  get output(): AudioNode {
    return this._master;
  }

  /** Live tempo (a Param — bind a slider straight to `.value`). */
  get bpm() {
    return this._timeline.bpm;
  }

  /** Reactive transport state, for button labels/disabled states. */
  get state() {
    return this._clock.state;
  }

  /** Reactive bar-ruler reading at the playhead — drives the `bar : beat` readout. */
  get currentBar() {
    return this._timeline.rulers.bar.current;
  }

  /**
   * Reactive pattern-ruler reading at the playhead — refreshed every tick at
   * the render clock, i.e. the position being *scheduled*. For the position
   * being *heard*, see `patternAt`.
   */
  get currentPattern() {
    return this._timeline.rulers.pattern.current;
  }

  /**
   * The pattern-ruler reading at an arbitrary context time — the same pure
   * ruler math `currentPattern` uses, at a time of the caller's choosing. The
   * UI passes the time the listener is hearing (the render clock minus the
   * graph and output latency) so the step highlight lands with the sound
   * rather than with its scheduling. `null` before the segment's start:
   * nothing scheduled in this segment has reached the ear yet.
   */
  patternAt(time: number): CycleBarPoint | null {
    if (time < this._segmentStart) return null;
    return this._patternRuler.at(this._timeline.timeToBeat(time));
  }

  toggleStep(trackId: DrumVoiceId, step: number): void {
    const track = this.tracks.find((t) => t.id === trackId);
    if (!track) return;
    track.pattern.update((draft) => {
      draft[step] = !draft[step];
    });
    // a fresh hit always starts at full level
    track.velocity.update((draft) => {
      draft[step] = 1;
    });
  }

  /** Click cycle for one cell: off -> full -> soft -> off. */
  cycleStep(trackId: DrumVoiceId, step: number): void {
    const track = this.tracks.find((t) => t.id === trackId);
    if (!track) return;
    if (!track.pattern.value[step]) return this.toggleStep(trackId, step);
    if ((track.velocity.value[step] ?? 1) >= 1) {
      track.velocity.update((draft) => {
        draft[step] = SOFT_VELOCITY;
      });
    } else {
      this.toggleStep(trackId, step);
    }
  }

  /** Replace every track's hits with a preset's, instantly and mid-playback. */
  loadPreset(preset: PatternPreset): void {
    for (const track of this.tracks) {
      const spec = preset.tracks[track.id];
      const pattern = Array<boolean>(this.patternLength).fill(false);
      const velocity = Array<number>(this.patternLength).fill(1);
      for (const s of spec?.full ?? []) if (s < this.patternLength) pattern[s] = true;
      for (const s of spec?.soft ?? []) {
        if (s >= this.patternLength) continue;
        pattern[s] = true;
        velocity[s] = SOFT_VELOCITY;
      }
      track.pattern.value = pattern;
      track.velocity.value = velocity;
    }
  }

  /** The id of the preset the current pattern equals exactly, or null once edited. */
  get currentPresetId(): string | null {
    const probe = (p: PatternPreset) =>
      this.tracks.every((track) => {
        const spec = p.tracks[track.id];
        return track.pattern.value.every((on, s) => {
          const full = spec?.full?.includes(s) ?? false;
          const soft = spec?.soft?.includes(s) ?? false;
          if (on !== (full || soft)) return false;
          return !on || (track.velocity.value[s] ?? 1) === (soft ? SOFT_VELOCITY : 1);
        });
      });
    return PATTERN_PRESETS.find(probe)?.id ?? null;
  }

  /** Play from a stop, or resume from a pause — whichever the state calls for. */
  play(): void {
    if (this._clock.state.value === "paused") {
      this._clock.resume();
      return;
    }
    this._segmentStart = this.context.currentTime;
    this._clock.start();
  }

  pause(): void {
    this._clock.pause();
  }

  stop(): void {
    this._clock.stop();
    for (const track of this.tracks) track.sampler.stopAll();
  }

  dispose(): void {
    this._clock.dispose();
    for (const track of this.tracks) track.sampler.dispose();
    this._master.disconnect();
    super.dispose();
  }
}
