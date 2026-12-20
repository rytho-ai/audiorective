import { describe, expect, it } from "vitest";
import type { Project } from "@audiorective/daw/project";
import {
  fretsExt,
  layersExt,
  midiClip,
  readParts,
  spellingExt,
  syncScore,
  marksExt,
  writeRangeOperation,
  type WriteRangeResult,
} from "@audiorective/daw/score";
import { builtinRegistry, planRange, type WantedNote } from "@audiorective/score";
import { createScore } from "../src/templates";

const BPS = 84 / 60;
const ENV = { registry: builtinRegistry(), beatsPerSecond: BPS };
const FROM = 16;
const TO = 20; // bar 5 of the guitar template: 5 notes, 3 technique marks, 5 fret choices

function setup() {
  const { project } = createScore("guitar");
  const clipId = readParts(project)[0].clipId;
  const clip = () => midiClip(project, clipId)!;
  project.operations.register(writeRangeOperation(() => ENV));
  const bar = () => clip().midi.notes.value.filter((n) => n.start >= FROM && n.start < TO);
  /** Mark records still on the bar's notes, and records whose note no longer exists. */
  const live = () => {
    const ids = new Set(clip().midi.notes.value.map((n) => n.id));
    const inBar = new Set(bar().map((n) => n.id));
    const records = [project.extension(marksExt).value.notes, project.extension(fretsExt).value];
    return {
      attached: records.reduce((sum, r) => sum + Object.keys(r).filter((id) => inBar.has(id)).length, 0),
      orphans: records.reduce((sum, r) => sum + Object.keys(r).filter((id) => !ids.has(id)).length, 0),
    };
  };
  const same = (): WantedNote[] => bar().map((n) => ({ pitch: n.pitch, start: n.start, duration: n.duration, velocity: n.velocity }));
  const write = (notes: WantedNote[]) =>
    project.operations.call("score.writeRange", { clipId, from: FROM, to: TO, notes }, { author: "agent" }) as WriteRangeResult;
  return { project, clipId, clip, bar, live, same, write };
}

describe("note identity and the marks keyed by it (the six cases of probe C)", () => {
  it("remove + add loses every mark of the bar, and undo brings them back", () => {
    const s = setup();
    expect(s.live()).toEqual({ attached: 8, orphans: 0 });
    const notes = s.same();
    const receipt = s.project.applyEdits({
      expectedVersion: s.project.overview().version,
      label: "rewrite bar",
      author: "agent",
      ops: [
        { type: "removeNotes", clip: { clipId: s.clipId }, noteIds: s.bar().map((n) => n.id) },
        { type: "addNotes", clip: { clipId: s.clipId }, notes },
      ],
    });
    expect(receipt.status).toBe("applied");
    expect(s.live()).toEqual({ attached: 0, orphans: 8 });
    expect(s.project.undo({ author: "agent" }).status).toBe("applied");
    expect(s.live()).toEqual({ attached: 8, orphans: 0 });
  });

  it("an identical rewrite keeps all 8 marks and makes no edit", () => {
    const s = setup();
    s.project.edit("sound", () => syncScore(s.project, ENV), { author: "you" }); // the app does this when it opens
    const version = s.project.overview().version;
    const r = s.write(s.same());
    expect(r).toMatchObject({ kept: 5, added: 0, removed: 0, touched: [] });
    expect(s.live()).toEqual({ attached: 8, orphans: 0 });
    expect(s.project.overview().version).toBe(version);
  });

  it("halving the durations keeps all 8 marks; undo restores them", () => {
    const s = setup();
    const r = s.write(s.same().map((n) => ({ ...n, duration: n.duration / 2 })));
    expect(r).toMatchObject({ kept: 5, added: 0, removed: 0 });
    expect(s.live()).toEqual({ attached: 8, orphans: 0 });
    expect(s.project.cells.historyEntries.value.map((e) => e.author)).toEqual(["agent"]);
    expect(s.bar().map((n) => n.duration)).toEqual([0.5, 0.25, 0.25, 0.5, 0.5]);
    expect(s.project.undo({ author: "agent" }).status).toBe("applied");
    expect(s.bar().map((n) => n.duration)).toEqual([1, 0.5, 0.5, 1, 1]);
    expect(s.live()).toEqual({ attached: 8, orphans: 0 });
  });

  it("changing one pitch keeps all 8 marks; undo restores them", () => {
    const s = setup();
    const before = s.bar().map((n) => n.pitch);
    const r = s.write(s.same().map((n, i) => (i === 0 ? { ...n, pitch: n.pitch + 2 } : n)));
    expect(r).toMatchObject({ kept: 5, added: 0, removed: 0 });
    expect(s.live()).toEqual({ attached: 8, orphans: 0 });
    expect(s.bar().map((n) => n.pitch)).toEqual([before[0] + 2, ...before.slice(1)]);
    expect(s.project.undo({ author: "agent" }).status).toBe("applied");
    expect(s.bar().map((n) => n.pitch)).toEqual(before);
    expect(s.live()).toEqual({ attached: 8, orphans: 0 });
  });

  it("deleting the last note drops only its mark, in the same step; undo brings it back", () => {
    const s = setup();
    const r = s.write(s.same().slice(0, -1));
    expect(r).toMatchObject({ kept: 4, added: 0, removed: 1 });
    expect(s.live()).toEqual({ attached: 7, orphans: 0 });
    expect(s.project.cells.historyEntries.value).toHaveLength(1);
    expect(s.project.undo({ author: "agent" }).status).toBe("applied");
    expect(s.live()).toEqual({ attached: 8, orphans: 0 });
  });

  it("a different rhythm drops every mark of the bar without leaving orphans; undo restores all", () => {
    const s = setup();
    const r = s.write([
      { pitch: 60, start: 16.25, duration: 0.5 },
      { pitch: 62, start: 17.25, duration: 0.5 },
    ]);
    expect(r).toMatchObject({ kept: 0, added: 2, removed: 5 });
    expect(r.touched).toHaveLength(2);
    expect(s.live()).toEqual({ attached: 0, orphans: 0 });
    expect(s.project.undo({ author: "agent" }).status).toBe("applied");
    expect(s.live()).toEqual({ attached: 8, orphans: 0 });
  });

  it("keeps the technique curves in step with the changed notes", () => {
    const s = setup();
    s.project.edit("sound", () => syncScore(s.project, ENV), { author: "you" });
    const bend = s.bar()[0];
    expect(bend.expression?.pitch?.at(-1)?.time).toBe(1);
    s.write(s.same().map((n) => ({ ...n, duration: n.duration / 2 })));
    expect(s.bar()[0].expression?.pitch?.at(-1)).toEqual({ time: 0.5, value: 200 });
    expect(Object.keys(s.project.extension(layersExt).value)).toContain(s.bar()[0].id);
  });

  it("cuts a hand-drawn curve to the new length of a shortened note, without touching other notes", () => {
    const s = setup();
    const target = s.bar()[3]; // the slide note: marked, 1 beat
    const plain = s.bar()[4]; // the last note: only a fret choice
    const curve = {
      pitch: [
        { time: 0, value: 0 },
        { time: 1, value: -50 },
      ],
    };
    s.project.edit("draw", () => midiClip(s.project, s.clipId)!.midi.edit((d) => void (d.find((n) => n.id === plain.id)!.expression = curve)), {
      author: "you",
    });
    s.write(s.same().map((n) => (n.start === plain.start ? { ...n, duration: 0.5 } : n)));
    expect(s.bar().find((n) => n.id === plain.id)!.expression?.pitch).toEqual([
      { time: 0, value: 0 },
      { time: 0.5, value: -25 },
    ]);
    expect(s.bar().find((n) => n.id === target.id)!.duration).toBe(1);
  });

  it("rejects a range that is not a range, and notes outside it", () => {
    const s = setup();
    expect(() => s.project.operations.call("score.writeRange", { clipId: s.clipId, from: 4, to: 4, notes: [] })).toThrow(RangeError);
    expect(() => s.write([{ pitch: 60, start: 21, duration: 1 }])).toThrow(RangeError);
    expect(() => s.write([{ pitch: 60, start: 16, duration: 0 }])).toThrow(RangeError);
  });
});

describe("planRange, the pure rule", () => {
  const old = [
    { id: "a", pitch: 60, start: 0, duration: 1 },
    { id: "b", pitch: 64, start: 0, duration: 1 },
    { id: "c", pitch: 67, start: 1, duration: 1 },
    { id: "out", pitch: 50, start: 8, duration: 1 },
  ];

  it("matches by start and pitch, then re-pitches the lowest at the same start", () => {
    const plan = planRange(old, 0, 4, [
      { pitch: 60, start: 0, duration: 2 },
      { pitch: 65, start: 0, duration: 1 },
      { pitch: 69, start: 1, duration: 1 },
    ]);
    expect(plan.keep.map((k) => [k.id, k.pitch, k.duration, k.changed])).toEqual([
      ["a", 60, 2, true],
      ["b", 65, 1, true],
      ["c", 69, 1, true],
    ]);
    expect(plan.add).toEqual([]);
    expect(plan.remove).toEqual([]);
  });

  it("adds what has no old note, removes what is gone, and never reaches outside the range", () => {
    const plan = planRange(old, 0, 4, [
      { pitch: 60, start: 0, duration: 1 },
      { pitch: 72, start: 2, duration: 1 },
    ]);
    expect(plan.keep.map((k) => [k.id, k.changed])).toEqual([["a", false]]);
    expect(plan.add).toEqual([{ pitch: 72, start: 2, duration: 1 }]);
    expect([...plan.remove].sort()).toEqual(["b", "c"]);
  });
});

describe("the orphan sweep", () => {
  it("drops mark and layer records of a note deleted through applyEdits, once it syncs", () => {
    const { project } = createScore("guitar");
    const clipId = readParts(project)[0].clipId;
    const clip = () => midiClip(project, clipId)!;
    project.edit("sound", () => syncScore(project, ENV), { author: "you" });
    const bend = clip().midi.notes.value.find((n) => n.start === 16)!;
    project.edit("respell", () => project.extension(spellingExt).update((d) => void (d[bend.id] = "flat")), { author: "you" });
    const records = (): Record<string, unknown>[] => [
      project.extension(marksExt).value.notes,
      project.extension(fretsExt).value,
      project.extension(spellingExt).value,
      project.extension(layersExt).value,
    ];
    const owns = (id: string) => records().filter((r) => id in r).length;
    expect(owns(bend.id)).toBe(4);
    expect(project.extension(layersExt).value[bend.id].clipId).toBe(clipId);

    const receipt = project.applyEdits({
      expectedVersion: project.overview().version,
      label: "delete",
      author: "agent",
      ops: [{ type: "removeNotes", clip: { clipId }, noteIds: [bend.id] }],
    });
    expect(receipt.status).toBe("applied");
    expect(owns(bend.id)).toBe(4); // the delete alone leaves them behind
    project.edit("sync", () => syncScore(project, ENV), { author: "you" });
    expect(owns(bend.id)).toBe(0);
    const live = new Set(clip().midi.notes.value.map((n) => n.id));
    for (const r of records()) for (const id of Object.keys(r)) expect(live.has(id)).toBe(true);
  });

  it("drops a layer record whose clip is gone, and one whose note moved to another clip", () => {
    const { project } = createScore("guitar");
    const clipId = readParts(project)[0].clipId;
    project.edit("sound", () => syncScore(project, ENV), { author: "you" });
    const id = Object.keys(project.extension(layersExt).value)[0];
    project.edit("stale", () => project.extension(layersExt).update((d) => void (d[id] = { ...d[id], clipId: "gone" })), { author: "you" });
    project.edit("sync", () => syncScore(project, ENV), { author: "you" });
    expect(project.extension(layersExt).value[id].clipId).toBe(clipId); // swept, then layered again under the real clip
  });
});

describe("writing a range over two voices (the agent path)", () => {
  it("replaces the notes of every voice that start in the range: a held bass survives only when it is listed again with voice 2", () => {
    const { project } = createScore("waltz");
    const clipId = readParts(project)[0].clipId;
    project.operations.register(writeRangeOperation(() => ENV));
    const write = (notes: object[]) => project.operations.call("score.writeRange", { clipId, from: 12, to: 15, notes }, { author: "agent" });
    const inBar = () => midiClip(project, clipId)!.midi.notes.value.filter((n) => n.start >= 12 && n.start < 15);
    const bass = { pitch: 74, start: 12, duration: 3, voice: 2 };
    const melody = [76, 79, 84].map((pitch, i) => ({ pitch, start: 12 + i, duration: 1 }));
    write([bass, ...melody]);
    expect(inBar().some((n) => n.pitch === 74 && n.duration === 3)).toBe(true);
    // the melody alone: the bass starts in the range, so it is replaced away (the range states what the bar holds afterwards)
    write(melody);
    expect(inBar().some((n) => n.pitch === 74)).toBe(false);
  });
});

export type { Project };
