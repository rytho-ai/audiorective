import { decode } from "@toon-format/toon";
import { afterEach, describe, expect, test } from "vitest";
import { Project, Workspace, type MidiClip } from "../src";
import { EDIT_OP_SPECS, mcpTools, type McpToolResult } from "../src/mcp";

/** Notes with detune and expression, and clips in seconds, through the page tools. */
const RATE = 48_000;
const cleanups: Array<() => Promise<void> | void> = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

async function song() {
  const project = new Project({ bpm: 120 });
  const keys = project.addTrack("Keys", "midi");
  const context = new AudioContext({ sampleRate: RATE });
  const workspace = await Workspace.create(context, project);
  cleanups.push(async () => {
    workspace.dispose();
    project.dispose();
    await context.close();
  });
  const tools = mcpTools(workspace);
  const call = (name: string, args: unknown): Promise<McpToolResult> => tools.find((tool) => tool.name === name)!.call(args);
  const edit = async (ops: unknown[]) =>
    JSON.parse((await call("apply_edits", { expectedVersion: project.cells.version.value, label: "Test", ops })).content);
  return { project, call, edit, keys };
}
const glide = [
  { time: 0, value: 0 },
  { time: 1, value: 50 },
];

describe("notes with detune and expression through the tools", () => {
  test("addNotes and editNotes take them and read_notes shows them as columns; plain clips keep their columns", async () => {
    const { project, call, edit, keys } = await song();
    const receipt = await edit([
      { type: "addMidiClip", trackId: keys.id, atBeat: 0, duration: 8, as: "clip" },
      {
        type: "addNotes",
        clip: { fromCopy: "clip" },
        notes: [
          { pitch: 60, start: 0, duration: 2, detune: -14, expression: { pitch: glide, gain: [{ time: 0, value: 1 }] } },
          { pitch: 62, start: 2, duration: 1 },
        ],
      },
    ]);
    expect(receipt.status).toBe("applied");
    const clip = project.tracks[0]!.clips[0] as MidiClip;
    const read = await call("read_notes", { clipId: clip.id });
    expect(read.content).toContain("id,pitch,start,duration,velocity,detune,expression,hidden");
    const view = decode(read.content) as { window: { timeBase: string }; notes: Array<{ detune: number | string; expression: string }> };
    expect(view.window.timeBase).toBe("beats");
    expect(view.notes[0]!.detune).toBe(-14);
    expect(JSON.parse(view.notes[0]!.expression)).toEqual({ pitch: glide, gain: [{ time: 0, value: 1 }] });
    expect(view.notes[1]).toMatchObject({ detune: "", expression: "" });
    // The expression read goes back to editNotes unchanged.
    const again = await edit([
      {
        type: "editNotes",
        clip: { clipId: clip.id },
        notes: [{ id: clip.midi.notes.value[1]!.id, expression: JSON.parse(view.notes[0]!.expression) }],
      },
    ]);
    expect(again.status).toBe("applied");
    const plain = await edit([
      { type: "editNotes", clip: { clipId: clip.id }, notes: [{ id: clip.midi.notes.value[0]!.id, detune: 0, expression: null }] },
    ]);
    expect(plain.status).toBe("applied");
    await edit([{ type: "removeNotes", clip: { clipId: clip.id }, noteIds: [clip.midi.notes.value[1]!.id] }]);
    expect((await call("read_notes", { clipId: clip.id })).content).toContain("id,pitch,start,duration,velocity,hidden");
    expect((await edit([{ type: "addNotes", clip: { clipId: clip.id }, notes: [{ pitch: 60, start: 0, duration: 1, detune: 5000 }] }])).status).toBe(
      "rejected",
    );
  });

  test("every curve a note can have is in the schema of the operations, goes in and comes back", async () => {
    const { project, call, edit, keys } = await song();
    const line = [
      { time: 0, value: 0 },
      { time: 1, value: 1 },
    ];
    const expression = { pitch: line, gain: line, timbre: line };
    // the schema closes `expression`, so an agent that checks it can send only what it names
    const closed: string[][] = [];
    const walk = (node: unknown): void => {
      if (typeof node !== "object" || node === null) return;
      const { expression: found, ...rest } = node as { expression?: { properties?: object; additionalProperties?: unknown } };
      if (found?.properties && found.additionalProperties === false) closed.push(Object.keys(found.properties).sort());
      Object.values({ ...rest, found }).forEach(walk);
    };
    walk(EDIT_OP_SPECS);
    expect(closed.length).toBeGreaterThan(0);
    for (const curves of closed) expect(curves).toEqual(["gain", "pitch", "timbre"]);
    const receipt = await edit([
      { type: "addMidiClip", trackId: keys.id, atBeat: 0, duration: 4, as: "clip" },
      { type: "addNotes", clip: { fromCopy: "clip" }, notes: [{ pitch: 60, start: 0, duration: 2, expression }] },
    ]);
    expect(receipt.status).toBe("applied");
    const read = decode((await call("read_notes", { clipId: project.tracks[0]!.clips[0]!.id })).content) as { notes: Array<{ expression: string }> };
    expect(JSON.parse(read.notes[0]!.expression)).toEqual(expression);
  });

  test("a seconds clip shows its time base and is added at atSeconds", async () => {
    const { project, call, edit, keys } = await song();
    const receipt = await edit([
      {
        type: "addMidiClip",
        trackId: keys.id,
        timeBase: "seconds",
        atSeconds: 3,
        duration: 2,
        notes: [{ pitch: 60, start: 0.5, duration: 0.5 }],
        as: "s",
      },
      { type: "addMidiClip", trackId: keys.id, atBeat: 20, duration: 4 },
    ]);
    expect(receipt.status).toBe("applied");
    const [seconds, beats] = project.tracks[0]!.clips;
    const view = decode((await call("read_project", {})).content) as {
      clips: Array<{ id: string; timeBase: string; startSeconds: number; durationSeconds: number }>;
    };
    expect(view.clips.find((clip) => clip.id === seconds!.id)).toMatchObject({ timeBase: "seconds", startSeconds: 3, durationSeconds: 2 });
    expect(view.clips.find((clip) => clip.id === beats!.id)).toMatchObject({ timeBase: "beats" });
    const notes = decode((await call("read_notes", { clipId: seconds!.id })).content) as { window: { timeBase: string } };
    expect(notes.window.timeBase).toBe("seconds");
    const loop = await edit([{ type: "setClipLoop", clip: { clipId: seconds!.id }, loop: { startBeat: 0, endBeat: 1 } }]);
    expect(loop).toMatchObject({ status: "rejected" });
    expect(loop.reason).toContain("seconds MIDI clip");
  });
});
