import { untracked } from "@audiorective/core";
import { describe, expect, it } from "vitest";
import { agentTools } from "../src/agent-bridge";
import { midiClip, readParts } from "@audiorective/daw/score";
import { AGENT, YOU } from "../src/authors";
import { ProposalStore } from "../src/proposals";
import { scoreApp } from "./harness/score-app";

/** The demo piece is 4/4, so measure m (0-based) spans beats [4m, 4m+4). */
const span = (m: number) => [m * 4, m * 4 + 4] as const;
const note = (pitch: number, start: number, duration = 1) => ({ pitch, velocity: 0.8, start, duration });

function setup() {
  const { project } = scoreApp();
  const flute = readParts(project)[0].clipId;
  const cello = readParts(project).find((p) => p.instrument !== "flute")!.clipId;
  let redraws = 0;
  const store = new ProposalStore({ project, span, changed: () => void redraws++ });
  const notesIn = (clipId: string, from: number, to: number) =>
    untracked(() => midiClip(project, clipId)!.midi.notes.value)
      .filter((n) => n.start >= from && n.start < to)
      .map((n) => n.pitch)
      .sort((a, b) => a - b);
  const entries = () => untracked(() => project.cells.historyEntries.value);
  return { project, flute, cello, store, notesIn, entries, redraws: () => redraws };
}
const meta = (by: "scripted" | "external", reason = "because", label = "L") => ({ by, reason, label });

describe("ProposalStore", () => {
  it("keeps who proposed and why, and summarises both sources", () => {
    const { store, flute, cello } = setup();
    store.add(flute, 0, [note(72, 0)], meta("scripted", "scripted reason", "大提琴低音線"));
    store.add(cello, 1, [note(48, 4)], meta("external", "external reason", "外部 Agent 的提議"));
    expect(store.count).toBe(2);
    expect(store.byClip.get(cello)!.get(1)).toMatchObject({ by: "external", reason: "external reason" });
    expect(store.summary()).toEqual({
      measures: 2,
      who: [
        { by: "scripted", label: "大提琴低音線" },
        { by: "external", label: "外部 Agent 的提議" },
      ],
      reasons: ["scripted reason", "external reason"],
    });
  });

  it("replaces an earlier proposal for the same measure", () => {
    const { store, flute } = setup();
    store.add(flute, 2, [note(60, 8)], meta("scripted", "first"));
    store.add(flute, 2, [note(62, 8)], meta("external", "second"));
    expect(store.count).toBe(1);
    expect(store.byClip.get(flute)!.get(2)).toMatchObject({ by: "external", reason: "second" });
  });

  it("accepts one measure as author agent without touching the score before, and leaves the rest open", () => {
    const { store, flute, notesIn, entries, project } = setup();
    const before = notesIn(flute, 0, 4);
    store.add(flute, 0, [note(81, 0, 4)], meta("external"));
    store.add(flute, 1, [note(83, 4, 4)], meta("scripted"));
    expect(notesIn(flute, 0, 4)).toEqual(before);
    store.accept({ measure: 0 });
    expect(notesIn(flute, 0, 4)).toEqual([81]);
    expect(store.count).toBe(1);
    expect(store.byClip.get(flute)!.has(1)).toBe(true);
    expect(entries()[0].author).toBe(AGENT);
    expect(project.undo({ author: AGENT }).status).toBe("applied");
    expect(notesIn(flute, 0, 4)).toEqual(before);
  });

  it("accepts all measures of both sources as ONE undo step", () => {
    const { store, flute, cello, notesIn, entries, project } = setup();
    const fluteBefore = notesIn(flute, 0, 8);
    const celloBefore = notesIn(cello, 0, 8);
    const steps = entries().length;
    store.add(flute, 0, [note(81, 0, 4)], meta("scripted"));
    store.add(flute, 1, [note(83, 4, 4)], meta("external"));
    store.add(cello, 0, [note(40, 0, 4)], meta("external"));
    store.accept();
    expect(store.open).toBe(false);
    expect(notesIn(flute, 0, 8)).toEqual([81, 83]);
    expect(notesIn(cello, 0, 4)).toEqual([40]);
    expect(entries().length).toBe(steps + 1);
    expect(project.undo({ author: AGENT }).status).toBe("applied");
    expect(notesIn(flute, 0, 8)).toEqual(fluteBefore);
    expect(notesIn(cello, 0, 8)).toEqual(celloBefore);
  });

  it("rejects one measure or all without changing the score", () => {
    const { store, flute, notesIn, entries } = setup();
    const before = notesIn(flute, 0, 12);
    const steps = entries().length;
    store.add(flute, 0, [note(81, 0, 4)], meta("scripted"));
    store.add(flute, 1, [note(83, 4, 4)], meta("external"));
    store.add(flute, 2, [note(84, 8, 4)], meta("external"));
    store.drop({ measure: 1 });
    expect(store.measures()).toEqual([0, 2]);
    store.drop();
    expect(store.open).toBe(false);
    expect(notesIn(flute, 0, 12)).toEqual(before);
    expect(entries().length).toBe(steps);
  });

  it("drops a measure's proposal when a person edits it, for either source", () => {
    const { store, flute } = setup();
    store.add(flute, 1, [note(81, 4, 4)], meta("scripted"));
    store.add(flute, 2, [note(83, 8, 4)], meta("external"));
    expect(store.invalidate(flute, 1)).toBe(true);
    expect(store.invalidate(flute, 2)).toBe(true);
    expect(store.invalidate(flute, 2)).toBe(false);
    expect(store.open).toBe(false);
  });

  it("asks for a redraw on every change", () => {
    const { store, flute, redraws } = setup();
    store.add(flute, 0, [note(81, 0, 4)], meta("external"));
    const n = redraws();
    store.drop({ measure: 0 });
    expect(redraws()).toBeGreaterThan(n);
  });

  it("takes propose_measures from the external agent's tools, and an accept lands as the agent", async () => {
    const { project, store, flute, notesIn, entries } = setup();
    const tools = agentTools({
      project,
      mode: () => "propose",
      proposals: { propose: (clipId, i, notes, reason) => store.add(clipId, i, notes, { by: "external", reason, label: "外部 Agent 的提議" }) },
    });
    const propose = tools.find((t) => t.name === "propose_measures")!;
    const r = await propose.call({
      part: 0,
      reason: "Stepwise rise.",
      measures: [
        {
          measure: 3,
          notes: [
            { pitch: 72, start: 0, duration: 2 },
            { pitch: 74, start: 2, duration: 2 },
          ],
        },
      ],
    });
    expect(r.isError).toBeFalsy();
    expect(store.byClip.get(flute)!.get(2)).toMatchObject({ by: "external", reason: "Stepwise rise." });
    expect(
      store.byClip
        .get(flute)!
        .get(2)!
        .notes.map((n) => n.start),
    ).toEqual([8, 10]);
    expect(notesIn(flute, 8, 12)).not.toEqual([72, 74]);
    store.accept({ clipId: flute, measure: 2 });
    expect(notesIn(flute, 8, 12)).toEqual([72, 74]);
    expect(entries()[0].author).toBe(AGENT);
  });

  it("leaves a person's edit alone when an accept is undone by the agent", () => {
    const { store, flute, project, notesIn } = setup();
    project.edit("person", () => midiClip(project, flute)!.midi.edit((d) => void (d[0].pitch += 1)), { author: YOU });
    const personal = notesIn(flute, 0, 4);
    store.add(flute, 4, [note(81, 16, 4)], meta("external"));
    store.accept();
    project.undo({ author: AGENT });
    expect(notesIn(flute, 0, 4)).toEqual(personal);
  });
});
