/**
 * A page with no UI: a Staffroom score with the app's operations and the agent bridge, for `scripts/mcp-e2e.mjs`.
 * `?relay=ws://127.0.0.1:<port>` picks the relay. `window.harness` is what the script uses to switch mode and look at the score.
 */
import { untracked } from "@audiorective/core";
import { agentTools, installAgentBridge, type AgentCall, type AgentMode, type ProposedNote } from "../../src/agent-bridge";
import { YOU, readParts } from "../../src/binding";
import { scoreApp } from "./score-app";

const { project } = scoreApp();
let mode: AgentMode = "live";
const proposals: { clipId: string; measureIndex: number; notes: readonly ProposedNote[]; reason: string }[] = [];
const calls: AgentCall[] = [];

const bridge = installAgentBridge({
  tools: agentTools({
    project,
    mode: () => mode,
    proposals: { propose: (clipId, measureIndex, notes, reason) => void proposals.push({ clipId, measureIndex, notes, reason }) },
    save: () => {},
  }),
  project,
  url: new URLSearchParams(location.search).get("relay") ?? undefined,
  onStatus: (s) => {
    document.getElementById("status")!.textContent = `${s.state}${s.reason ? ` (${s.reason})` : ""}`;
  },
  onCall: (call) => calls.push(call),
});

const notesOf = (clipId: string) =>
  untracked(() => project.tracks.flatMap((t) => t.clips).flatMap((c) => (c.kind === "midi" && c.id === clipId ? c.midi.notes.value : [])));

(window as unknown as { harness: unknown }).harness = {
  setMode: (m: AgentMode) => (mode = m),
  status: () => bridge.status(),
  version: () => untracked(() => project.cells.version.value),
  proposals: () => proposals,
  calls: () => calls,
  flute: () => readParts(project)[0].clipId,
  notesIn: (clipId: string, from: number, to: number) =>
    notesOf(clipId)
      .filter((n) => n.start >= from && n.start < to)
      .map((n) => ({ pitch: n.pitch, start: n.start, duration: n.duration })),
  bpm: () => project.tempoMap.initialBpm,
  /** A person's edit, as author "you". */
  personSetsTempo: (bpm: number) => project.edit("person tempo", () => project.setTempoChanges([{ beat: 0, bpm }]), { author: YOU }),
};
