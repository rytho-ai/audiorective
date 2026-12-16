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
  test("a marker may lie before the window's start", () => {
    expect(
      warp([
        [-1, 0],
        [1, 2],
      ]).markers[0].source,
    ).toBe(-1);
  });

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

// A 1 kHz clip whose sample i holds i, so the frame a cut lands on can be read back.
const ramp = (seconds: number) => {
  const channel = new Float32Array(seconds * 1000);
  for (let i = 0; i < channel.length; i++) channel[i] = i;
  return { sampleRate: 1000, channels: [channel] };
};
const eightOverSixteen = {
  mode: "stretch" as const,
  markers: [
    { source: 0, beat: 0 },
    { source: 8, beat: 16 },
  ],
};

function warped(extra: Partial<Parameters<Project["addAudioClip"]>[3]> = {}, at = 4) {
  const project = new Project({ title: "Warp", bpm: 60 });
  const track = project.addTrack("Audio", "audio");
  const clip = project.addAudioClip(track.id, ramp(8), at, { warp: eightOverSixteen, ...extra });
  return { project, track, clip };
}
const clipOf = (project: Project, id: string) => {
  const found = project.tracks.flatMap((track) => track.clips).find((clip) => clip.id === id);
  if (found?.kind !== "audio") throw new Error("no audio clip");
  return found;
};

describe("a warped clip", () => {
  test("is placed at its start beat and is as long in beats as its markers make the audio", () => {
    const { project, clip } = warped();
    expect(clip.time).toBe(4);
    expect(clip.duration).toBe(16);
    expect(clip.warp?.markers).toEqual([
      { source: 0, beat: 4 },
      { source: 8, beat: 20 },
    ]);
    // Beats are project time through the tempo map: at 60 bpm a beat is a second.
    expect(project.clipSpanSeconds(clip)).toEqual({ start: 4, end: 20 });
    project.edit("Faster", () => project.setTempoChanges([{ beat: 0, bpm: 120 }]));
    expect(project.clipSpanSeconds(clip)).toEqual({ start: 2, end: 10 });
    project.dispose();
  });

  test("cannot be built with a stretch or from bad markers", () => {
    const { project, track } = warped();
    expect(() => project.addAudioClip(track.id, ramp(2), 0, { warp: { mode: "stretch", markers: [{ source: 0, beat: 0 }] } })).toThrow(
      /Project clip warp needs/,
    );
    expect(() =>
      project.addAudioClip(track.id, ramp(2), 0, {
        warp: eightOverSixteen,
        stretch: { ratio: 1, source: { sampleRate: 1000, channels: [new Float32Array(2000)] } },
      }),
    ).toThrow(/both a warp and a stretch/);
    project.dispose();
  });

  test("moves with its markers", () => {
    const { project, track, clip } = warped();
    project.moveClip(clip.id, track.id, 10);
    const moved = clipOf(project, clip.id);
    expect(moved.time).toBe(10);
    expect(moved.warp?.markers[0]).toEqual({ source: 0, beat: 10 });
    expect(warpBeatToSource(moved.warp!, 14)).toBe(2);
    project.dispose();
  });

  test("duplicates in beats and keeps the shape", () => {
    const { project, clip } = warped();
    const copy = project.duplicateClip(clip.id, 30) as typeof clip;
    expect(copy.time).toBe(30);
    expect(copy.duration).toBe(16);
    expect(warpBeatToSource(copy.warp!, 38)).toBe(4);
    expect(copy.channels![0]).toEqual(clip.channels![0]);
    project.dispose();
  });

  test("resizes in beats: a trimmed edge cuts the window where the markers put the beat", () => {
    const { project, clip } = warped();
    const resized = project.resizeClip(clip.id, { start: 8, end: 16 }) as typeof clip;
    // Beats 8-16 of a clip that plays 0.5 s per beat from beat 4: seconds 2 to 6.
    expect(resized.time).toBe(8);
    expect(resized.duration).toBe(8);
    expect(resized.sourceOffset).toBe(2);
    expect(resized.channels![0].length).toBe(4000);
    expect(resized.channels![0][0]).toBe(2000);
    // The markers stay put, so extending an edge back out shows the same audio again.
    const back = project.resizeClip(clip.id, { start: 4, end: 20 }) as typeof clip;
    expect(back.time).toBe(4);
    expect(back.duration).toBe(16);
    expect(back.channels![0].length).toBe(8000);
    project.dispose();
  });

  test("cannot be dragged past its recording", () => {
    const { project, clip } = warped();
    expect(() => project.resizeClip(clip.id, { end: 21 })).toThrow(/inside its recording/);
    expect(() => project.resizeClip(clip.id, { start: 3 })).toThrow(/inside its recording/);
    project.dispose();
  });

  test("a moved edge has no fade and an unmoved edge keeps its own", () => {
    const { project, clip } = warped({ envelope: { gain: 0.5, fadeIn: 0.5, fadeOut: 1 } });
    const resized = project.resizeClip(clip.id, { start: 8 }) as typeof clip;
    expect(resized.envelope).toEqual({ gain: 0.5, fadeIn: 0, fadeOut: 1 });
    project.dispose();
  });

  test("splits in beats and divides the markers with one interpolated at the cut", () => {
    const { project, clip } = warped();
    const [left, right] = project.splitClip(clip.id, 6) as [typeof clip, typeof clip];
    expect(left.time).toBe(4);
    expect(left.duration).toBe(6);
    expect(right.time).toBe(10);
    expect(right.duration).toBe(10);
    expect(left.warp?.markers).toEqual([
      { source: 0, beat: 4 },
      { source: 3, beat: 10 },
    ]);
    expect(right.warp?.markers).toEqual([
      { source: 3, beat: 10 },
      { source: 8, beat: 20 },
    ]);
    expect(right.sourceOffset).toBe(3);
    expect(left.channels![0].length + right.channels![0].length).toBe(8000);
    expect(right.channels![0][0]).toBe(3000);
    expect(project.tracks[0].clips.map((c) => c.id)).toEqual([left.id, right.id]);
    project.dispose();
  });

  test("a split keeps the markers on each side and the fades on the outer edges", () => {
    const { project, clip } = warped({
      envelope: { gain: 1, fadeIn: 0.25, fadeOut: 0.5 },
      warp: {
        mode: "stretch",
        markers: [
          { source: 0, beat: 0 },
          { source: 4, beat: 4 },
          { source: 8, beat: 16 },
        ],
      },
    });
    const [left, right] = project.splitClip(clip.id, 8) as [typeof clip, typeof clip];
    // The cut rounds to a sample of the recording (1 ms, which is 3 beats per second here), so it lands within a thousandth of beat 12.
    expect(left.warp?.markers.map((m) => m.beat)).toEqual([4, 8, left.time + left.duration]);
    expect(left.time + left.duration).toBeCloseTo(12, 2);
    expect(right.warp?.markers.map((m) => m.beat)).toEqual([right.time, 20]);
    expect(right.time).toBe(left.time + left.duration);
    expect(left.envelope).toEqual({ gain: 1, fadeIn: 0.25, fadeOut: 0 });
    expect(right.envelope).toEqual({ gain: 1, fadeIn: 0, fadeOut: 0.5 });
    project.dispose();
  });

  test("a slip moves the markers along the recording and keeps the clip's place", () => {
    const { project, clip } = warped();
    const slipped = project.setClipSourceRange(clip.id, { start: 2, end: 6 }) as typeof clip;
    expect(slipped.time).toBe(4);
    expect(slipped.sourceOffset).toBe(2);
    expect(slipped.duration).toBe(8);
    expect(slipped.warp?.markers[0]).toEqual({ source: 2, beat: 4 });
    expect(warpBeatToSource(slipped.warp!, 4)).toBe(2);
    expect(slipped.channels![0][0]).toBe(2000);
    project.dispose();
  });

  test("loops a range of beats and repeats it until the clip ends", () => {
    const { project, clip } = warped();
    project.setClipLoop(clip.id, { startBeat: 4, endBeat: 8 });
    const looped = clipOf(project, clip.id);
    expect(looped.loop).toEqual({ startBeat: 4, endBeat: 8 });
    expect(looped.duration).toBe(16);
    expect(() => project.setClipLoop(clip.id, { startSeconds: 0, endSeconds: 1 } as never)).toThrow(/startBeat, endBeat/);
    expect(() => project.setClipLoop(clip.id, { startBeat: 8, endBeat: 8 })).toThrow(/inside the clip's content/);
    expect(() => project.setClipLoop(clip.id, { startBeat: 4, endBeat: 40 })).toThrow(/inside the clip's content/);
    // The loop lets the clip run past its recording.
    const longer = project.resizeClip(clip.id, { end: 40 });
    expect(longer.duration).toBe(36);
    project.setClipLoop(clip.id, null);
    const straight = clipOf(project, clip.id);
    expect(straight.loop).toBeUndefined();
    expect(straight.time).toBe(4);
    expect(straight.duration).toBe(16);
    project.dispose();
  });

  test("a looped clip moves with its loop and splits where the loop wraps", () => {
    const { project, track, clip } = warped();
    project.setClipLoop(clip.id, { startBeat: 8, endBeat: 12 });
    project.resizeClip(clip.id, { end: 40 });
    project.moveClip(clip.id, track.id, 6);
    const moved = clipOf(project, clip.id);
    expect(moved.loop).toEqual({ startBeat: 10, endBeat: 14 });
    // Beat 6 + 18 = 24 sits in the third pass; the loop is [10, 14) after the move: content beat 24 wraps to 12.
    const [, right] = project.splitClip(clip.id, 18) as [typeof clip, typeof clip];
    expect(right.time).toBe(24);
    expect(right.loop).toBeDefined();
    // The right piece's window starts at the recording second that plays at content beat 12, and that second now plays at the piece's start.
    expect(warpBeatToSource(right.warp!, right.time)).toBeCloseTo(right.sourceOffset, 9);
    expect(right.sourceOffset).toBeCloseTo(warpBeatToSource(moved.warp!, 12), 3);
    project.dispose();
  });

  test("one Undo step brings every edit back", () => {
    const { project, clip } = warped();
    project.edit("Split", () => project.splitClip(clip.id, 6));
    expect(project.tracks[0].clips).toHaveLength(2);
    project.undo();
    expect(project.tracks[0].clips).toEqual([clip]);
    project.dispose();
  });
});

describe("setClipWarp", () => {
  function plain() {
    const project = new Project({ title: "Plain", bpm: 60 });
    const track = project.addTrack("Audio", "audio");
    const clip = project.addAudioClip(track.id, ramp(8), 2, { envelope: { gain: 0.5, fadeIn: 1, fadeOut: 2 } });
    return { project, track, clip };
  }

  test("puts a clip on the beat grid where it is, as two markers at its current start and end", () => {
    const { project, clip } = plain();
    project.edit("Tempo", () => project.setTempoChanges([{ beat: 0, bpm: 120 }]));
    const on = project.setClipWarp(clip.id, { mode: "stretch" });
    // 2 s .. 10 s at 120 bpm is beats 4 .. 20.
    expect(on.time).toBe(4);
    expect(on.duration).toBe(16);
    expect(on.warp).toEqual({
      mode: "stretch",
      markers: [
        { source: 0, beat: 4 },
        { source: 8, beat: 20 },
      ],
    });
    expect(on.envelope).toEqual({ gain: 0.5, fadeIn: 1, fadeOut: 2 });
    expect(on.channels).toBe(clip.channels);
    // From here a tempo change moves the clip in seconds and leaves it on the same beats.
    project.edit("Tempo", () => project.setTempoChanges([{ beat: 0, bpm: 60 }]));
    expect(project.clipSpanSeconds(clipOf(project, clip.id))).toEqual({ start: 4, end: 20 });
    project.dispose();
  });

  test("takes markers for the shape and keeps the start beat", () => {
    const { project, clip } = plain();
    const on = project.setClipWarp(clip.id, {
      mode: "repitch",
      markers: [
        { source: 0, beat: 100 },
        { source: 4, beat: 104 },
        { source: 8, beat: 116 },
      ],
    });
    expect(on.time).toBe(2);
    expect(on.duration).toBe(16);
    expect(on.warp?.markers.map((m) => m.beat)).toEqual([2, 6, 18]);
    project.dispose();
  });

  test("is one Undo step each way", () => {
    const { project, clip } = plain();
    project.edit("Warp", () => project.setClipWarp(clip.id, { mode: "stretch" }));
    expect(clipOf(project, clip.id).warp).toBeDefined();
    project.undo();
    expect(project.tracks[0].clips).toEqual([clip]);
    project.redo();
    expect(clipOf(project, clip.id).warp).toBeDefined();
    project.dispose();
  });

  test("changes the mode of a warped clip and leaves an identical request alone", () => {
    const { project, clip } = plain();
    const on = project.setClipWarp(clip.id, { mode: "stretch" });
    expect(project.setClipWarp(clip.id, { mode: "stretch" })).toBe(on);
    const repitch = project.setClipWarp(clip.id, { mode: "repitch" });
    expect(repitch.warp?.mode).toBe("repitch");
    expect(repitch.warp?.markers).toEqual(on.warp?.markers);
    project.dispose();
  });

  test("off keeps the clip's seconds position and length under the current tempo map", () => {
    const { project, clip } = plain();
    project.edit("Tempo", () => project.setTempoChanges([{ beat: 0, bpm: 120 }]));
    // Two markers: 8 s of audio over beats 2..18 (1 s .. 9 s at 120 bpm): the clip is played at its own speed.
    const on = project.setClipWarp(clip.id, {
      mode: "stretch",
      markers: [
        { source: 0, beat: 0 },
        { source: 8, beat: 16 },
      ],
    });
    const span = project.clipSpanSeconds(on);
    project.edit("Tempo", () => project.setTempoChanges([{ beat: 0, bpm: 60 }]));
    const slow = clipOf(project, clip.id);
    const slowSpan = project.clipSpanSeconds(slow);
    expect(slowSpan.end - slowSpan.start).toBeCloseTo(2 * (span.end - span.start), 9);
    const off = project.setClipWarp(clip.id, null);
    expect(off.warp).toBeUndefined();
    expect(off.time).toBeCloseTo(slowSpan.start, 9);
    expect(off.duration).toBeCloseTo(slowSpan.end - slowSpan.start, 3);
    expect(off.stretch?.ratio).toBeCloseTo(2, 9);
    // The stand-in is the original audio resampled to the new length, and the original window stays behind the stretch.
    expect(off.channels![0].length).toBe(Math.round(off.duration * 1000));
    expect(off.stretch?.source.channels?.[0].length).toBe(8000);
    expect(project.setClipWarp(clip.id, null)).toBe(off);
    project.dispose();
  });

  test("off at the tempo the clip was made for is a plain clip", () => {
    const { project, clip } = plain();
    const on = project.setClipWarp(clip.id, { mode: "stretch" });
    const off = project.setClipWarp(clip.id, null);
    expect(off.stretch).toBeUndefined();
    expect(off.time).toBe(2);
    expect(off.duration).toBe(8);
    expect(off.channels![0]).toEqual(clip.channels![0]);
    expect(on.warp).toBeDefined();
    project.dispose();
  });

  test("off follows tempo steps inside the clip with anchors", () => {
    const { project, clip } = plain();
    project.setClipWarp(clip.id, { mode: "stretch" });
    project.edit("Tempo", () => project.setTempoChanges([{ beat: 6, bpm: 120 }]));
    const off = project.setClipWarp(clip.id, null);
    // Beats 2..10 at 60 bpm until beat 6, then 120 bpm: 4 s + 2 s.
    expect(off.duration).toBeCloseTo(6, 3);
    expect(off.stretch?.anchors).toEqual([{ sourceFrame: 4000, outputFrame: 4000 }]);
    expect(off.stretch?.source.sourceOffset).toBe(0);
    project.dispose();
  });

  test("on from an offline stretch turns its anchors into markers and plays the original", () => {
    const project = new Project({ title: "Stretch", bpm: 60 });
    const track = project.addTrack("Audio", "audio");
    const original = ramp(4);
    const source = project.addAudioClip(track.id, original, 0);
    // 4 s of audio over 6 s, the first half slowed: anchor at source frame 1000 -> output frame 3000.
    const rendered = { sampleRate: 1000, channels: [new Float32Array(6000)] };
    const stretched = project.applyAudioClipStretch(source, 1.5, rendered, [{ sourceFrame: 1000, outputFrame: 3000 }]);
    expect(stretched.stretch?.anchors).toHaveLength(1);
    const on = project.setClipWarp(stretched.id, { mode: "stretch" });
    expect(on.stretch).toBeUndefined();
    expect(on.warp?.markers).toEqual([
      { source: 0, beat: 0 },
      { source: 1, beat: 3 },
      { source: 4, beat: 6 },
    ]);
    expect(on.time).toBe(0);
    expect(on.duration).toBe(6);
    expect(on.channels![0].length).toBe(4000);
    expect(on.channels![0][1]).toBe(1);
    project.dispose();
  });

  test("a warped clip cannot take an offline stretch", () => {
    const { project, clip } = plain();
    const on = project.setClipWarp(clip.id, { mode: "stretch" });
    expect(() => project.applyAudioClipStretch(on, 2, ramp(16))).toThrow(/warped/);
    project.dispose();
  });

  test("rejects a non-audio clip and a bad mode", () => {
    const { project, clip } = plain();
    const midi = project.addTrack("Keys", "midi");
    const notes = project.addMidiClip(midi.id, { notes: [], duration: 1 }, 0);
    expect(() => project.setClipWarp(notes.id, { mode: "stretch" })).toThrow(/audio clip/);
    expect(() => project.setClipWarp(clip.id, { mode: "fast" as never })).toThrow(RangeError);
    expect(() => project.setClipWarp(clip.id, { mode: "stretch", markers: [{ source: 0, beat: 0 }] })).toThrow(/Project clip warp needs/);
    project.dispose();
  });

  test("a looped clip keeps its loop on the same recording seconds", () => {
    const { project, clip } = plain();
    project.setClipLoop(clip.id, { startSeconds: 2, endSeconds: 4 });
    const on = project.setClipWarp(clip.id, { mode: "stretch" });
    expect(on.loop).toEqual({ startBeat: 4, endBeat: 6 });
    const off = project.setClipWarp(clip.id, null);
    expect(off.loop).toEqual({ startSeconds: 2, endSeconds: 4 });
    expect(off.time).toBe(2);
    project.dispose();
  });
});
