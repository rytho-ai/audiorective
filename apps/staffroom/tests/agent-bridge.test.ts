import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { untracked } from "@audiorective/core";
import { AGENT, YOU, readParts } from "../src/binding";
import { GUIDE, agentTools, installAgentBridge, observeCalls, type AgentCall, type AgentMode, type ProposedNote } from "../src/agent-bridge";
import { scoreApp } from "./harness/score-app";

type Sent = { clipId: string; measureIndex: number; notes: readonly ProposedNote[]; reason: string };

function setup(initial: AgentMode = "live") {
  const { project } = scoreApp();
  let mode: AgentMode = initial;
  const sent: Sent[] = [];
  const tools = agentTools({
    project,
    mode: () => mode,
    proposals: { propose: (clipId, measureIndex, notes, reason) => void sent.push({ clipId, measureIndex, notes, reason }) },
    save: () => {},
  });
  const call = async (name: string, args: unknown = {}) => {
    const tool = tools.find((t) => t.name === name);
    if (!tool) throw new Error(`no tool ${name}`);
    return tool.call(args);
  };
  const version = () => untracked(() => project.cells.version.value);
  const flute = readParts(project)[0].clipId;
  return { project, tools, call, sent, version, flute, setMode: (m: AgentMode) => (mode = m) };
}
const bar3 = (flute: string) => ({
  name: "run_operation",
  args: { name: "score.writeRange", args: { clipId: flute, from: 8, to: 12, notes: [{ pitch: 72, start: 8, duration: 4 }] } },
});

describe("the tool list", () => {
  it("is the same in both modes and leaves out the audio-rendering tools", () => {
    const names = (m: AgentMode) => setup(m).tools.map((t) => t.name);
    expect(names("live")).toEqual(names("propose"));
    expect(names("live")).toEqual([
      "score_guide",
      "read_project",
      "find",
      "read_notes",
      "apply_edits",
      "undo",
      "select",
      "run_operation",
      "export_midi",
      "propose_measures",
    ]);
  });

  it("serves read_project from the written Project and lists the score operations", async () => {
    const { call, project } = setup();
    const text = (await call("read_project")).content;
    for (const op of [
      "score.read",
      "score.writeRange",
      "score.setMark",
      "score.setKey",
      "score.setTimeSignature",
      "score.setTempo",
      "score.setRepeat",
    ])
      expect(text).toContain(op);
    expect(text).toContain(project.overview().title);
  });

  it("score_guide gives the guide, the parts and the current mode", async () => {
    const { call, setMode } = setup();
    const live = (await call("score_guide")).content;
    expect(live).toContain(GUIDE);
    expect(live).toContain("Current mode: live");
    expect(live).toMatch(/0 = flute \(clip /);
    setMode("propose");
    expect((await call("score_guide")).content).toContain("Current mode: propose");
  });

  it("keeps the guide in MCP.md equal to the one the tool serves", () => {
    const md = readFileSync(new URL("../MCP.md", import.meta.url), "utf8");
    expect(md).toContain(GUIDE);
  });
});

describe("propose mode", () => {
  it("refuses apply_edits, undo and an editing operation, and leaves the Project untouched", async () => {
    const { call, version, flute } = setup("propose");
    const v = version();
    const edits = await call("apply_edits", { expectedVersion: v, label: "x", ops: [{ type: "setMarkers", markers: [] }] });
    expect(edits.isError).toBe(true);
    expect(edits.content).toContain("propose_measures");
    const undo = await call("undo");
    expect(undo.isError).toBe(true);
    expect(undo.content).toContain("propose_measures");
    const op = await call(...(Object.values(bar3(flute)) as [string, unknown]));
    expect(op.isError).toBe(true);
    expect(op.content).toContain("score.writeRange");
    expect(op.content).toContain("propose_measures");
    expect(version()).toBe(v);
  });

  it("still reads: score.read, read_project, read_notes, find and export_midi", async () => {
    const { call, flute } = setup("propose");
    const read = await call("run_operation", { name: "score.read" });
    expect(read.isError).toBeFalsy();
    expect(read.content).toContain("Part");
    expect((await call("read_project")).isError).toBeFalsy();
    expect((await call("read_notes", { clipId: flute })).isError).toBeFalsy();
    expect((await call("find", { type: "clips" })).isError).toBeFalsy();
    expect((await call("export_midi", { name: "a.mid" })).isError).toBeFalsy();
  });

  it("does not list editing operations that would be refused in read_project", async () => {
    const { call } = setup("propose");
    const text = (await call("read_project")).content;
    expect(text).toContain("score.read");
    expect(text).not.toContain("score.writeRange");
  });

  it("lets the agent move its own selection pointer without changing the song", async () => {
    const { call, version, flute, project } = setup("propose");
    const v = version();
    const res = await call("select", { openClipId: flute });
    expect(res.isError).toBeFalsy();
    expect(version()).toBe(v);
    expect(project.overview().title).toBeTruthy();
  });
});

describe("propose_measures", () => {
  it("hands each measure to the sink in beats from the start of the piece and leaves the version unchanged", async () => {
    const { call, sent, version, flute } = setup("propose");
    const v = version();
    const res = await call("propose_measures", {
      part: 0,
      reason: "Stepwise rise.",
      measures: [
        {
          measure: 3,
          notes: [
            { pitch: 72, start: 0, duration: 1 },
            { pitch: 74, start: 3, duration: 1, velocity: 0.5 },
          ],
        },
        { measure: 4, notes: [] },
      ],
    });
    expect(res.isError).toBeFalsy();
    expect(version()).toBe(v);
    expect(sent).toHaveLength(2);
    expect(sent[0]).toMatchObject({ clipId: flute, measureIndex: 2, reason: "Stepwise rise." });
    expect(sent[0].notes).toEqual([
      { pitch: 72, start: 8, duration: 1, velocity: 0.8 },
      { pitch: 74, start: 11, duration: 1, velocity: 0.5 },
    ]);
    expect(sent[1]).toMatchObject({ measureIndex: 3, notes: [] });
  });

  it("takes a clip ID for the part", async () => {
    const { call, sent, flute } = setup("propose");
    expect((await call("propose_measures", { part: flute, reason: "r", measures: [{ measure: 1, notes: [] }] })).isError).toBeFalsy();
    expect(sent[0].clipId).toBe(flute);
  });

  it("rejects a bad proposal with a helpful message and sends nothing", async () => {
    const { call, sent } = setup("propose");
    const bad = async (args: Record<string, unknown>, expected: RegExp) => {
      const res = await call("propose_measures", { reason: "r", part: 0, ...args });
      expect(res.isError).toBe(true);
      expect(res.content).toMatch(expected);
    };
    await bad({ measures: [{ measure: 1, notes: [{ pitch: 60, start: 4, duration: 1 }] }] }, /outside the measure[\s\S]*4 beats long/);
    await bad({ measures: [{ measure: 1, notes: [{ pitch: 60, start: 3, duration: 2 }] }] }, /split it into two notes across the barline/);
    await bad(
      {
        measures: [
          { measure: 1, notes: [{ pitch: 60, start: 0, duration: 1 }] },
          { measure: 99, notes: [] },
        ],
      },
      /1 to 8; there is no measure 99/,
    );
    await bad({ measures: [{ measure: 0, notes: [] }] }, /count from 1/);
    await bad(
      {
        measures: [
          { measure: 1, notes: [] },
          { measure: 1, notes: [] },
        ],
      },
      /listed twice/,
    );
    await bad({ part: 9, measures: [{ measure: 1, notes: [] }] }, /no part with index 9[\s\S]*0 = flute/);
    await bad({ part: "nope", measures: [{ measure: 1, notes: [] }] }, /no part with clip ID "nope"/);
    await bad({ measures: [{ measure: 1, notes: [{ pitch: 200, start: 0, duration: 1 }] }] }, /MIDI number/);
    await bad({ reason: "  ", measures: [{ measure: 1, notes: [] }] }, /reason/);
    expect(sent).toHaveLength(0);
  });

  it("passes on a refusal from the sink", async () => {
    const { project } = scoreApp();
    const tools = agentTools({
      project,
      mode: () => "propose",
      proposals: {
        propose: () => {
          throw new Error("Another proposal is still open.");
        },
      },
    });
    const res = await tools.find((t) => t.name === "propose_measures")!.call({ part: 0, reason: "r", measures: [{ measure: 1, notes: [] }] });
    expect(res.isError).toBe(true);
    expect(res.content).toContain("Another proposal is still open.");
  });

  it("is refused in live mode, pointing to score.writeRange", async () => {
    const { call, sent } = setup("live");
    const res = await call("propose_measures", { part: 0, reason: "r", measures: [{ measure: 1, notes: [] }] });
    expect(res.isError).toBe(true);
    expect(res.content).toContain("score.writeRange");
    expect(sent).toHaveLength(0);
  });
});

describe("live mode", () => {
  it("records an edit under author agent, and one undo takes back only the agent's step", async () => {
    const { call, project, version, flute } = setup("live");
    const notes = () => untracked(() => project.tracks.flatMap((t) => t.clips).flatMap((c) => (c.kind === "midi" ? c.midi.notes.value : [])));
    // The person edits first: a tempo change as "you".
    project.edit("person edit", () => project.setTempoChanges([{ beat: 0, bpm: 100 }]), { author: YOU });
    const afterYou = version();
    const written = await call(...(Object.values(bar3(flute)) as [string, unknown]));
    expect(written.isError).toBeFalsy();
    expect(JSON.parse(written.content).status).toBe("applied");
    expect(notes().some((n) => n.start === 8 && n.pitch === 72 && n.duration === 4)).toBe(true);
    const entry = untracked(() => project.cells.historyEntries.value)[0];
    expect(entry.author).toBe(AGENT);
    const undone = await call("undo");
    expect(undone.isError).toBeFalsy();
    expect(notes().some((n) => n.start === 8 && n.pitch === 72 && n.duration === 4)).toBe(false);
    expect(project.tempoMap.initialBpm).toBe(100);
    expect(untracked(() => project.cells.history.value.undo)).toBe("person edit");
    expect(version()).not.toBe(afterYou);
  });

  it("apply_edits works as well and reports a conflict when the person edited first", async () => {
    const { call, project, version } = setup("live");
    const v = version();
    project.edit("person", () => project.setTempoChanges([{ beat: 0, bpm: 95 }]), { author: YOU });
    const res = await call("apply_edits", {
      expectedVersion: v,
      label: "tempo",
      ops: [{ type: "setTempoChanges", changes: [{ beat: 0, bpm: 120 }] }],
    });
    expect(res.isError).toBe(true);
    expect(res.content).toContain("conflict");
    expect(project.tempoMap.initialBpm).toBe(95);
  });
});

describe("switching mode at runtime", () => {
  it("changes behaviour on the next call with the same tools", async () => {
    const { call, setMode, flute, version } = setup("live");
    setMode("propose");
    const v = version();
    expect((await call(...(Object.values(bar3(flute)) as [string, unknown]))).isError).toBe(true);
    expect(version()).toBe(v);
    setMode("live");
    expect((await call(...(Object.values(bar3(flute)) as [string, unknown]))).isError).toBeFalsy();
    expect(version()).not.toBe(v);
  });
});

describe("onCall", () => {
  it("reports name, summary, ok, errors, refusals and what changed", async () => {
    const { project, tools, flute, setMode } = setup("live");
    const calls: AgentCall[] = [];
    const seen = observeCalls(tools, (c) => calls.push(c), project);
    const run = (name: string, args: unknown) => seen.find((t) => t.name === name)!.call(args);
    await run("run_operation", { name: "score.read" });
    await run("run_operation", bar3(flute).args);
    setMode("propose");
    await run("apply_edits", { expectedVersion: "x", label: "l", ops: [{ type: "setMarkers", markers: [] }] });
    await run("run_operation", { name: "nope" });
    expect(calls.map((c) => [c.tool, c.ok])).toEqual([
      ["run_operation", true],
      ["run_operation", true],
      ["apply_edits", false],
      ["run_operation", false],
    ]);
    expect(calls[0].summary).toMatch(/^score\.read /);
    expect(calls[0].changed).toBeUndefined();
    expect(calls[1].changed).toMatchObject({ clipIds: [flute], measures: [3] });
    expect(calls[1].changed!.addedNoteIds.length + calls[1].changed!.changedNoteIds.length).toBeGreaterThan(0);
    expect(calls[2]).toMatchObject({ refused: true });
    expect(calls[2].error).toContain("propose_measures");
    expect(calls[3].refused).toBeUndefined();
  });
});

describe("installAgentBridge", () => {
  class FakeSocket {
    static all: FakeSocket[] = [];
    onopen: ((e: unknown) => void) | null = null;
    onmessage: ((e: { data: unknown }) => void) | null = null;
    onclose: ((e: { code?: number }) => void) | null = null;
    onerror: ((e: unknown) => void) | null = null;
    sent: string[] = [];
    closed = false;
    constructor(public url: string) {
      FakeSocket.all.push(this);
    }
    send(data: string) {
      this.sent.push(data);
    }
    close() {
      this.closed = true;
      this.onclose?.({});
    }
  }
  const tick = () => new Promise((r) => setTimeout(r, 0));

  it("reports status, serves list and call over the socket, and reports calls", async () => {
    FakeSocket.all = [];
    const { project, tools } = setup("live");
    const statuses: string[] = [];
    const calls: AgentCall[] = [];
    const bridge = installAgentBridge({
      tools,
      project,
      WebSocket: FakeSocket,
      reconnectMs: 5,
      onStatus: (s) => statuses.push(`${s.state}:${s.reason}`),
      onCall: (c) => calls.push(c),
    });
    expect(bridge.status().state).toBe("connecting");
    const socket = FakeSocket.all[0];
    expect(socket.url).toBe("ws://127.0.0.1:7777");
    socket.onopen?.({});
    expect(bridge.status()).toEqual({ state: "connected", reason: null });
    socket.onmessage?.({ data: JSON.stringify({ id: 1, method: "list" }) });
    socket.onmessage?.({ data: JSON.stringify({ id: 2, method: "call", name: "run_operation", args: { name: "score.read" } }) });
    await tick();
    const replies = socket.sent.map((s) => JSON.parse(s)).filter((m) => m.id !== undefined);
    expect(replies[0].result.map((t: { name: string }) => t.name)).toContain("propose_measures");
    expect(replies[1].result.content).toContain("Score:");
    expect(calls.map((c) => c.tool)).toEqual(["run_operation"]);
    socket.onclose?.({});
    expect(bridge.status()).toEqual({ state: "failed", reason: "lost" });
    bridge.reconnect();
    expect(FakeSocket.all).toHaveLength(2);
    expect(bridge.status().state).toBe("connecting");
    FakeSocket.all[1].onclose?.({ code: 4000 });
    expect(bridge.status()).toEqual({ state: "failed", reason: "replaced" });
    bridge.close();
    expect(bridge.status()).toEqual({ state: "off", reason: null });
    expect(statuses).toContain("connected:null");
  });

  it("says unreachable when the relay was never there", () => {
    FakeSocket.all = [];
    const { tools } = setup("live");
    const bridge = installAgentBridge({ tools, WebSocket: FakeSocket });
    FakeSocket.all[0].onclose?.({});
    expect(bridge.status()).toEqual({ state: "failed", reason: "unreachable" });
    bridge.close();
  });
});
