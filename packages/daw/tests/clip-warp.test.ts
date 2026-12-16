import { describe, expect, test } from "vitest";
import {
  Project,
  TempoMap,
  normalizeClipWarp,
  placeClipWarp,
  shiftClipWarp,
  splitClipWarp,
  warpBeatToSource,
  warpChangePoints,
  warpContentBeat,
  warpSourcePerBeat,
  warpSourceToBeat,
  warpedSourceAt,
  type AudioClipWarp,
} from "../src/project";

const warp = (markers: [number, number][], mode: "stretch" | "repitch" = "stretch"): AudioClipWarp =>
  normalizeClipWarp({ mode, markers: markers.map(([source, beat]) => ({ source, beat })) });

describe("normalizeClipWarp", () => {
  test("freezes a valid warp", () => {
    const value = warp([
      [0, 0],
      [2, 4],
    ]);
    expect(Object.isFrozen(value)).toBe(true);
    expect(Object.isFrozen(value.markers)).toBe(true);
    expect(Object.isFrozen(value.markers[0])).toBe(true);
  });

  const bad: [string, unknown][] = [
    ["fewer than two markers", { mode: "stretch", markers: [{ source: 0, beat: 0 }] }],
    ["no markers list", { mode: "stretch" }],
    [
      "an unknown mode",
      {
        mode: "slow",
        markers: [
          { source: 0, beat: 0 },
          { source: 1, beat: 1 },
        ],
      },
    ],
    [
      "a source that stands still",
      {
        mode: "stretch",
        markers: [
          { source: 1, beat: 0 },
          { source: 1, beat: 1 },
        ],
      },
    ],
    [
      "a beat that runs backwards",
      {
        mode: "stretch",
        markers: [
          { source: 0, beat: 2 },
          { source: 1, beat: 1 },
        ],
      },
    ],
    [
      "a negative source",
      {
        mode: "repitch",
        markers: [
          { source: -1, beat: 0 },
          { source: 1, beat: 1 },
        ],
      },
    ],
    [
      "a non-finite beat",
      {
        mode: "repitch",
        markers: [
          { source: 0, beat: 0 },
          { source: 1, beat: Infinity },
        ],
      },
    ],
  ];
  test.each(bad)("rejects %s with a clear RangeError", (_name, value) => {
    expect(() => normalizeClipWarp(value as AudioClipWarp)).toThrow(RangeError);
    expect(() => normalizeClipWarp(value as AudioClipWarp)).toThrow(/Project clip warp needs/);
  });
});

describe("the marker map", () => {
  // 0-2 s plays over beats 4-8 (2 beats per second), 2-3 s over beats 8-9 (1 beat per second): slower then faster.
  const w = warp([
    [0, 4],
    [2, 8],
    [3, 9],
  ]);

  test("maps beats to source seconds piecewise linearly", () => {
    expect(warpBeatToSource(w, 4)).toBe(0);
    expect(warpBeatToSource(w, 6)).toBe(1);
    expect(warpBeatToSource(w, 8)).toBe(2);
    expect(warpBeatToSource(w, 8.5)).toBe(2.5);
    expect(warpBeatToSource(w, 9)).toBe(3);
  });

  test("is the inverse of source to beats", () => {
    for (const beat of [4, 5.25, 7.9, 8, 8.75, 9]) expect(warpSourceToBeat(w, warpBeatToSource(w, beat))).toBeCloseTo(beat, 12);
  });

  test("continues along the first or last segment outside the markers", () => {
    expect(warpBeatToSource(w, 2)).toBe(-1);
    expect(warpBeatToSource(w, 11)).toBe(5);
    expect(warpSourceToBeat(w, 4)).toBe(10);
  });

  test("reports the speed of the segment a beat belongs to", () => {
    expect(warpSourcePerBeat(w, 5)).toBe(0.5);
    expect(warpSourcePerBeat(w, 8)).toBe(1);
    expect(warpSourcePerBeat(w, 20)).toBe(1);
  });

  test("shifting and placing keep the shape", () => {
    const moved = shiftClipWarp(w, 2, 0.5);
    expect(moved.markers[0]).toEqual({ source: 0.5, beat: 6 });
    const placed = placeClipWarp(w, 2, 0);
    expect(warpSourceToBeat(placed, 2)).toBe(0);
    expect(warpSourcePerBeat(placed, -2)).toBe(0.5);
    expect(shiftClipWarp(w, 0)).toBe(w);
  });
});

describe("splitClipWarp", () => {
  const w = warp([
    [0, 0],
    [2, 4],
    [3, 5],
    [5, 9],
  ]);

  test("divides the list and interpolates a marker at the cut", () => {
    const [left, right] = splitClipWarp(w, 3);
    expect(left.markers).toEqual([
      { source: 0, beat: 0 },
      { source: 1.5, beat: 3 },
    ]);
    expect(right.markers).toEqual([
      { source: 1.5, beat: 3 },
      { source: 2, beat: 4 },
      { source: 3, beat: 5 },
      { source: 5, beat: 9 },
    ]);
  });

  test("both pieces map every beat as the whole did", () => {
    const [left, right] = splitClipWarp(w, 4.5);
    for (const beat of [0, 1, 3.9]) expect(warpBeatToSource(left, beat)).toBeCloseTo(warpBeatToSource(w, beat), 12);
    for (const beat of [4.5, 5, 7, 9]) expect(warpBeatToSource(right, beat)).toBeCloseTo(warpBeatToSource(w, beat), 12);
  });

  test("a cut on a marker does not duplicate it", () => {
    const [left, right] = splitClipWarp(w, 4);
    expect(left.markers.map((marker) => marker.beat)).toEqual([0, 4]);
    expect(right.markers.map((marker) => marker.beat)).toEqual([4, 5, 9]);
  });

  test("a side left with one marker keeps the nearest marker of the other side", () => {
    const two = warp([
      [0, 0],
      [4, 8],
    ]);
    const [left, right] = splitClipWarp(two, 2);
    expect(left.markers).toEqual([
      { source: 0, beat: 0 },
      { source: 1, beat: 2 },
    ]);
    expect(right.markers).toEqual([
      { source: 1, beat: 2 },
      { source: 4, beat: 8 },
    ]);
    const near = splitClipWarp(w, 1);
    expect(near[0].markers.length).toBeGreaterThanOrEqual(2);
    expect(warpBeatToSource(near[0], 0.5)).toBeCloseTo(0.25, 12);
  });
});

describe("change points", () => {
  const w = warp([
    [0, 0],
    [2, 4],
    [6, 8],
  ]);
  const tempo = new TempoMap(120, [{ beat: 6, bpm: 90 }]);

  test("lists tempo steps and markers strictly inside the range, in order", () => {
    expect(warpChangePoints(w, tempo, { fromBeat: 0, toBeat: 10 })).toEqual([
      { beat: 4, reason: "marker" },
      { beat: 6, reason: "tempo" },
      { beat: 8, reason: "marker" },
    ]);
  });

  test("leaves out points on or outside the range edges", () => {
    expect(warpChangePoints(w, tempo, { fromBeat: 4, toBeat: 8 })).toEqual([{ beat: 6, reason: "tempo" }]);
    expect(warpChangePoints(w, tempo, { fromBeat: 8, toBeat: 9 })).toEqual([]);
  });

  test("a tempo step and a marker at one beat are one point", () => {
    const steps = new TempoMap(120, [{ beat: 4, bpm: 100 }]);
    expect(warpChangePoints(w, steps, { fromBeat: 0, toBeat: 6 })).toEqual([{ beat: 4, reason: "tempo" }]);
  });

  test("a loop adds each wrap and the markers of every pass", () => {
    const loop = { startBeat: 2, endBeat: 6 };
    // Plays beats 0-6 once, then repeats [2, 6): wraps at 6, 10, 14; the marker at beat 4 sounds again at 8 and 12.
    const points = warpChangePoints(w, new TempoMap(120), { fromBeat: 0, toBeat: 14 }, { loop, start: 0 });
    expect(points).toEqual([
      { beat: 4, reason: "marker" },
      { beat: 6, reason: "loop" },
      { beat: 8, reason: "marker" },
      { beat: 10, reason: "loop" },
      { beat: 12, reason: "marker" },
    ]);
  });

  test("a range far into a loop is enumerated without walking every pass", () => {
    const loop = { startBeat: 0, endBeat: 1 };
    const points = warpChangePoints(w, new TempoMap(120), { fromBeat: 1e6 + 0.5, toBeat: 1e6 + 2.5 }, { loop, start: 0 });
    expect(points.map((point) => point.beat)).toEqual([1e6 + 1, 1e6 + 2]);
    expect(points.every((point) => point.reason === "loop")).toBe(true);
  });

  test("a clip that starts past the loop end enters the loop at its start", () => {
    const loop = { startBeat: 2, endBeat: 4 };
    expect(warpContentBeat(10, loop, 8)).toBe(2);
    expect(warpContentBeat(11, loop, 8)).toBe(3);
    expect(warpContentBeat(12, loop, 8)).toBe(2);
    const points = warpChangePoints(w, new TempoMap(120), { fromBeat: 8, toBeat: 13 }, { loop, start: 8 });
    expect(points.filter((point) => point.reason === "loop").map((point) => point.beat)).toEqual([10, 12]);
  });

  test("rejects a range that is not finite", () => {
    expect(() => warpChangePoints(w, tempo, { fromBeat: 0, toBeat: Infinity })).toThrow(RangeError);
  });
});

describe("a looped clip's source position", () => {
  const w = warp([
    [0, 0],
    [4, 8],
  ]);
  const loop = { startBeat: 2, endBeat: 4 };

  test("plays straight to the loop end, then repeats the loop range", () => {
    expect(warpedSourceAt(w, loop, 0, 1)).toBe(0.5);
    expect(warpedSourceAt(w, loop, 0, 3.5)).toBe(1.75);
    expect(warpedSourceAt(w, loop, 0, 4)).toBe(1);
    expect(warpedSourceAt(w, loop, 0, 5.5)).toBeCloseTo(1.75, 12);
    expect(warpedSourceAt(w, undefined, 0, 5.5)).toBeCloseTo(2.75, 12);
  });
});

describe("tempo map interaction", () => {
  test("a warped span in beats is longer in seconds under a slower tempo, and the source positions do not move", () => {
    const w = warp([
      [0, 0],
      [2, 4],
    ]);
    const fast = new TempoMap(120);
    const slow = new TempoMap(120, [{ beat: 2, bpm: 60 }]);
    expect(fast.beatToSeconds(4)).toBe(2);
    expect(slow.beatToSeconds(4)).toBe(3);
    // The source second at a beat is a function of the beat, not of the tempo: tempo edits only reschedule.
    expect(warpBeatToSource(w, 3)).toBe(1.5);
    // At 60 bpm from beat 2 the source plays 2/3 of a second per second after the step.
    const secondsAtStep = slow.beatToSeconds(2);
    expect((warpBeatToSource(w, slow.secondsToBeat(secondsAtStep + 1)) - warpBeatToSource(w, 2)) / 1).toBeCloseTo(0.5, 12);
  });
});

describe("sorting by seconds", () => {
  test("a track mixing beats and seconds MIDI clips stays in start order", () => {
    const project = new Project({ title: "Mixed", bpm: 60 });
    const track = project.addTrack("Keys", "midi");
    // At 60 bpm a beat is a second. A seconds clip at 5 s sits between the beats clips at 2 and 8.
    const late = project.addMidiClip(track.id, { notes: [], duration: 1 }, 8);
    const middle = project.addMidiClip(track.id, { notes: [], duration: 1, timeBase: "seconds" }, 5);
    const early = project.addMidiClip(track.id, { notes: [], duration: 1 }, 2);
    expect(project.tracks[0].clips.map((clip) => clip.id)).toEqual([early.id, middle.id, late.id]);
    project.dispose();
  });

  test("a tempo edit puts a track's clips back in start order", () => {
    const project = new Project({ title: "Tempo", bpm: 60 });
    const track = project.addTrack("Keys", "midi");
    const beats = project.addMidiClip(track.id, { notes: [], duration: 1 }, 4);
    const seconds = project.addMidiClip(track.id, { notes: [], duration: 1, timeBase: "seconds" }, 6);
    expect(project.tracks[0].clips.map((clip) => clip.id)).toEqual([beats.id, seconds.id]);
    // At 30 bpm the beats clip starts at 8 s, after the seconds clip at 6 s.
    project.edit("Slow down", () => project.setTempoChanges([{ beat: 0, bpm: 30 }]));
    expect(project.tracks[0].clips.map((clip) => clip.id)).toEqual([seconds.id, beats.id]);
    project.undo();
    expect(project.tracks[0].clips.map((clip) => clip.id)).toEqual([beats.id, seconds.id]);
    project.dispose();
  });

  test("clipSpanSeconds reports start and end in seconds for either unit", () => {
    const project = new Project({ title: "Span", bpm: 120 });
    const midi = project.addTrack("Keys", "midi");
    const clip = project.addMidiClip(midi.id, { notes: [], duration: 4 }, 2);
    expect(project.clipSpanSeconds(clip)).toEqual({ start: 1, end: 3 });
    const audio = project.addTrack("Audio", "audio");
    const plain = project.addAudioClip(audio.id, { sampleRate: 100, channels: [new Float32Array(200)] }, 1.5);
    expect(project.clipSpanSeconds(plain)).toEqual({ start: 1.5, end: 3.5 });
    project.dispose();
  });
});
