import { untracked } from "@audiorective/core";
import { describe, expect, it } from "vitest";
import { agentTools } from "../src/agent-bridge";
import { keyExt, midiClip, readParts, setSpelling, spellingExt } from "@audiorective/daw/score";
import { INSTRUMENTS, spell, type Spelling } from "@audiorective/score";
import { AGENT, YOU } from "../src/authors";
import { ProposalStore, notesKept, proposedId, proposedSpelling } from "../src/proposals";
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
const meta = (reason = "because", label = "L") => ({ by: "external" as const, reason, label });

describe("ProposalStore", () => {
  it("keeps who proposed and why, and summarises each label and reason", () => {
    const { store, flute, cello } = setup();
    store.add(flute, 0, [note(72, 0)], meta("first reason", "大提琴低音線"));
    store.add(cello, 1, [note(48, 4)], meta("second reason", "外部 Agent 的提議"));
    expect(store.count).toBe(2);
    expect(store.byClip.get(cello)!.get(1)).toMatchObject({ by: "external", reason: "second reason" });
    expect(store.summary()).toEqual({
      measures: 2,
      who: [
        { by: "external", label: "大提琴低音線" },
        { by: "external", label: "外部 Agent 的提議" },
      ],
      reasons: ["first reason", "second reason"],
    });
  });

  it("replaces an earlier proposal for the same measure", () => {
    const { store, flute } = setup();
    store.add(flute, 2, [note(60, 8)], meta("first"));
    store.add(flute, 2, [note(62, 8)], meta("second"));
    expect(store.count).toBe(1);
    expect(store.byClip.get(flute)!.get(2)).toMatchObject({ by: "external", reason: "second" });
  });

  it("accepts one measure as author agent without touching the score before, and leaves the rest open", () => {
    const { store, flute, notesIn, entries, project } = setup();
    const before = notesIn(flute, 0, 4);
    store.add(flute, 0, [note(81, 0, 4)], meta());
    store.add(flute, 1, [note(83, 4, 4)], meta());
    expect(notesIn(flute, 0, 4)).toEqual(before);
    store.accept({ measure: 0 });
    expect(notesIn(flute, 0, 4)).toEqual([81]);
    expect(store.count).toBe(1);
    expect(store.byClip.get(flute)!.has(1)).toBe(true);
    expect(entries()[0].author).toBe(AGENT);
    expect(project.undo({ author: AGENT }).status).toBe("applied");
    expect(notesIn(flute, 0, 4)).toEqual(before);
  });

  it("accepts all measures of every part as ONE undo step", () => {
    const { store, flute, cello, notesIn, entries, project } = setup();
    const fluteBefore = notesIn(flute, 0, 8);
    const celloBefore = notesIn(cello, 0, 8);
    const steps = entries().length;
    store.add(flute, 0, [note(81, 0, 4)], meta());
    store.add(flute, 1, [note(83, 4, 4)], meta());
    store.add(cello, 0, [note(40, 0, 4)], meta());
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
    store.add(flute, 0, [note(81, 0, 4)], meta());
    store.add(flute, 1, [note(83, 4, 4)], meta());
    store.add(flute, 2, [note(84, 8, 4)], meta());
    store.drop({ measure: 1 });
    expect(store.measures()).toEqual([0, 2]);
    store.drop();
    expect(store.open).toBe(false);
    expect(notesIn(flute, 0, 12)).toEqual(before);
    expect(entries().length).toBe(steps);
  });

  it("drops a measure's proposal when a person edits it, for any proposal", () => {
    const { store, flute } = setup();
    store.add(flute, 1, [note(81, 4, 4)], meta());
    store.add(flute, 2, [note(83, 8, 4)], meta());
    expect(store.invalidate(flute, 1)).toBe(true);
    expect(store.invalidate(flute, 2)).toBe(true);
    expect(store.invalidate(flute, 2)).toBe(false);
    expect(store.open).toBe(false);
  });

  it("asks for a redraw on every change", () => {
    const { store, flute, redraws } = setup();
    store.add(flute, 0, [note(81, 0, 4)], meta());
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
    store.add(flute, 4, [note(81, 16, 4)], meta());
    store.accept();
    project.undo({ author: AGENT });
    expect(notesIn(flute, 0, 4)).toEqual(personal);
  });
});

describe("a proposed measure written in one voice", () => {
  /** The piano template with a held low C (voice 2) and a left-hand line over it in bar 1, plus a store and the tools wired to it. */
  function pianoSetup() {
    const { project } = scoreApp("piano");
    const clipId = readParts(project)[0].clipId;
    expect(readParts(project)[0].instrument).toBe("piano");
    project.operations.call(
      "score.writeRange",
      {
        clipId,
        from: 0,
        to: 4,
        notes: [
          { pitch: 36, start: 0, duration: 4, voice: 2 },
          { pitch: 52, start: 0, duration: 1 },
          { pitch: 53, start: 1, duration: 1 },
          { pitch: 55, start: 2, duration: 2 },
        ],
      },
      { author: YOU },
    );
    const store = new ProposalStore({ project, span, changed: () => {} });
    const tools = agentTools({
      project,
      mode: () => "propose",
      proposals: {
        propose: (c, m, notes, reason, scope) => store.add(c, m, notes, { by: "external", reason, label: "L", ...(scope ? { scope } : {}) }),
      },
    });
    const call = (args: unknown) => tools.find((t) => t.name === "propose_measures")!.call(args);
    const bar = () =>
      untracked(() => midiClip(project, clipId)!.midi.notes.value)
        .filter((n) => n.start < 4)
        .map((n) => n.pitch)
        .sort((a, b) => a - b);
    return { project, clipId, store, call, bar };
  }

  it("keeps the other voice when accepted, in one undo step, and replaces every voice without a voice", async () => {
    const { project, store, call, bar } = pianoSetup();
    expect(bar()).toEqual([36, 52, 53, 55]);
    const res = await call({
      part: 0,
      reason: "new line",
      measures: [
        {
          measure: 1,
          voice: 1,
          staff: 1,
          notes: [
            { pitch: 57, start: 0, duration: 2 },
            { pitch: 59, start: 2, duration: 2 },
          ],
        },
      ],
    });
    expect(res.isError).toBeUndefined();
    expect(bar()).toEqual([36, 52, 53, 55]); // nothing changed yet
    store.accept();
    expect(bar()).toEqual([36, 57, 59]);
    expect(project.undo({ author: AGENT }).status).toBe("applied");
    expect(bar()).toEqual([36, 52, 53, 55]);
    await call({ part: 0, reason: "all", measures: [{ measure: 1, notes: [{ pitch: 57, start: 0, duration: 4 }] }] });
    store.accept();
    expect(bar()).toEqual([57]);
  });

  it("previews the other voice as it stays, and drops only the voice being replaced", async () => {
    const { clipId, project, store, call } = pianoSetup();
    await call({ part: 0, reason: "r", measures: [{ measure: 1, voice: 1, staff: 1, notes: [{ pitch: 57, start: 0, duration: 4 }] }] });
    const scope = store.byClip.get(clipId)!.get(0)!.scope;
    expect(scope).toEqual({ voice: 1, staff: 1 });
    const notes = untracked(() => midiClip(project, clipId)!.midi.notes.value).map((n) => ({
      id: n.id,
      pitch: n.pitch,
      start: n.start,
      duration: n.duration,
    }));
    const explicit = Object.fromEntries(notes.filter((n) => n.pitch === 36).map((n) => [n.id, 2 as const]));
    const low = (list: { pitch: number; start: number }[]) => list.filter((n) => n.pitch < 60 && n.start < 4).map((n) => n.pitch);
    expect(low(notesKept(notes, "piano", scope, 0, 4, explicit))).toEqual([36]);
    expect(low(notesKept(notes, "piano", undefined, 0, 4, explicit))).toEqual([]);
  });

  it("names the accepted values and refuses what cannot be written, sending nothing", async () => {
    const { call, store } = pianoSetup();
    const one = (extra: object, notes = [{ pitch: 57, start: 0, duration: 1 }]) =>
      call({ part: 0, reason: "r", measures: [{ measure: 1, notes, ...extra }] });
    expect((await one({ voice: 3, staff: 1 })).content).toMatch(/"voice" must be 1 \(stems up\) or 2 \(stems down\), not 3/);
    expect((await one({ voice: 1 })).content).toMatch(/needs "staff": 0 \(upper.*1 \(lower/);
    expect((await one({ voice: 1, staff: 2 })).content).toMatch(/"staff" must be 0 .* or 1 /);
    expect((await one({ voice: 1, staff: 0 }, [{ pitch: 57, start: 0, duration: 1 }])).content).toMatch(/not on staff 0/);
    expect((await one({ voice: 1, staff: 1 }, [{ pitch: 57, start: 0, duration: 1, voice: 2 } as never])).content).toMatch(/must be 1 or left out/);
    expect(store.count).toBe(0);
  });
});

describe("how a proposed note is written", () => {
  const LETTERS = "CDEFGAB";
  const written = (pitch: number, choice: Spelling | undefined, key: number) => {
    const s = spell(pitch, choice, key);
    return `${LETTERS[s.letter]}${s.alter > 0 ? "#".repeat(s.alter) : "b".repeat(-s.alter)}${s.octave}`;
  };

  /** The names of bar 1 of a part as the preview writes them, and as the score writes them once accepted. */
  function names(templateId: string, fifths: number, make: (notes: { id: string; pitch: number; start: number }[]) => object[], before?: object) {
    const { project } = scoreApp(templateId);
    const part = readParts(project)[templateId === "winds" ? 1 : 0];
    const shift = INSTRUMENTS[part.instrument].transpose;
    project.extension(keyExt).set({ fifths });
    const store = new ProposalStore({ project, span, changed: () => {} });
    const current = () => untracked(() => [...midiClip(project, part.clipId)!.midi.notes.value]);
    const bar = () =>
      current()
        .filter((n) => n.start < 4)
        .sort((a, b) => a.start - b.start || a.pitch - b.pitch);
    if (before) project.edit("spell", () => setSpelling(project, { spellings: { [bar()[0].id]: (before as { first: string }).first } }));
    const notes = make(bar()) as { pitch: number; start: number; duration: number; velocity: number; name?: string }[];
    store.add(part.clipId, 0, notes, meta());
    const stored = () => untracked(() => project.extension(spellingExt).value);
    const choices = proposedSpelling(part.clipId, 0, store.byClip.get(part.clipId)!.get(0)!, current(), part.instrument, span(0), stored(), {});
    const preview = notes.map((n, i) => written(n.pitch + shift, choices[proposedId(part.clipId, 0, i)], 0));
    store.accept();
    return { preview, accepted: bar().map((n) => written(n.pitch + shift, stored()[n.id], 0)) };
  }

  it("draws the names the agent gave, not the key's guess", () => {
    const { preview, accepted } = names("demo", -1, () => [
      { ...note(78, 0), name: "F#5" },
      { ...note(73, 1), name: "C#5" },
      { ...note(70, 2, 2), name: "A#4" },
    ]);
    expect(preview).toEqual(["F#5", "C#5", "A#4"]);
    expect(accepted).toEqual(preview);
  });

  it("reads a name as the written note of a transposing part", () => {
    // A B flat clarinet sounds two semitones below what it reads.
    const { preview, accepted } = names("winds", 0, () => [{ ...note(68, 0, 4), name: "A#4" }]);
    expect(preview).toEqual(["A#4"]);
    expect(accepted).toEqual(preview);
  });

  it("keeps the person's spelling of a note the proposal leaves where it is", () => {
    const { preview, accepted } = names("demo", 0, (bar) => [note(bar[0].pitch, 0), note(72, 1, 3)], { first: "Fb" });
    expect(preview).toEqual(["Fb5", "C5"]);
    expect(accepted).toEqual(preview);
  });

  it("drops the person's spelling when the proposed pitch cannot be written that way", () => {
    const { preview, accepted } = names("demo", 0, () => [note(79, 0, 4)], { first: "Fb" });
    expect(preview).toEqual(["G5"]);
    expect(accepted).toEqual(preview);
  });
});
