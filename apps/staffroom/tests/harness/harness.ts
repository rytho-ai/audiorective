/**
 * A page with no UI: a Staffroom score with the app's operations and the agent bridge, for `scripts/mcp-e2e.mjs`.
 * `?relay=ws://127.0.0.1:<port>` picks the relay. `window.harness` is what the script uses to switch mode and look at the score.
 */
import { untracked } from "@audiorective/core";
import { agentTools, installAgentBridge, type AgentCall, type AgentMode, type ProposalResult, type ProposedNote } from "../../src/agent-bridge";
import { partsExt, readParts } from "@audiorective/daw/score";
import { YOU } from "../../src/authors";
import { scoreApp } from "./score-app";

const { project } = scoreApp();
let mode: AgentMode = "live";
const proposals: { clipId: string; measureIndex: number; notes: readonly ProposedNote[]; reason: string }[] = [];
const calls: AgentCall[] = [];
/** What the person did with proposed measures since the agent last asked (the page's proposal card does this in the real app). */
const answered: { clipId: string; measure: number; result: ProposalResult }[] = [];

const settled = new Set<string>();
const pendingOf = () => {
  const by = new Map<string, number[]>();
  for (const p of proposals) if (!settled.has(`${p.clipId}:${p.measureIndex}`)) by.set(p.clipId, [...(by.get(p.clipId) ?? []), p.measureIndex]);
  return [...by].map(([clipId, measures]) => ({ clipId, measures }));
};

const bridge = installAgentBridge({
  tools: agentTools({
    project,
    mode: () => mode,
    proposals: {
      propose: (clipId, measureIndex, notes, reason) => void proposals.push({ clipId, measureIndex, notes, reason }),
      status: () => {
        return { pending: pendingOf(), answered: answered.splice(0) };
      },
    },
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
  /** The person answers a proposed measure (0-based) of the flute: the agent hears of it in score_status. */
  personAnswers: (measure: number, result: ProposalResult) => {
    const clipId = readParts(project)[0].clipId;
    settled.add(`${clipId}:${measure}`);
    answered.push({ clipId, measure, result });
  },
  /** A person turns the second part into the drum kit (the instrument menu's change, without the sampler): the clip to write drums into. */
  personMakesDrums: () => {
    const second = readParts(project)[1];
    project.edit(
      "person drums",
      () =>
        project.extension(partsExt).update((d) => {
          d[second.trackId] = "drums";
        }),
      { author: YOU },
    );
    return second.clipId;
  },
  /** A person's edit, as author "you". */
  personSetsTempo: (bpm: number) => project.edit("person tempo", () => project.setTempoChanges([{ beat: 0, bpm }]), { author: YOU }),
};
