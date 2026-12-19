/** Errors an agent can act on: they name what is accepted and echo one valid example. The three hairpin calls of the recorded session. */
import { builtinRegistry } from "@audiorective/score";
import { describe, expect, it } from "vitest";
import { Project } from "../src/project";
import { midiClipsOf, partsExt, setKeyOperation, setMarkOperation, setMeasureCountOperation, setTempoOperation, type ScoreEnv } from "../src/score";

const env = (): ScoreEnv => ({ registry: builtinRegistry(), beatsPerSecond: 1 });

function piece() {
  const p = new Project({ title: "Piece", bpm: 90, signature: [4, 4] });
  const track = p.addTrack("Piano", "midi");
  p.addMidiClip(track.id, { duration: 16, notes: [0, 1, 2].map((i) => ({ pitch: 60 + i, velocity: 0.8, start: i, duration: 1 })) }, 0);
  p.extension(partsExt).set({ [track.id]: "piano" });
  for (const op of [setMarkOperation(midiClipsOf, env), setKeyOperation(), setTempoOperation(env), setMeasureCountOperation()])
    p.operations.register(op);
  return { p, ids: midiClipsOf(p)[0].midi.notes.value.map((n) => n.id) };
}

describe("setMark errors", () => {
  it("an unknown property, a missing direction and a wrong direction each name what hairpin accepts and give an example", () => {
    const { p, ids } = piece();
    const range = { from: ids[0], to: ids[2] };
    const tries = [{ type: "crescendo" }, {}, { direction: "diminuendo!" }];
    const messages = tries.map((data) => {
      try {
        p.operations.call("score.setMark", { mark: "hairpin", range, data });
      } catch (error) {
        return (error as Error).message;
      }
      throw new Error("no error");
    });
    expect(messages[0]).toContain('unknown property "type"');
    expect(messages[1]).toContain('"direction" is required');
    expect(messages[2]).toContain('"direction" must be one of crescendo, diminuendo');
    for (const m of messages) {
      expect(m).toContain("It accepts direction (one of crescendo, diminuendo; required)");
      expect(m).toContain('Example: {"mark":"hairpin","range":{"from":"<noteId>","to":"<noteId>"},"data":{"direction":"crescendo"}}');
    }
  });

  it("a note mark called with a range says so with an example", () => {
    const { p, ids } = piece();
    expect(() => p.operations.call("score.setMark", { mark: "staccato", range: { from: ids[0], to: ids[1] } })).toThrow(/attaches to notes/);
  });
});

describe("argument errors echo the operation's example", () => {
  it("a type or range error from the schema check ends with example args", () => {
    const { p } = piece();
    expect(() => p.operations.call("score.setKey", { fifths: 9 })).toThrow(/at most 7. Example args: \{"fifths":-3,"mode":"major"\}/);
    expect(() => p.operations.call("score.setKey", { fifths: 2, sharps: 2 })).toThrow(/unknown field "sharps"; allowed: fifths, mode. Example args/);
    expect(() => p.operations.call("score.setMeasureCount", { count: "24" })).toThrow(/must be a finite number. Example args: \{"count":24\}/);
  });
  it("every score operation carries an example and a description of sensible length", () => {
    const { p } = piece();
    for (const op of p.operations.list()) {
      expect(op.example, op.name).toBeDefined();
      expect(op.description.length, op.name).toBeLessThanOrEqual(700);
    }
  });
});
