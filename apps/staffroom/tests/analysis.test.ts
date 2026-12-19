import { describe, expect, it } from "vitest";
import { appRegistry } from "../src/app-marks";
import {
  keyExt,
  measureMapOf,
  proposeKeyAndMeterOperation,
  setKeyOperation,
  setTempoOperation,
  setTimeSignatureOperation,
} from "@audiorective/daw/score";
import { type BeatsAnalysis, proposeKeyAndMeter } from "@audiorective/score";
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
