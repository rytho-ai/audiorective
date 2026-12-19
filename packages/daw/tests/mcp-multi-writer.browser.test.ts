import { decode } from "@toon-format/toon";
import { afterEach, describe, expect, test } from "vitest";
import { Project, Workspace } from "../src";
import { mcpTools, type McpToolCategory, type McpToolResult } from "../src/mcp";
import { selectionFor } from "../src/selection";

const cleanups: Array<() => Promise<void> | void> = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

async function setup() {
  const project = new Project({ bpm: 120 });
  const track = project.addTrack("Keys", "midi");
  const a = project.addMidiClip(track.id, { duration: 4, notes: [{ id: "n1", pitch: 60, velocity: 0.5, start: 0, duration: 1 }] }, 0).id;
  const b = project.addMidiClip(track.id, { duration: 4, notes: [] }, 8).id;
  const context = new AudioContext({ sampleRate: 48_000 });
  const workspace = await Workspace.create(context, project);
  cleanups.push(async () => {
    workspace.dispose();
    project.dispose();
    await context.close();
  });
  const set = (options: { author?: string; allow?: readonly McpToolCategory[] }) => {
    const tools = mcpTools(workspace, options);
    const call = async (name: string, args: unknown = {}): Promise<McpToolResult> => tools.find((tool) => tool.name === name)!.call(args);
    return { tools, call, names: tools.map((tool) => tool.name) };
  };
  return { project, track, a, b, set };
}
const move = (version: string, clipId: string, atBeat: number) => ({
  expectedVersion: version,
  label: "Move",
  ops: [{ type: "moveClip", clip: { clipId }, position: { atBeat } }],
});
const beat = (project: Project, id: string) => project.tracks[0].clips.find((clip) => clip.id === id)!.time;

describe("mcpTools with an author", () => {
  test("undo and select are listed only with an author, and the policy applies", async () => {
    const { set } = await setup();
    expect(set({}).names).not.toContain("undo");
    expect(set({}).names).not.toContain("select");
    expect(set({ author: "bot" }).names).toEqual(expect.arrayContaining(["apply_edits", "undo", "select"]));
    expect(set({ author: "bot", allow: ["read"] }).names).not.toContain("undo");
    expect(set({ author: "bot", allow: ["edit"] }).names).toEqual(["apply_edits", "undo", "select"]);
    expect(set({ author: "bot", allow: ["edit"] }).tools.every((tool) => tool.category === "edit")).toBe(true);
    expect(() => set({ author: "  " })).toThrow("mcpTools: author must be a non-empty string.");
  });

  test("edits are recorded under the author and undo takes back only that author's edits", async () => {
    const { project, a, b, set } = await setup();
    const bot = set({ author: "bot" });
    const other = set({ author: "other" });
    const apply = async (who: typeof bot, id: string, at: number) =>
      JSON.parse((await who.call("apply_edits", move(project.cells.version.value, id, at))).content);
    const first = await apply(bot, a, 2);
    expect(first.status).toBe("applied");
    await apply(other, b, 10);
    project.edit("Person edit", () => project.setTitle("Mine"));
    expect(project.cells.historyEntries.value.map(({ label, author }) => [label, author])).toEqual([
      ["Person edit", undefined],
      ["Agent: Move", "other"],
      ["Agent: Move", "bot"],
    ]);
    const undone = JSON.parse((await bot.call("undo")).content);
    expect(undone).toMatchObject({ status: "applied", undone: "Agent: Move", changed: [a] });
    expect(beat(project, a)).toBe(0);
    expect(beat(project, b)).toBe(10);
    expect(project.title).toBe("Mine");
    const none = await bot.call("undo");
    expect(none.isError).toBe(true);
    expect(JSON.parse(none.content)).toMatchObject({ status: "rejected", code: "nothing-to-undo" });
    // A person's later change to the same clip is a conflict, not an overwrite.
    await apply(bot, a, 3);
    project.edit("Person moves it", () => project.moveClip(a, project.tracks[0].id, 5));
    const conflict = await bot.call("undo");
    expect(conflict.isError).toBe(true);
    expect(JSON.parse(conflict.content).status).toBe("conflict");
    expect(project.tracks[0].clips.find((clip) => clip.id === a)!.time).toBe(5);
  });

  test("run_operation records the author too", async () => {
    const { project, set } = await setup();
    const { defineOperation } = await import("../src");
    project.operations.register(
      defineOperation({ name: "retitle", description: "Retitle", input: { type: "object" }, run: (target) => target.setTitle("Op") }),
    );
    await set({ author: "bot" }).call("run_operation", { name: "retitle" });
    expect(project.cells.historyEntries.value[0]).toMatchObject({ label: "Retitle", author: "bot" });
  });

  test("select moves this author's own selection after validating against the project", async () => {
    const { project, a, b, track, set } = await setup();
    const bot = set({ author: "bot" });
    selectionFor(project).selectClips([b]);
    const selected = await bot.call("select", { clipIds: [a], openClipId: a, noteIds: ["n1"], range: { startBeat: 0, endBeat: 4 } });
    expect(JSON.parse(selected.content)).toMatchObject({
      status: "selected",
      selection: { trackId: track.id, clipIds: [a], openClipId: a, noteIds: ["n1"], range: { startBeat: 0, endBeat: 4 } },
    });
    expect(selectionFor(project, "bot").state.value.clipIds).toEqual([a]);
    expect(selectionFor(project).state.value.clipIds).toEqual([b]);
    const version = project.cells.version.value;
    for (const args of [
      {},
      { clipIds: ["nope"] },
      { trackId: "nope" },
      { noteIds: ["zzz"] },
      { range: { startBeat: 4, endBeat: 1 } },
      { extra: 1 },
    ]) {
      const result = await bot.call("select", args);
      expect(result.isError, JSON.stringify(args)).toBe(true);
    }
    expect(selectionFor(project, "bot").state.value.clipIds).toEqual([a]);
    expect(project.cells.version.value).toBe(version);
    expect(JSON.parse((await bot.call("select", { clipIds: [], openClipId: null, trackId: null, range: null })).content).selection).toEqual({
      trackId: null,
      clipIds: [],
      openClipId: null,
      noteIds: [],
      notes: [],
      range: null,
      pointer: null,
    });
  });

  test("select sets notes across clips, reports them, and rejects bad references", async () => {
    const { project, a, b, set } = await setup();
    const audioTrack = project.addTrack("Vox", "audio");
    const audio = project.addAudioClip(audioTrack.id, { sampleRate: 100, channels: [new Float32Array(100)] }, 0).id;
    const bot = set({ author: "bot" });
    const other = set({ author: "other" });
    const second = (project.tracks[0].clips.find(({ id }) => id === b) as { midi: { edit(fn: (n: unknown[]) => void): void } }).midi;
    second.edit((notes) => void notes.push({ id: "m1", pitch: 64, velocity: 0.5, start: 0, duration: 1, channel: 0 }));
    const result = await bot.call("select", {
      openClipId: a,
      notes: [
        { clipId: a, noteId: "n1" },
        { clipId: b, noteId: "m1" },
      ],
    });
    expect(JSON.parse(result.content).selection).toMatchObject({
      openClipId: a,
      noteIds: ["n1"],
      notes: [
        { clipId: a, noteId: "n1" },
        { clipId: b, noteId: "m1" },
      ],
    });
    expect(selectionFor(project, "bot").state.value.notes).toHaveLength(2);
    expect(selectionFor(project).state.value.notes).toEqual([]);
    const view = decode((await other.call("read_project")).content) as { selections: Record<string, { notes: unknown }> };
    expect(view.selections.bot.notes).toEqual([
      { clipId: a, noteId: "n1" },
      { clipId: b, noteId: "m1" },
    ]);
    for (const notes of [
      [{ clipId: "nope", noteId: "n1" }],
      [{ clipId: audio, noteId: "n1" }],
      [{ clipId: a, noteId: "zzz" }],
      "n1",
      [{ clipId: a }],
    ]) {
      expect((await bot.call("select", { notes })).isError, JSON.stringify(notes)).toBe(true);
    }
    expect(selectionFor(project, "bot").state.value.notes).toHaveLength(2);
    expect(JSON.parse((await bot.call("select", { notes: [] })).content).selection.notes).toEqual([]);
  });

  test("select sets the pointer, read_project shows it to others, and a bad pointer is an error", async () => {
    const { project, a, track, set } = await setup();
    const bot = set({ author: "bot" });
    const other = set({ author: "other" });
    await bot.call("select", { clipIds: [a] });
    const set1 = await bot.call("select", { pointer: { trackId: track.id, beat: 6 } });
    expect(JSON.parse(set1.content)).toMatchObject({ selection: { clipIds: [a], pointer: { trackId: track.id, beat: 6 } } });
    expect(selectionFor(project, "bot").state.value.pointer).toEqual({ trackId: track.id, beat: 6 });
    expect(selectionFor(project).state.value.pointer).toBeNull();
    await bot.call("select", { pointer: { beat: 2 } });
    expect(selectionFor(project, "bot").state.value.pointer).toEqual({ trackId: null, beat: 2 });
    const view = decode((await other.call("read_project")).content) as { selections: Record<string, { pointer: unknown }> };
    expect(view.selections.bot.pointer).toEqual({ trackId: null, beat: 2 });
    const version = project.cells.version.value;
    for (const pointer of [{ trackId: "nope", beat: 1 }, { beat: -1 }, { beat: Number.NaN }, {}, { beat: "1" }, { trackId: 3, beat: 1 }, 5]) {
      const result = await bot.call("select", { pointer });
      expect(result.isError, JSON.stringify(pointer)).toBe(true);
    }
    expect(selectionFor(project, "bot").state.value.pointer).toEqual({ trackId: null, beat: 2 });
    expect(project.cells.version.value).toBe(version);
    await bot.call("select", { pointer: null });
    expect(selectionFor(project, "bot").state.value.pointer).toBeNull();
    expect(selectionFor(project, "bot").state.value.clipIds).toEqual([a]);
  });

  test("read_project shows other writers' selections and the history with authors", async () => {
    const { project, a, b, set } = await setup();
    const bot = set({ author: "bot" });
    const other = set({ author: "other" });
    selectionFor(project).selectClips([b]);
    await other.call("select", { clipIds: [a] });
    await bot.call("select", { clipIds: [b] });
    await bot.call("apply_edits", move(project.cells.version.value, a, 2));
    const view = decode((await bot.call("read_project")).content) as {
      selection: { clipIds: string[] };
      selections: Record<string, { clipIds: string[] }>;
      historyEntries: { author: string; side: string; label: string }[];
    };
    expect(view.selection.clipIds).toEqual([b]);
    expect(Object.keys(view.selections)).toEqual(["other"]);
    expect(view.selections.other.clipIds).toEqual([a]);
    expect(view.historyEntries).toMatchObject([{ author: "bot", side: "undo", label: "Agent: Move" }]);
    const mine = decode((await other.call("read_project")).content) as { selections: Record<string, unknown> };
    expect(Object.keys(mine.selections)).toEqual(["bot"]);
    // A tool set without an author sees every named writer.
    const plain = decode((await set({}).call("read_project")).content) as { selections?: unknown };
    expect(Object.keys(plain.selections ?? {}).sort()).toEqual(["bot", "other"]);
  });
});
