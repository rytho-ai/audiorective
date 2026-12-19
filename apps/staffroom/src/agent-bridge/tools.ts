/**
 * The tools a page serves to an external agent (Claude Code, Codex) for a Staffroom score: the library's project tools working as
 * author "agent" on the written Project, plus `score_guide` and `propose_measures`. See MCP.md.
 */
import { untracked } from "@audiorective/core";
import { mcpTools, type McpTool, type McpToolResult } from "@audiorective/daw/mcp";
import type { Project } from "@audiorective/daw/project";
import { AGENT, measureCount, measureMapOf, readParts, type Part } from "../binding/parts";
import { meterText } from "../score/meter";
import { GUIDE } from "./guide";
import type { AgentBridgeHost, AgentMode, ProposedNote } from "./types";
import { writtenWorkspace } from "./written-workspace";

export type AgentTool = McpTool;

const EPS = 1e-6;
const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const fail = (message: string, data?: unknown): McpToolResult => ({ content: message, isError: true, ...(data === undefined ? {} : { data }) });
const ok = (value: unknown): McpToolResult => ({ content: JSON.stringify(value, null, 2), data: value });
const refused = (message: string): McpToolResult => fail(message, { status: "refused" });

/** The library tools that make sense for a written score, in the order the agent sees them. Left out: `read_automation` (a score has no automation lanes), `read_device_params`, `listen` and `export_stems` (they render audio, and the written Project is not what plays), `save_as` (a `.dawproject` file; use `score.exportMusicXml`). */
const SERVED = ["read_project", "find", "read_notes", "apply_edits", "undo", "select", "run_operation", "export_midi"] as const;
/** Tools that only look; the same set that `allow: ["read", "export"]` keeps, plus `select`, which moves the agent's own pointer and never the song. */
const SAFE_IN_PROPOSE = new Set(["read_project", "find", "read_notes", "run_operation", "export_midi", "select"]);

const ADDENDA: Record<string, string> = {
  apply_edits:
    "\nStaffroom: this edits raw notes. Removing and adding a note drops the marks (slurs, dynamics, lyrics) it carried, so to rewrite music prefer run_operation score.writeRange (see score_guide).",
  run_operation:
    "\nStaffroom: start with name score.read to see the score as text. score.writeRange rewrites a beat range and keeps the marks of notes that stay. In propose mode only the read-only operations run.",
};

function partsText(project: Project): string {
  const parts = untracked(() => readParts(project));
  return parts.length ? parts.map((p, i) => `${i} = ${p.instrument} (clip ${p.clipId})`).join("; ") : "none";
}

/** A part named by 0-based index (number or digits) or by clip ID. */
function resolvePart(project: Project, value: unknown): Part | string {
  const parts = untracked(() => readParts(project));
  const list = `The parts are: ${partsText(project)}.`;
  if (typeof value === "number" || (typeof value === "string" && /^\d+$/.test(value))) {
    const index = Number(value);
    return parts[index] ?? `There is no part with index ${index}. ${list}`;
  }
  if (typeof value === "string") return parts.find((p) => p.clipId === value) ?? `There is no part with clip ID "${value}". ${list}`;
  return `"part" must be a part's index (counting from 0) or its clip ID. ${list}`;
}

type Checked = { clipId: string; measureIndex: number; notes: ProposedNote[] };

/** Check every measure of a `propose_measures` call; the first problem comes back as a sentence, and then nothing has been sent. */
function checkProposal(project: Project, args: Record<string, unknown>): { reason: string; items: Checked[] } | string {
  if (typeof args.reason !== "string" || !args.reason.trim()) return `"reason" is required: one sentence telling the person why.`;
  const part = resolvePart(project, args.part);
  if (typeof part === "string") return part;
  if (!Array.isArray(args.measures) || args.measures.length === 0) return `"measures" must be a non-empty array of { measure, notes }.`;
  const map = untracked(() => measureMapOf(project));
  const total = map.measures.length;
  const seen = new Set<number>();
  const items: Checked[] = [];
  for (const [i, entry] of args.measures.entries()) {
    const where = `measures[${i}]`;
    if (!isRecord(entry) || !Number.isInteger(entry.measure)) return `${where}: "measure" must be a whole number counting from 1.`;
    const number = entry.measure as number;
    if (number < 1 || number > total) return `${where}: measures count from 1 and the score has 1 to ${total}; there is no measure ${number}.`;
    if (seen.has(number)) return `${where}: measure ${number} is listed twice; put all its notes in one entry.`;
    seen.add(number);
    if (!Array.isArray(entry.notes)) return `${where}: "notes" must be an array (empty for a measure of rests).`;
    const measure = map.measures[number - 1];
    const notes: ProposedNote[] = [];
    for (const [j, note] of entry.notes.entries()) {
      const at = `${where}.notes[${j}] (measure ${number})`;
      if (!isRecord(note)) return `${at}: a note is { pitch, start, duration, velocity? }.`;
      const { pitch, start, duration, velocity } = note;
      if (typeof pitch !== "number" || !Number.isInteger(pitch) || pitch < 0 || pitch > 127)
        return `${at}: "pitch" must be a MIDI number from 0 to 127.`;
      if (typeof start !== "number" || !Number.isFinite(start) || typeof duration !== "number" || !Number.isFinite(duration) || duration <= 0)
        return `${at}: "start" (beats from the measure's start) and "duration" (beats, above 0) must be numbers.`;
      if (velocity !== undefined && (typeof velocity !== "number" || !(velocity >= 0 && velocity <= 1)))
        return `${at}: "velocity" must be from 0 to 1.`;
      if (start < -EPS || start >= measure.beats - EPS)
        return `${at}: start ${start} is outside the measure. Measure ${number} is ${measure.numerator}/${measure.denominator}, ${measure.beats} beats long, so start is from 0 up to (not including) ${measure.beats}. "start" counts from the measure's own start, not from the piece.`;
      if (start + duration > measure.beats + EPS)
        return `${at}: the note runs to beat ${start + duration} but measure ${number} ends at beat ${measure.beats}. Shorten it, or split it into two notes across the barline (the second goes in measure ${number + 1}).`;
      notes.push({ pitch, start: measure.startBeat + Math.max(0, start), duration, velocity: velocity === undefined ? 0.8 : (velocity as number) });
    }
    items.push({ clipId: part.clipId, measureIndex: number - 1, notes });
  }
  return { reason: args.reason.trim(), items };
}

/**
 * The tools to serve for `host.project`. The list is the same in both modes (an MCP client caches it), and `host.mode()` is read at every
 * call, so switching mode needs no reconnect: in `propose` the editing tools are refused with a message that points to `propose_measures`.
 * Serve it with `installAgentBridge`.
 */
export function agentTools(host: AgentBridgeHost): AgentTool[] {
  const { project } = host;
  const workspace = writtenWorkspace(project);
  const common = { author: AGENT, ...(host.save ? { save: host.save } : {}) };
  /** Every tool; used in live mode. */
  const live = new Map(mcpTools(workspace, common).map((t) => [t.name, t]));
  /** The same tools under the library's own permission `allow: ["read", "export"]`: even a mistake here cannot write, and `read_project` stops listing operations that would be refused. */
  const look = new Map(mcpTools(workspace, { ...common, allow: ["read", "export"] }).map((t) => [t.name, t]));
  const mode = (): AgentMode => host.mode();

  const proposeNote = `In propose mode the editing tools are refused; use propose_measures.`;
  const served: AgentTool[] = SERVED.map((name) => {
    const tool = live.get(name);
    if (!tool) throw new Error(`agent-bridge: mcpTools no longer offers "${name}".`);
    return {
      ...tool,
      description: tool.description + (ADDENDA[name] ?? "") + (name === "apply_edits" || name === "undo" ? `\nStaffroom: ${proposeNote}` : ""),
      async call(args: unknown): Promise<McpToolResult> {
        if (mode() === "live") return tool.call(args);
        if (!SAFE_IN_PROPOSE.has(name))
          return refused(
            `Propose mode is on: the person reviews every change before it enters the score, so "${name}" is refused and nothing changed. Send the measures with propose_measures instead (see score_guide).`,
          );
        if (name === "run_operation" && isRecord(args) && typeof args.name === "string") {
          const op = untracked(() => project.operations.list()).find((o) => o.name === args.name);
          if (op && !op.readOnly)
            return refused(
              `Propose mode is on: operation "${op.name}" changes the score, so it is refused and nothing changed. Read with score.read and send your measures with propose_measures instead (see score_guide).`,
            );
        }
        return (look.get(name) ?? tool).call(args);
      },
    };
  });

  const guide: AgentTool = {
    name: "score_guide",
    category: "read",
    description: "How this page works, in a musician's terms, with the parts, the meter and the current mode. Call it first.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
    async call() {
      const map = untracked(() => measureMapOf(project));
      const text = `${GUIDE}\n\nThis score: ${untracked(() => measureCount(project))} measures in ${meterText(map)}. Parts (index = instrument, clip ID): ${partsText(project)}.\nCurrent mode: ${mode()}.`;
      return { content: text, data: { mode: mode() } };
    },
  };

  const propose: AgentTool = {
    name: "propose_measures",
    category: "edit",
    description:
      "Suggest the notes of one or more measures of a part. Nothing in the score changes until the person accepts. Use it in propose mode (live mode refuses it: write with score.writeRange). Arguments: part (0-based index, or the clip ID from score.read), measures [{ measure (from 1), notes [{ pitch (MIDI), start (beats from the measure's own start), duration (beats), velocity? (0 to 1) }] }], reason (one sentence). Each listed measure is replaced as a whole by its notes; an empty list means a measure of rests. A note must start and end inside its measure.",
    inputSchema: {
      type: "object",
      properties: {
        part: { type: ["integer", "string"], description: "The part's index counting from 0, or its clip ID." },
        measures: {
          type: "array",
          minItems: 1,
          items: {
            type: "object",
            properties: {
              measure: { type: "integer", minimum: 1, description: "Measure number, from 1." },
              notes: {
                type: "array",
                items: {
                  type: "object",
                  properties: {
                    pitch: { type: "integer", minimum: 0, maximum: 127 },
                    start: { type: "number", minimum: 0, description: "Beats from the start of this measure." },
                    duration: { type: "number", exclusiveMinimum: 0, description: "Length in beats." },
                    velocity: { type: "number", minimum: 0, maximum: 1 },
                  },
                  required: ["pitch", "start", "duration"],
                },
              },
            },
            required: ["measure", "notes"],
          },
        },
        reason: { type: "string", description: "One sentence for the person: why these notes." },
      },
      required: ["part", "measures", "reason"],
    },
    async call(args) {
      if (mode() !== "propose")
        return refused(`Live mode is on: write the notes yourself with run_operation score.writeRange. propose_measures is for propose mode.`);
      if (!isRecord(args)) return fail("Arguments must be a JSON object.");
      const checked = checkProposal(project, args);
      if (typeof checked === "string") return fail(`${checked} Nothing was proposed.`);
      const sent: number[] = [];
      try {
        for (const item of checked.items) {
          await host.proposals.propose(item.clipId, item.measureIndex, item.notes, checked.reason);
          sent.push(item.measureIndex + 1);
        }
      } catch (error) {
        const cause = error instanceof Error ? error.message : String(error);
        return fail(`The score could not take the proposal: ${cause}${sent.length ? ` (measures already sent: ${sent.join(", ")})` : ""}`);
      }
      return ok({
        status: "proposed",
        measures: checked.items.map((i) => i.measureIndex + 1),
        notes: checked.items.reduce((n, i) => n + i.notes.length, 0),
        next: "Nothing in the score has changed. The person will accept or reject each measure; read the score again later to see the outcome.",
      });
    },
  };

  return [guide, ...served, propose];
}
