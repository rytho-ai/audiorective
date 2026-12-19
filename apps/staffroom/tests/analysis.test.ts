import { describe, expect, it } from "vitest";
import { appRegistry } from "../src/app-marks";
import { keyExt, measureMapOf, proposeKeyAndMeterOperation, setKeyOperation, setTempoOperation, setTimeSignatureOperation } from "../src/binding";
import { fifthsOf, proposeKey, proposeKeyAndMeter, proposeMeter, type BeatsAnalysis } from "../src/score/analysis";
import { createScore } from "../src/templates";

/** A beat grid: `bars` bars of `perBar` beats at `interval` seconds, with a downbeat at the start of each bar. */
function grid(perBar: number, bars: number, interval: number, drift = 0): BeatsAnalysis {
  const beats: number[] = [];
  const downbeats: number[] = [];
  let t = 0;
  for (let i = 0; i < perBar * bars; i++) {
    beats.push(Math.round(t * 1e6) / 1e6);
    if (i % perBar === 0) downbeats.push(beats[i]);
    t += interval * (1 + drift) ** i;
  }
  return { beats, downbeats };
}

describe("key from an analysis result", () => {
  const cases: [string, "major" | "minor", number][] = [
    ["C", "major", 0],
    ["G", "major", 1],
    ["D", "major", 2],
    ["A", "major", 3],
    ["E", "major", 4],
    ["B", "major", 5],
    ["F", "major", -1],
    ["A#", "major", -2],
    ["D#", "major", -3],
    ["G#", "major", -4],
    ["C#", "major", -5],
    ["F#", "major", 6],
    ["A", "minor", 0],
    ["E", "minor", 1],
    ["B", "minor", 2],
    ["F#", "minor", 3],
    ["C#", "minor", 4],
    ["G#", "minor", 5],
    ["D#", "minor", 6],
    ["D", "minor", -1],
    ["G", "minor", -2],
    ["C", "minor", -3],
    ["F", "minor", -4],
    ["A#", "minor", -5],
  ];
  it.each(cases)("%s %s has %i sharps (flats when negative)", (tonic, mode, fifths) => {
    expect(fifthsOf(tonic, mode)).toBe(fifths);
    expect(proposeKey({ tonic, mode, confidence: 0.8 })).toMatchObject({ ok: true, fifths, mode });
  });
  it("names the key and says when a sharp tonic is written as flats", () => {
    const p = proposeKey({ tonic: "A#", mode: "major", confidence: 0.9 });
    expect(p).toMatchObject({ ok: true, name: "Bb major" });
    expect(p.ok && p.note).toContain("A#");
  });
  it("mentions the runner-up and a weak reading", () => {
    const p = proposeKey({
      tonic: "A",
      mode: "minor",
      confidence: 0.35,
      scores: [
        { tonic: "A", mode: "minor", score: 0.6 },
        { tonic: "C", mode: "major", score: 0.55 },
      ],
    });
    expect(p.ok && p.note).toContain("Next best: C major");
    expect(p.ok && p.note).toContain("weak");
  });
  it("refuses a key the analysis was not sure about, and an unknown tonic", () => {
    expect(proposeKey({ tonic: "C", mode: "major", confidence: 0 })).toMatchObject({ ok: false });
    expect(proposeKey({ tonic: "C", mode: "major", confidence: 0.19 })).toMatchObject({ ok: false });
    expect(proposeKey({ tonic: "H", mode: "major", confidence: 0.9 })).toMatchObject({ ok: false });
  });
});

describe("meter and tempo from a beat analysis", () => {
  it("reads steady 4/4 and the tempo from the median interval", () => {
    expect(proposeMeter(grid(4, 6, 0.5))).toMatchObject({ ok: true, numerator: 4, denominator: 4, bpm: 120, beatsPerBar: 4, bars: 5, confidence: 1 });
  });
  it("reads 3/4", () => {
    expect(proposeMeter(grid(3, 8, 0.6))).toMatchObject({ ok: true, numerator: 3, denominator: 4, bpm: 100 });
  });
  it("reads a 6/8-like grid of fast pulses as 6/8, with the tempo in quarter notes", () => {
    const p = proposeMeter(grid(6, 6, 0.25));
    expect(p).toMatchObject({ ok: true, numerator: 6, denominator: 8, bpm: 120 });
    expect(p.ok && p.note).toContain("6/8");
  });
  it("keeps six slow beats as 6/4 and says what else it could be", () => {
    const p = proposeMeter(grid(6, 4, 0.7));
    expect(p).toMatchObject({ ok: true, numerator: 6, denominator: 4 });
    expect(p.ok && p.note).toContain("3/4");
  });
  it("returns the simple meter for two beats to a bar and says 6/8 cannot be ruled out", () => {
    const p = proposeMeter(grid(2, 10, 0.5));
    expect(p).toMatchObject({ ok: true, numerator: 2, denominator: 4 });
    expect(p.ok && p.note).toContain("6/8");
  });
  it("takes the median through a drifting tempo and reports the drift", () => {
    const p = proposeMeter(grid(4, 8, 0.5, -0.01));
    expect(p).toMatchObject({ ok: true, numerator: 4, denominator: 4 });
    expect(p.ok && p.note).toContain("drifts");
    expect(p.ok && p.bpm).toBeGreaterThan(120);
  });
  it("tolerates a little jitter", () => {
    const g = grid(4, 6, 0.5);
    const jittered = {
      ...g,
      beats: g.beats.map((t, i) => t + (i % 2 ? 0.01 : -0.01)),
      downbeats: g.downbeats!.map((t, i) => t + (i % 2 ? 0.01 : -0.01)),
    };
    const mapped = {
      beats: jittered.beats.map((t) => Math.round(t * 1e6) / 1e6),
      downbeats: jittered.downbeats.map((t) => Math.round(t * 1e6) / 1e6),
    };
    expect(proposeMeter(mapped)).toMatchObject({ ok: true, numerator: 4, denominator: 4 });
  });
  it("assumes 4/4 without downbeats and says so", () => {
    const p = proposeMeter({ beats: grid(4, 4, 0.5).beats });
    expect(p).toMatchObject({ ok: true, numerator: 4, denominator: 4, bars: 0 });
    expect(p.ok && p.confidence).toBeLessThan(0.5);
    expect(p.ok && p.note).toContain("assumed");
  });
  it("refuses too few beats", () => {
    const p = proposeMeter({ beats: [0, 0.5, 1, 1.5, 2, 2.5, 3], downbeats: [0, 2] });
    expect(p).toMatchObject({ ok: false });
    expect(!p.ok && p.reason).toContain("at least 8");
  });
  it("refuses irregular spacing", () => {
    const p = proposeMeter({ beats: [0, 0.5, 0.7, 1.5, 1.6, 2.6, 2.7, 3.7, 3.9, 4.9, 5.1, 6.1], downbeats: [0, 1.5, 3.7] });
    expect(p).toMatchObject({ ok: false });
    expect(!p.ok && p.reason).toContain("uneven");
  });
  it("refuses bars that disagree about their length", () => {
    const beats = Array.from({ length: 24 }, (_, i) => i * 0.5);
    const p = proposeMeter({ beats, downbeats: [0, 2, 3.5, 5.5, 6.5, 9] });
    expect(p).toMatchObject({ ok: false });
    expect(!p.ok && p.reason).toContain("do not agree");
  });
  it("refuses a bar length it does not propose", () => {
    expect(proposeMeter(grid(1, 12, 0.5))).toMatchObject({ ok: false });
    expect(proposeMeter(grid(10, 4, 0.5))).toMatchObject({ ok: false });
  });
});

describe("score.proposeKeyAndMeter", () => {
  const setup = () => {
    const { project } = createScore("piano");
    project.operations.register(setKeyOperation());
    project.operations.register(setTimeSignatureOperation());
    project.operations.register(setTempoOperation(() => ({ registry: appRegistry(), beatsPerSecond: 88 / 60 })));
    project.operations.register(proposeKeyAndMeterOperation());
    return project;
  };
  const fixture = {
    key: { tonic: "D", mode: "major", confidence: 0.82, scores: [{ tonic: "D", mode: "major", score: 0.7 }] },
    beats: grid(3, 6, 0.5),
  };

  it("accepts a combined, a bare key and a bare beats result", () => {
    expect(proposeKeyAndMeter(fixture)).toMatchObject({ key: { ok: true, fifths: 2 }, meter: { ok: true, numerator: 3 } });
    expect(proposeKeyAndMeter(fixture.key)).toMatchObject({ key: { ok: true, fifths: 2 } });
    expect(proposeKeyAndMeter(fixture.key).meter).toBeUndefined();
    expect(proposeKeyAndMeter(fixture.beats)).toMatchObject({ meter: { ok: true, numerator: 3 } });
    expect(proposeKeyAndMeter(fixture.beats).key).toBeUndefined();
  });
  it("lists the setKey, setTimeSignature and setTempo calls for what it proposes", () => {
    expect(proposeKeyAndMeter(fixture).apply).toEqual([
      { operation: "score.setKey", args: { fifths: 2, mode: "major" } },
      { operation: "score.setTimeSignature", args: { numerator: 3, denominator: 4 } },
      { operation: "score.setTempo", args: { bpm: 120 } },
    ]);
  });
  it("leaves a tempo the score does not offer out of what it applies, and still reports it", () => {
    const slow = proposeKeyAndMeter({ beats: grid(4, 6, 3) }); // one beat every 3 seconds: 20 per minute
    expect(slow.meter).toMatchObject({ ok: true, bpm: 20 });
    expect(slow.apply.map((a) => a.operation)).toEqual(["score.setTimeSignature"]);
  });
  it("explains input it cannot read, and refusals leave nothing to apply", () => {
    expect(proposeKeyAndMeter({ hello: 1 }).error).toContain("Nothing to read");
    expect(proposeKeyAndMeter({ key: { tonic: "Q" } }).key).toMatchObject({ ok: false });
    expect(proposeKeyAndMeter({ beats: { beats: [0, 1] } }).apply).toEqual([]);
  });
  it("is a read-only operation: it returns the proposal and changes nothing", () => {
    const project = setup();
    const before = project.cells.historyEntries.value.length;
    const result = project.operations.call("score.proposeKeyAndMeter", fixture) as ReturnType<typeof proposeKeyAndMeter>;
    expect(result.key).toMatchObject({ ok: true, fifths: 2, name: "D major" });
    expect(project.operations.list().find((o) => o.name === "score.proposeKeyAndMeter")?.readOnly).toBe(true);
    expect(project.extension(keyExt).value.fifths).toBe(0);
    expect(measureMapOf(project).measures[0]).toMatchObject({ numerator: 4, denominator: 4 });
    expect(project.cells.historyEntries.value.length).toBe(before);
  });
  it("applies through score.setKey, score.setTimeSignature and score.setTempo as one undo step", () => {
    const project = setup();
    const result = project.operations.call("score.proposeKeyAndMeter", fixture) as ReturnType<typeof proposeKeyAndMeter>;
    project.edit("accept", () => result.apply.forEach((a) => project.operations.call(a.operation, a.args)), { author: "you" });
    expect(project.extension(keyExt).value).toEqual({ fifths: 2, mode: "major" });
    expect(measureMapOf(project).measures[0]).toMatchObject({ numerator: 3, denominator: 4 });
    expect(project.tempoMap.initialBpm).toBe(120);
    expect(project.undo({ author: "you" }).status).toBe("applied");
    expect(project.tempoMap.initialBpm).toBe(88);
    expect(project.extension(keyExt).value.fifths).toBe(0);
    expect(measureMapOf(project).measures[0]).toMatchObject({ numerator: 4, denominator: 4 });
  });
  it("rejects a key result with a wrong shape before running", () => {
    const project = setup();
    expect(() => project.operations.call("score.proposeKeyAndMeter", { key: { tonic: "D" } })).toThrow(/needs "mode"/);
  });
});
