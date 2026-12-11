import { describe, expect, test } from "vitest";
import { Clock, renderTimeline } from "@audiorective/clock";
import type { DrumNote } from "../src/shell";
import { createSamplers } from "../src/engine/kit";
import { CLOCK_OPTIONS, createMusic } from "../src/engine/music";
import { CH, LEAD_IN_BEATS, SPB, buildSong } from "../src/engine/song";

// The music is rendered offline by the same pieces the game uses (Kit, MidiClip, Clock with the game's options) and the
// charts are read from the same MidiClip. Where a chart note should sound is checked against the audio itself.

const SR = 48000;
const START = 0.2; // context time of the lead-in's first beat
const SECONDS = 29; // the rim burst at 23.5 s and a margin after the pauses
const STEM = { kick: 0, snare: 1 } as const;

type Run = {
  stems: [Float32Array, Float32Array];
  log: ReturnType<typeof createMusic>["kit"]["log"];
  charts: ReturnType<typeof createMusic>["charts"];
  beatToTime: (b: number) => number;
};

async function render(pause?: { at: number; resumeAt: number }): Promise<Run & { before: (b: number) => number; pausedBeat: number }> {
  let made!: ReturnType<typeof createMusic>;
  let clock!: Clock;
  let before = 0;
  let pausedBeat = Infinity;
  const buffer = await renderTimeline(
    {
      seconds: SECONDS,
      channels: 2,
      sampleRate: SR,
      actions: pause
        ? [
            {
              at: pause.at,
              run: () => {
                before = clock.timeline.beatToTime(0);
                pausedBeat = clock.timeline.timeToBeat(pause.at);
                clock.pause();
              },
            },
            { at: pause.resumeAt, run: () => clock.resume() },
          ]
        : [],
    },
    (ctx, tickSource) => {
      const samplers = createSamplers(ctx);
      const merger = new ChannelMergerNode(ctx, { numberOfInputs: 2 });
      samplers.kick.output.connect(merger, 0, STEM.kick);
      samplers.snare.output.connect(merger, 0, STEM.snare);
      merger.connect(ctx.destination);
      made = createMusic(ctx, samplers);
      clock = new Clock({ context: ctx, tickSource, ...CLOCK_OPTIONS });
      clock.attach(made.clip);
      clock.start(START, -LEAD_IN_BEATS);
    },
  );
  const end = clock.timeline.beatToTime.bind(clock.timeline);
  return {
    stems: [buffer.getChannelData(0), buffer.getChannelData(1)],
    log: made.kit.log,
    charts: made.charts,
    beatToTime: end,
    before: (b: number) => before + b * SPB,
    pausedBeat,
  };
}

/** The first sample at or after `from` that rises above 3 % of the note's own peak, in seconds; null when the stem is silent there */
function onsetAfter(y: Float32Array, from: number): number | null {
  const a = Math.floor(from * SR);
  let peak = 0;
  for (let i = a; i < a + 0.03 * SR && i < y.length; i++) peak = Math.max(peak, Math.abs(y[i]!));
  if (peak < 1e-4) return null;
  for (let i = a; i < y.length; i++) if (Math.abs(y[i]!) > 0.03 * peak) return i / SR;
  return null;
}
/** worst |onset - expected| over the drum notes of the chart that expect() maps, with the notes it could not find */
function drumError(run: Run, upTo: number, expected: (n: DrumNote) => number | null) {
  let worst = 0;
  let missing = 0;
  let checked = 0;
  for (const n of run.charts.drum) {
    if (n.time > upTo) continue;
    const when = expected(n);
    if (when === null) continue;
    const stem = run.stems[n.type === "centre" ? STEM.kick : STEM.snare];
    const at = onsetAfter(stem, when - 0.005);
    checked++;
    if (at === null || Math.abs(at - when) > 0.02) missing++;
    else worst = Math.max(worst, Math.abs(at - when));
  }
  return { worst, missing, checked };
}

describe("one source for the music and the charts", () => {
  test("every chart note is a note of the clip's own list, with the clip's time, and nothing else is charted", () => {
    const { clip, charts } = createMusic(new OfflineAudioContext(1, 128, SR), createSamplers(new OfflineAudioContext(1, 128, SR)));
    const list = new Map(clip.notes.value.map((n) => [n.id, n]));
    const charted = [...charts.drum, ...charts.highway];
    for (const n of charted) expect(n.time).toBeCloseTo(list.get(String(n.id))!.start * SPB, 12);
    const drums = clip.notes.value.filter((n) => n.channel === CH.drums && n.pitch !== 42 && n.pitch !== 49);
    expect(charts.drum.map((n) => n.id).sort()).toEqual(drums.map((n) => n.id).sort());
    expect(clip.notes.value.length).toBe(buildSong().length);
    expect(charts.drum.length).toBe(120);
    expect(charts.highway.length).toBe(85);
  });

  test("on an offline render, every drum chart note sounds within 1 ms of its chart time, and the highway notes are scheduled exactly", async () => {
    const run = await render();
    const t0 = run.beatToTime(0);
    expect(t0).toBeCloseTo(START + LEAD_IN_BEATS * SPB, 9); // the song's beat 0, after the lead-in
    const { worst, missing, checked } = drumError(run, 26, (n) => t0 + n.time);
    expect(checked).toBe(run.charts.drum.filter((n) => n.time <= 26).length); // every one was looked for
    expect(missing).toBe(0);
    expect(worst).toBeLessThan(0.001);

    // the highway: the Kit was handed a note-on at chart time for each charted lead (and accented bass) note
    const lanePc = new Map([
      [9, 0],
      [0, 1],
      [2, 2],
      [4, 3],
      [7, 4],
    ]);
    const live = run.log.filter((e) => !e.cancelled && (e.channel === CH.lead || e.channel === CH.bass));
    let found = 0;
    for (const n of run.charts.highway) {
      if (n.time > 26) continue;
      const hit = live.find((e) => lanePc.get(e.pitch % 12) === n.lane && Math.abs(e.when - (t0 + n.time)) < 1e-6);
      expect(hit, `highway note ${n.id} at ${n.time}`).toBeDefined();
      found++;
    }
    expect(found).toBe(run.charts.highway.filter((n) => n.time <= 26).length);
  });
});

describe("pause and resume lose no notes", () => {
  test("a 1 s pause mid-song: every drum note still sounds exactly once, on the mapping in force when it started", async () => {
    const pauseAt = START + (LEAD_IN_BEATS + 9.1) * SPB; // song beat 9.1, between two kicks
    const run = await render({ at: pauseAt, resumeAt: pauseAt + 1 });
    expect(run.pausedBeat).toBeGreaterThan(9.05);
    expect(run.pausedBeat).toBeLessThan(9.15);
    // beats from the held beat on follow the transport's new anchor (earlier beats are in the past of the resumed timeline)
    const timeOf = (n: DrumNote) => (n.time / SPB < run.pausedBeat ? run.before(n.time / SPB) : run.beatToTime(n.time / SPB));
    expect(run.beatToTime(10) - run.before(10)).toBeGreaterThan(1); // the song moved later by at least the pause
    const { worst, missing, checked } = drumError(run, 22, timeOf);
    expect(checked).toBe(run.charts.drum.filter((n) => n.time <= 22).length);
    expect(missing).toBe(0); // no note dropped by the pause or by the resume re-queue
    expect(worst).toBeLessThan(0.001); // and none moved off its time

    // exactly once: the surviving note-ons of the kick match the kicks of the chart one to one
    const kicks = run.log.filter((e) => !e.cancelled && e.channel === CH.drums && (e.pitch === 36 || e.pitch === 35));
    const chartKicks = run.charts.drum.filter((n) => n.type === "centre" && n.time <= 22);
    for (const n of chartKicks) expect(kicks.filter((e) => Math.abs(e.when - timeOf(n)) < 1e-6)).toHaveLength(1);
  });
});
