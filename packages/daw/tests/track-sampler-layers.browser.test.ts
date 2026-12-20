import { unzipSync } from "fflate";
import { afterEach, describe, expect, test } from "vitest";
import { Project, Workspace, openWorkspace, renderMixRange, saveWorkspace, type TrackSamplerInput } from "../src";

/**
 * Sustain loops and velocity layers of a saved sampler, measured in offline renders (`renderMixRange`, 120 BPM: a beat is 0.5 s).
 * Numbers measured when the tests were written are in the comments next to the tolerances.
 */
const RATE = 48_000;
const cleanups: Array<() => unknown> = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

/** A sine of `hz` over `from`..`to` seconds of a `seconds`-long sample (silent elsewhere), phase taken from the sample's own time so it is continuous. */
const sine = (hz: number, seconds: number, gain = 0.5, from = 0, to = seconds) =>
  Float32Array.from({ length: Math.round(seconds * RATE) }, (_, i) =>
    i / RATE >= from && i / RATE < to ? gain * Math.sin((2 * Math.PI * hz * i) / RATE) : 0,
  );

const rms = (x: ArrayLike<number>, from: number, to: number) => {
  let sum = 0;
  const a = Math.round(from * RATE);
  const b = Math.min(x.length, Math.round(to * RATE));
  for (let i = a; i < b; i++) sum += x[i] * x[i];
  return Math.sqrt(sum / (b - a));
};
const peak = (x: ArrayLike<number>, from: number, to: number) => {
  let best = 0;
  for (let i = Math.round(from * RATE); i < Math.min(x.length, Math.round(to * RATE)); i++) best = Math.max(best, Math.abs(x[i]));
  return best;
};
const hertz = (data: ArrayLike<number>, from: number, to: number): number => {
  const crossings: number[] = [];
  for (let i = Math.round(from * RATE) + 1; i < Math.round(to * RATE); i++)
    if (data[i - 1] < 0 && data[i] >= 0) crossings.push(i - 1 + -data[i - 1] / (data[i] - data[i - 1]));
  return ((crossings.length - 1) * RATE) / (crossings[crossings.length - 1] - crossings[0]);
};
/** Amplitude of the `hz` component of `x` over `from`..`to` seconds (a Goertzel-style single-bin projection; a sine of amplitude A gives A). */
const bin = (x: ArrayLike<number>, hz: number, from: number, to: number) => {
  const a = Math.round(from * RATE);
  const b = Math.round(to * RATE);
  let re = 0;
  let im = 0;
  for (let i = a; i < b; i++) {
    re += x[i] * Math.cos((2 * Math.PI * hz * i) / RATE);
    im += x[i] * Math.sin((2 * Math.PI * hz * i) / RATE);
  }
  return (2 * Math.hypot(re, im)) / (b - a);
};
const maxDiff = (a: ArrayLike<number>, b: ArrayLike<number>) => {
  let diff = 0;
  for (let i = 0; i < Math.max(a.length, b.length); i++) diff = Math.max(diff, Math.abs((a[i] ?? 0) - (b[i] ?? 0)));
  return diff;
};

/** Renders a track with `sampler` playing `notes` (start and duration in beats); the left channel. */
async function renderNotes(
  sampler: TrackSamplerInput,
  notes: Array<{ pitch: number; velocity?: number; start: number; duration: number }>,
  endBeat = 10,
  options: { reopen?: boolean } = {},
) {
  const project = new Project({ bpm: 120 });
  const track = project.addTrack("Keys", "midi");
  project.addMidiClip(track.id, { duration: endBeat, notes: notes.map((note) => ({ velocity: 1, ...note })) }, 0);
  project.setTrackSampler(track.id, sampler);
  const context = new AudioContext({ sampleRate: RATE });
  let workspace = await Workspace.create(context, project);
  cleanups.push(async () => {
    workspace.dispose();
    await context.close();
    project.dispose();
  });
  const render = async () => {
    const result = await renderMixRange(workspace, {
      expectedVersion: workspace.project.cells.version.value,
      range: { startBeat: 0, endBeat },
      prerollSeconds: 0,
    });
    if (result.status !== "rendered") throw new Error(result.status);
    return Float32Array.from(result.audio.channels[0]);
  };
  const first = await render();
  if (!options.reopen) return { audio: first };
  const bytes = await saveWorkspace(workspace);
  const reopened = await openWorkspace(context, bytes);
  cleanups.push(() => reopened.dispose());
  workspace = reopened;
  return { audio: first, again: await render(), bytes };
}

const A4 = 69;
const zone = (extra: object = {}) => ({ id: "tone", audio: { sampleRate: RATE, channels: [sine(440, 0.4)] }, rootNote: A4, release: 0.05, ...extra });
/** Seconds 0.1 to 0.3 hold 88 whole cycles of 440 Hz at 48 kHz: the repeat has no seam. */
const loop = { loopStart: 0.1, loopEnd: 0.3 };

describe("a looped zone", () => {
  test("holds a 3 s note on a 0.4 s sample at the loop's level and pitch, and ends with its release; the same note without a loop ends with the sample", async () => {
    const note = [{ pitch: A4, start: 0, duration: 6 }];
    const looped = (await renderNotes({ zones: [zone(loop)] }, note)).audio;
    const plain = (await renderNotes({ zones: [zone()] }, note)).audio;
    const reference = rms(plain, 0.15, 0.35);
    expect(reference).toBeGreaterThan(0.2);
    // Measured: the loop at 2.5 s equals the sample's own level to within 0.5% and holds 440 Hz within 0.5 cent.
    expect(Math.abs(rms(looped, 2.4, 2.6) / reference - 1)).toBeLessThan(0.01);
    expect(Math.abs(1200 * Math.log2(hertz(looped, 2.4, 2.6) / 440))).toBeLessThan(1);
    expect(Math.abs(rms(looped, 0.2, 0.3) / reference - 1)).toBeLessThan(0.01);
    // Released at 3 s over 50 ms: silent from 3.06 s on.
    expect(peak(looped, 3.0, 3.05)).toBeGreaterThan(0.1);
    expect(peak(looped, 3.08, 5)).toBeLessThan(1e-4);
    // Without the loop the note is silent after the 0.4 s sample.
    expect(peak(plain, 0, 0.39)).toBeGreaterThan(0.2);
    expect(peak(plain, 0.45, 5)).toBe(0);
  }, 60_000);

  test("a transposed looped note keeps the transposed frequency throughout", async () => {
    const note = (pitch: number) => [{ pitch, start: 0, duration: 6 }];
    const up = (await renderNotes({ zones: [zone(loop)] }, note(A4 + 12))).audio;
    const down = (await renderNotes({ zones: [zone(loop)] }, note(A4 - 12))).audio;
    for (const [from, to] of [
      [0.05, 0.15],
      [0.5, 0.7],
      [1.5, 1.7],
      [2.8, 2.95],
    ])
      expect(Math.abs(1200 * Math.log2(hertz(up, from, to) / 880))).toBeLessThan(2);
    for (const [from, to] of [
      [0.1, 0.5],
      [1.5, 1.9],
      [2.5, 2.9],
    ])
      expect(Math.abs(1200 * Math.log2(hertz(down, from, to) / 220))).toBeLessThan(2);
    const plain = (await renderNotes({ zones: [zone()] }, note(A4 + 12))).audio;
    expect(Math.abs(rms(up, 2.4, 2.6) / rms(plain, 0.05, 0.15) - 1)).toBeLessThan(0.02);
    expect(peak(up, 3.08, 5)).toBeLessThan(1e-4);
  }, 60_000);

  test("a loop placed late in the sample plays the attack once", async () => {
    // 0 to 0.1 s: a 1000 Hz marker; 0.1 to 0.4 s: 440 Hz. The loop repeats 0.1..0.4 only.
    const marked = new Float32Array(Math.round(0.4 * RATE));
    marked.set(sine(1000, 0.4, 0.5, 0, 0.1).subarray(0, Math.round(0.1 * RATE)));
    marked.set(sine(440, 0.4, 0.5, 0.1, 0.4).subarray(Math.round(0.1 * RATE)), Math.round(0.1 * RATE));
    const sampler = {
      zones: [{ id: "tone", audio: { sampleRate: RATE, channels: [marked] }, rootNote: A4, release: 0.05, loopStart: 0.1, loopEnd: 0.4 }],
    };
    const audio = (await renderNotes(sampler, [{ pitch: A4, start: 0, duration: 6 }])).audio;
    // Measured: the marker is the whole of the first 0.1 s and below 0.2% of that level at every later repeat.
    const intro = bin(audio, 1000, 0.01, 0.09);
    expect(intro).toBeGreaterThan(0.3);
    for (const [from, to] of [
      [0.4, 0.8],
      [1.0, 1.4],
      [2.5, 2.9],
    ])
      expect(bin(audio, 1000, from, to)).toBeLessThan(intro * 0.01);
    expect(bin(audio, 440, 2.5, 2.9)).toBeGreaterThan(0.3);
  }, 60_000);

  test("a choke releases a looping voice", async () => {
    const hats: TrackSamplerInput = {
      zones: [
        { id: "open", audio: { sampleRate: RATE, channels: [sine(440, 0.4)] }, lowNote: 46, highNote: 46, ...loop, release: 0.02, chokeGroup: "hat" },
        { id: "closed", audio: { sampleRate: RATE, channels: [sine(3000, 0.05)] }, lowNote: 42, highNote: 42, release: 0.01, chokeGroup: "hat" },
      ],
    };
    const notes = [
      { pitch: 46, start: 0, duration: 6 },
      { pitch: 42, start: 2, duration: 0.25 },
    ];
    const choked = (await renderNotes(hats, notes)).audio;
    expect(peak(choked, 0.5, 0.95)).toBeGreaterThan(0.2);
    expect(bin(choked, 440, 0.5, 0.95)).toBeGreaterThan(0.3);
    // The closed hat starts at 1 s: the open voice is gone 20 ms later, long before the note's own end at 3 s.
    expect(peak(choked, 1.06, 5)).toBeLessThan(1e-4);
    const free = { zones: hats.zones.map(({ chokeGroup: _drop, ...rest }) => rest) };
    expect(bin((await renderNotes(free, notes)).audio, 440, 2.0, 2.9)).toBeGreaterThan(0.3);
  }, 60_000);
});

describe("velocity layers", () => {
  const second = (hz: number, extra: object) => ({
    id: `z${hz}`,
    audio: { sampleRate: RATE, channels: [sine(hz, 1.2)] },
    rootNote: A4,
    release: 0.02,
    ...extra,
  });
  const layers = (a = { highVelocity: 0.5 }, b = { lowVelocity: 0.5001 }): TrackSamplerInput => ({ zones: [second(300, a), second(700, b)] });
  /** One note per second at the velocities given; the window of each note is 0.1 s into it up to 0.4 s. */
  const hear = async (sampler: TrackSamplerInput, velocities: number[]) => {
    const { audio } = await renderNotes(
      sampler,
      velocities.map((velocity, i) => ({ pitch: A4, velocity, start: i * 2, duration: 1 })),
      velocities.length * 2 + 1,
    );
    return velocities.map((_, i) => ({ low: bin(audio, 300, i + 0.1, i + 0.4), high: bin(audio, 700, i + 0.1, i + 0.4) }));
  };

  test("0 to 0.5 plays the first sample and 0.5001 to 1 the second, and a velocity in neither is silent where there is a gap", async () => {
    const heard = await hear(layers(), [0.3, 0.9, 0.1, 1, 0.49, 0.51]);
    // Measured: the wrong zone is under 1% of the right one.
    for (const [i, expected] of ["low", "high", "low", "high", "low", "high"].entries()) {
      const { low, high } = heard[i];
      const [right, wrong] = expected === "low" ? [low, high] : [high, low];
      expect(right).toBeGreaterThan(0.02);
      expect(wrong).toBeLessThan(right * 0.01);
    }
    // 0.5 sounds at MIDI byte 64 (0.504), which is above 0.5001: the second zone, alone.
    const [edge] = await hear(layers(), [0.5]);
    expect(edge.high).toBeGreaterThan(0.1);
    expect(edge.low).toBeLessThan(edge.high * 0.01);
    const [gap, above, below] = await hear(layers({ highVelocity: 0.4 }, { lowVelocity: 0.6 }), [0.5, 0.45, 0.55]);
    for (const none of [gap, above, below]) expect(Math.max(none.low, none.high)).toBeLessThan(1e-3);
    const [silent] = await hear({ zones: [second(300, { highVelocity: 0.4 }), second(700, { lowVelocity: 0.6, highVelocity: 0.8 })] }, [1]);
    expect(Math.max(silent.low, silent.high)).toBeLessThan(1e-3);
  }, 120_000);

  test("a boundary is inside both zones that end or start on it, and a velocity below a zone's low end leaves it out", async () => {
    // MIDI byte 64 is 64/127: a velocity that is exactly representable, so the ends are compared as written.
    const edge = 64 / 127;
    const heard = await hear(layers({ highVelocity: edge }, { lowVelocity: edge }), [63 / 127, edge, 65 / 127]);
    expect(heard[0].low).toBeGreaterThan(0.1);
    expect(heard[0].high).toBeLessThan(heard[0].low * 0.01);
    expect(heard[1].low).toBeGreaterThan(0.1);
    expect(heard[1].high).toBeGreaterThan(0.1);
    expect(heard[2].high).toBeGreaterThan(0.1);
    expect(heard[2].low).toBeLessThan(heard[2].high * 0.01);
    // Closed on both ends: one zone covering exactly one level.
    const [only, off] = await hear({ zones: [second(300, { lowVelocity: edge, highVelocity: edge })] }, [edge, 62 / 127]);
    expect(only.low).toBeGreaterThan(0.1);
    expect(off.low).toBeLessThan(1e-3);
  }, 120_000);

  test("overlapping ranges sound both zones, and a zone with no velocity fields answers every velocity", async () => {
    const both = await hear(layers({ highVelocity: 0.8 }, { lowVelocity: 0.4 }), [0.6, 0.2, 0.95]);
    // Measured: both peaks within a factor of 1.2 of each other (equal sample levels, the note's velocity scales both).
    expect(both[0].low).toBeGreaterThan(0.1);
    expect(both[0].high).toBeGreaterThan(0.1);
    expect(both[0].low / both[0].high).toBeGreaterThan(0.8);
    expect(both[0].low / both[0].high).toBeLessThan(1.25);
    expect(both[1].high).toBeLessThan(1e-3);
    expect(both[2].low).toBeLessThan(1e-3);
    const open = await hear({ zones: [second(300, {})] }, [0.05, 1]);
    expect(open[0].low).toBeGreaterThan(0.01);
    expect(open[1].low).toBeGreaterThan(0.1);
  }, 120_000);

  test("velocity still scales the level of the zone it picks", async () => {
    const [soft, loud] = await hear({ zones: [second(300, { lowVelocity: 0.2 })] }, [0.5, 1]);
    // Measured: 0.504 (MIDI byte 64 of 127).
    expect(soft.low / loud.low).toBeGreaterThan(0.48);
    expect(soft.low / loud.low).toBeLessThan(0.53);
  }, 60_000);

  test("layers on different keys: each key chooses among its own zones", async () => {
    const sampler: TrackSamplerInput = {
      zones: [
        { ...second(300, { highVelocity: 0.5 }), id: "a-soft", rootNote: 60, lowNote: 60, highNote: 60 },
        { ...second(700, { lowVelocity: 0.5001 }), id: "a-loud", rootNote: 60, lowNote: 60, highNote: 60 },
        { ...second(500, {}), id: "b", rootNote: 62, lowNote: 62, highNote: 62 },
      ],
    };
    const { audio } = await renderNotes(
      sampler,
      [
        { pitch: 60, velocity: 0.9, start: 0, duration: 1 },
        { pitch: 62, velocity: 0.2, start: 2, duration: 1 },
        { pitch: 62, velocity: 0.9, start: 4, duration: 1 },
      ],
      7,
    );
    expect(bin(audio, 700, 0.1, 0.4)).toBeGreaterThan(0.1);
    expect(bin(audio, 300, 0.1, 0.4)).toBeLessThan(1e-3);
    expect(bin(audio, 500, 1.1, 1.4)).toBeGreaterThan(0.01);
    expect(bin(audio, 500, 2.1, 2.4)).toBeGreaterThan(0.1);
  }, 60_000);
});

describe("saved with the song", () => {
  test("a looped, layered sampler renders the same after save and open, and the file carries the four fields", async () => {
    const sampler: TrackSamplerInput = {
      zones: [
        { ...zone(loop), id: "soft", highVelocity: 0.5 },
        { ...zone(loop), id: "loud", audio: { sampleRate: RATE, channels: [sine(660, 0.4)] }, lowVelocity: 0.5001, loopStart: 0.05, loopEnd: 0.35 },
      ],
    };
    const notes = [
      { pitch: A4, velocity: 0.3, start: 0, duration: 4 },
      { pitch: A4 + 3, velocity: 0.9, start: 4, duration: 4 },
    ];
    const { audio, again, bytes } = await renderNotes(sampler, notes, 10, { reopen: true });
    expect(peak(audio, 3.0, 3.5)).toBeGreaterThan(0.1);
    expect(peak(audio, 3.8, 4.0)).toBeGreaterThan(0.1);
    expect(maxDiff(audio, again!)).toBeLessThanOrEqual(1e-6);
    const state = JSON.parse(new TextDecoder().decode(unzipSync(bytes!)["audiorective/state.json"]));
    const rows = Object.values(state.samplers as Record<string, { zones: Array<Record<string, unknown>> }>)[0].zones;
    expect(rows[0]).toMatchObject({ id: "soft", loopStart: 0.1, loopEnd: 0.3, highVelocity: 0.5 });
    expect(rows[0]).not.toHaveProperty("lowVelocity");
    expect(rows[1]).toMatchObject({ id: "loud", loopStart: 0.05, loopEnd: 0.35, lowVelocity: 0.5001 });
    expect(rows[1]).not.toHaveProperty("highVelocity");
  }, 120_000);
});
