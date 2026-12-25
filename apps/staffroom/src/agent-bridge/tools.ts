/**
 * The tools a page serves to an external agent (Claude Code, Codex) for a Staffroom score: the library's project tools working as
 * author "agent" on the written Project, plus `score_guide` and `propose_measures`. See MCP.md.
 */
import { untracked } from "@audiorective/core";
import { mcpTools, type McpTool, type McpToolResult } from "@audiorective/daw/mcp";
import type { Project } from "@audiorective/daw/project";
import { selectionsOf } from "@audiorective/daw/selection";
import { measureCount, measureMapOf, midiClip, readParts, type Part } from "@audiorective/daw/score";
import { AGENT, YOU } from "../authors";
import { INSTRUMENTS, measureAtBeat, meterText, onStaff, pitchOfName } from "@audiorective/score";
import { notationExt, notationWords } from "../notation";
import { GUIDE } from "./guide";
import type { AgentBridgeHost, AgentMode, ProposalResult, ProposalScope, ProposedNote } from "./types";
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

/**
 * What the agent reads about each served library tool. The library's own texts are long (`apply_edits` alone lists every operation of a DAW, about 17,000
 * characters) and a client may cut a long description, so these are short, with the essentials first. Each stays under `MAX_DESCRIPTION`.
 */
export const MAX_DESCRIPTION = 600;
const DESCRIPTIONS: Record<string, string> = {
  read_project:
    "Read the project as text: title, tempo, meter, tracks and clips, your selection and the other writers', the current `version`, undo labels, and the app's operations with their input schemas. Call it again after a conflict. Positions are beats (quarter notes from the start). To read the music use run_operation score.read; for the mode and your proposals use score_status.",
  find: 'Locate content. `{ type: "clips", name?, trackId?, trackName?, range?, relation? }` returns the matching clips (names are not unique: check `count`). `{ type: "marker", name, occurrence? }` returns one marker. Ranges are half-open beats.',
  read_notes:
    'List one clip\'s raw notes as rows `id,pitch,start,duration,velocity,hidden` (pitch is a MIDI number; start and duration are content beats). Example: { "clipId": 0, "range": { "startBeat": 0, "endBeat": 4 } }, where `clipId` is the clip ID or the part\'s index from 0 (score_status lists both) and `range` is optional. For the music as text use run_operation score.read.',
  apply_edits:
    'Raw project edits as ONE undo step, live mode only: { ops: [{ type, ...fields }], expectedVersion?, label? }, for example { "ops": [{ "type": "setTrackVolume", "trackId": "track1", "volume": 0.8 }] }. All or nothing; a conflict means read_project and re-plan. To rewrite music use run_operation score.writeRange (addNotes and removeNotes drop the marks of the notes). A wrong field answers with the allowed list. In propose mode it is refused: use propose_measures.',
  undo: 'Undo your own newest edit (author "agent"); the person\'s edits stay. If anything it touched changed since, the answer is status "conflict" and nothing happens: read again and decide. With nothing of yours left: "nothing-to-undo". No arguments. Live mode only; in propose mode it is refused (use propose_measures; score_status shows the mode).',
  select:
    'Move your own pointer and selection (author "agent"); the person sees it as the agent cursor. It never changes the song or their selection. Give any of: trackId, clipIds, openClipId, noteIds, notes [{ clipId, noteId }], range { startBeat, endBeat }, pointer { beat, trackId? } (null clears). Example: { "noteIds": ["note-3"], "pointer": { "beat": 8 } }. Works in both modes.',
  run_operation:
    'Run an app operation: { name, args, expectedVersion? }. Example: { "name": "score.setMark", "args": { "mark": "staccato", "noteIds": ["note-3"] } }. Start with score.read (score as text, clip IDs). Others: writeRange (replaces every voice unless you pass "voice" 1 or 2, and "staff" on a piano), writeDrumPattern, setKey, setTimeSignature, setTempo, setMeasureCount, setSpelling, setVoice, setNotation, setTitle, setRepeat (fields: read_project). `clipId` may be a part index. Propose mode runs only read-only ones.',
  export_midi:
    'Save the written score\'s MIDI tracks as a Standard MIDI File through the page\'s save handler: { name, ppq?, expectedVersion? }, for example { "name": "piece.mid" }. Tempo and time signatures, notes, controllers and pitch bend are in it; audio, volume, pan and devices are not. Works in both modes.',
};

/** ", notation numbered" for a part that is not on the five-line staff (", notation staff 0 numbered / staff 1 staff" when its staves differ); nothing for the default. */
function notationNote(project: Project, part: Part): string {
  const words = notationWords(project.extension(notationExt).value, part.trackId, part.instrument);
  return words ? `, notation ${words}` : "";
}

function partsText(project: Project): string {
  const parts = untracked(() => readParts(project));
  return parts.length ? parts.map((p, i) => `${i} = ${p.instrument} (clip ${p.clipId})${notationNote(project, p)}`).join("; ") : "none";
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

const isIndex = (value: unknown): value is number | string => typeof value === "number" || (typeof value === "string" && /^\d+$/.test(value));

/** Replace a part index in `clipId` by the clip's ID, in `args` (read_notes) or `args.args` (run_operation). An unknown index is left for the tool to refuse. */
function withClipId(project: Project, args: unknown, nested: boolean): unknown {
  const holder = nested && isRecord(args) ? args.args : args;
  if (!isRecord(holder) || !isIndex(holder.clipId)) return args;
  const part = resolvePart(project, holder.clipId);
  if (typeof part === "string") return args;
  const fixed = { ...holder, clipId: part.clipId };
  return nested ? { ...(args as Record<string, unknown>), args: fixed } : fixed;
}

const partName = (project: Project, part: Part) => project.tracks.find((t) => t.id === part.trackId)?.name ?? part.instrument;

/** The person's selection as a part (index) and a measure (from 1), with `toMeasure` when they selected whole measures: those, their selected note, or their input pointer. Null when they have none. */
function personSelection(project: Project): { part: number | null; measure: number; toMeasure?: number } | null {
  const mine = selectionsOf(project).value[YOU];
  if (!mine) return null;
  const parts = readParts(project);
  const map = measureMapOf(project, parts);
  if (mine.range && mine.pointer) {
    // Whole measures: the pointer names the part, whether or not the measures hold notes.
    const from = measureAtBeat(map, mine.range.startBeat);
    const to = measureAtBeat(map, mine.range.endBeat - 1e-6);
    const part = parts.findIndex((p) => p.trackId === mine.pointer!.trackId);
    if (from && to && part >= 0) return { part, measure: from.index + 1, toMeasure: to.index + 1 };
  }
  const note = mine.notes[0];
  if (note) {
    const clip = midiClip(project, note.clipId);
    const at = clip?.midi.notes.value.find((n) => n.id === note.noteId);
    const measure = at && measureAtBeat(map, at.start);
    if (measure) return { part: parts.findIndex((p) => p.clipId === note.clipId), measure: measure.index + 1 };
  }
  const pointer = mine.pointer;
  const measure = pointer && measureAtBeat(map, pointer.beat);
  if (pointer && measure)
    return {
      part: parts.findIndex((p) => p.trackId === pointer.trackId) < 0 ? null : parts.findIndex((p) => p.trackId === pointer.trackId),
      measure: measure.index + 1,
    };
  return null;
}

type Checked = { clipId: string; measureIndex: number; notes: ProposedNote[]; scope: ProposalScope };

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
    const instrument = INSTRUMENTS[part.instrument];
    if (entry.voice !== undefined && entry.voice !== 1 && entry.voice !== 2)
      return `${where}: "voice" must be 1 (stems up) or 2 (stems down), not ${JSON.stringify(entry.voice)}; leave it out to replace every voice of the measure.`;
    if (entry.staff !== undefined && entry.staff !== 0 && entry.staff !== 1)
      return `${where}: "staff" must be 0 (upper, a piano's right hand) or 1 (lower, the left hand), not ${JSON.stringify(entry.staff)}.`;
    if (entry.staff !== undefined && !instrument.split)
      return `${where}: "staff" is for a part with two staves of notes (a piano); this part has one, leave "staff" out.`;
    if (entry.voice !== undefined && instrument.kit) return `${where}: a drum part has voices of its own (hands up, feet down); leave out "voice".`;
    if (entry.voice !== undefined && instrument.split && entry.staff === undefined)
      return `${where}: this part has two staves, so a voice needs "staff": 0 (upper, the right hand) or 1 (lower, the left hand). Example: { "measure": ${number}, "voice": ${entry.voice}, "staff": 0, "notes": [...] }.`;
    const scope: ProposalScope = {
      ...(entry.voice !== undefined ? { voice: entry.voice } : {}),
      ...(entry.staff !== undefined ? { staff: entry.staff } : {}),
    };
    const measure = map.measures[number - 1];
    const notes: ProposedNote[] = [];
    for (const [j, note] of entry.notes.entries()) {
      const at = `${where}.notes[${j}] (measure ${number})`;
      if (!isRecord(note))
        return `${at}: a note is { pitch, start, duration, velocity? } or { name, start, duration }; example: { "pitch": 60, "start": 0, "duration": 1 }.`;
      const { start, duration, velocity, name, voice } = note;
      let pitch = note.pitch;
      if (name !== undefined) {
        const written = typeof name === "string" ? pitchOfName(name) : undefined;
        if (written === undefined) return `${at}: "name" must be a written note with its octave, such as "Cb5", "F#4" or "Bb3".`;
        const pitchOfPart = written - INSTRUMENTS[part.instrument].transpose;
        if (pitch !== undefined && pitch !== pitchOfPart)
          return `${at}: "${name}" is MIDI pitch ${pitchOfPart}, not ${String(pitch)}; give "name" alone, or a "pitch" that matches.`;
        pitch = pitchOfPart;
      }
      if (typeof pitch !== "number" || !Number.isInteger(pitch) || pitch < 0 || pitch > 127)
        return `${at}: "pitch" must be a MIDI number from 0 to 127 (or give "name", such as "Cb5").`;
      if (typeof start !== "number" || !Number.isFinite(start) || typeof duration !== "number" || !Number.isFinite(duration) || duration <= 0)
        return `${at}: "start" (beats from the measure's start) and "duration" (beats, above 0) must be numbers.`;
      if (velocity !== undefined && (typeof velocity !== "number" || !(velocity >= 0 && velocity <= 1)))
        return `${at}: "velocity" must be from 0 to 1.`;
      if (voice !== undefined && voice !== 1 && voice !== 2)
        return `${at}: "voice" must be 1 (stems up) or 2 (stems down, such as a held bass under moving notes); leave it out for the automatic voice.`;
      if (scope.voice !== undefined && voice !== undefined && voice !== scope.voice)
        return `${at}: the measure is written in voice ${scope.voice}, so a note's "voice" must be ${scope.voice} or left out, not ${JSON.stringify(voice)}; propose the other voice in its own entry.`;
      if (scope.staff !== undefined && !onStaff(part.instrument, scope.staff, pitch))
        return `${at}: pitch ${pitch} is not on staff ${scope.staff} (${scope.staff === 0 ? "middle C and above" : "below middle C"}); propose each staff in its own entry.`;
      if (start < -EPS || start >= measure.beats - EPS)
        return `${at}: start ${start} is outside the measure. Measure ${number} is ${measure.numerator}/${measure.denominator}, ${measure.beats} beats long, so start is from 0 up to (not including) ${measure.beats}. "start" counts from the measure's own start, not from the piece.`;
      if (start + duration > measure.beats + EPS)
        return `${at}: the note runs to beat ${start + duration} but measure ${number} ends at beat ${measure.beats}. Shorten it, or split it into two notes across the barline (the second goes in measure ${number + 1}).`;
      notes.push({
        pitch,
        start: measure.startBeat + Math.max(0, start),
        duration,
        velocity: velocity === undefined ? 0.8 : (velocity as number),
        ...(typeof name === "string" ? { name } : {}),
        ...(voice === 1 || voice === 2 ? { voice } : {}),
      });
    }
    items.push({ clipId: part.clipId, measureIndex: number - 1, notes, scope });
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

  const served: AgentTool[] = SERVED.map((name) => {
    const tool = live.get(name);
    if (!tool) throw new Error(`agent-bridge: mcpTools no longer offers "${name}".`);
    const takesIndex = name === "read_notes" || name === "run_operation";
    return {
      ...tool,
      description: DESCRIPTIONS[name] ?? tool.description,
      ...(name === "read_notes"
        ? {
            inputSchema: {
              ...tool.inputSchema,
              properties: {
                ...(tool.inputSchema.properties as object),
                clipId: { type: ["string", "integer"], description: "Clip ID, or the part's index from 0." },
              },
            },
          }
        : {}),
      async call(raw: unknown): Promise<McpToolResult> {
        const args = takesIndex ? withClipId(project, raw, name === "run_operation") : raw;
        if (mode() === "live") return tool.call(args);
        if (!SAFE_IN_PROPOSE.has(name))
          return refused(
            `Propose mode is on: the person reviews every change before it enters the score, so "${name}" is refused and nothing changed. Send the measures with propose_measures instead; score_status shows the mode and what the person did with earlier proposals.`,
          );
        if (name === "run_operation" && isRecord(args) && typeof args.name === "string") {
          const op = untracked(() => project.operations.list()).find((o) => o.name === args.name);
          if (op && !op.readOnly)
            return refused(
              `Propose mode is on: operation "${op.name}" changes the score, so it is refused and nothing changed. Read with score.read and send your measures with propose_measures instead; score_status shows the mode and what the person did with earlier proposals.`,
            );
        }
        return (look.get(name) ?? tool).call(args);
      },
    };
  });

  const guide: AgentTool = {
    name: "score_guide",
    category: "read",
    description:
      "The manual: how this page works in a musician's terms (reading, writing, the two modes, examples). It is long, so call it once. You do not need it to learn the mode or the parts: score_status answers those in a few lines and the mode can change at any time.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
    async call() {
      const map = untracked(() => measureMapOf(project));
      const text = `${GUIDE}\n\nThis score: ${untracked(() => measureCount(project))} measures in ${meterText(map)}. Parts (index = instrument, clip ID): ${partsText(project)}.\nMode now: ${mode()} (it can change at any time: score_status shows it, so do not call score_guide again for that).`;
      return { content: text, data: { mode: mode() } };
    },
  };

  const status: AgentTool = {
    name: "score_status",
    category: "read",
    description:
      "Short, read-only. Returns the mode now (live or propose; the person can change it at any time), whether your proposals are waiting and for which parts and measures, what the person did with them since your last call (accepted, rejected, dropped because they edited those measures), the person's selection as part and measure (with toMeasure when they selected whole measures), and the parts (index, name, instrument, clip ID). Call it instead of score_guide to learn the mode, and after propose_measures instead of sleeping or re-reading the score.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
    async call() {
      const value = untracked(() => {
        const parts = readParts(project);
        const index = (clipId: string) => parts.findIndex((p) => p.clipId === clipId);
        const asked = host.proposals.status?.() ?? { pending: [], answered: [] };
        const outcome = new Map<number, Record<ProposalResult, number[]>>();
        for (const a of asked.answered) {
          const row = outcome.get(index(a.clipId)) ?? { accepted: [], rejected: [], dropped: [] };
          row[a.result].push(a.measure + 1);
          outcome.set(index(a.clipId), row);
        }
        const pick = (row: Record<ProposalResult, number[]>) =>
          Object.fromEntries((Object.keys(row) as ProposalResult[]).filter((k) => row[k].length).map((k) => [k, row[k].sort((x, y) => x - y)]));
        return {
          mode: mode(),
          pending: asked.pending.map((p) => ({ part: index(p.clipId), measures: p.measures.map((m) => m + 1) })),
          lastProposal: outcome.size ? [...outcome].map(([part, row]) => ({ part, ...pick(row) })) : null,
          selection: personSelection(project),
          parts: parts.map((p, i) => `${i} ${partName(project, p)} ${p.instrument} ${p.clipId}${notationNote(project, p)}`).join("; ") || "none",
        };
      });
      return { content: JSON.stringify(value), data: value };
    },
  };

  const propose: AgentTool = {
    name: "propose_measures",
    category: "edit",
    description:
      'Suggest the notes of whole measures of one part; nothing changes until the person accepts. Propose mode only (live: use run_operation score.writeRange). Arguments: part (index from 0, or clip ID), measures [{ measure (from 1), notes [{ pitch or name ("Cb5"), start (beats from the measure\'s start), duration, velocity? }], voice? 1 or 2, staff? 0 or 1 }], reason. Without voice every voice of the measure is replaced; with voice only that one (a melody in 1 keeps a bass in 2); a piano needs staff (0 upper, 1 lower). Then call score_status.',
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
              voice: {
                type: "integer",
                enum: [1, 2],
                description:
                  "Replace only this voice of the measure (1 stems up, 2 stems down) and keep the other: a melody in voice 1 over a held bass in voice 2 leaves the bass. Omit to replace every voice. The notes are written in this voice.",
              },
              staff: { type: "integer", enum: [0, 1], description: "A piano only: 0 upper (right hand), 1 lower (left hand). Needed with voice." },
              notes: {
                type: "array",
                items: {
                  type: "object",
                  properties: {
                    pitch: { type: "integer", minimum: 0, maximum: 127, description: "MIDI note number. Give this or name." },
                    name: {
                      type: "string",
                      description: 'How the note is written, with its octave, such as "Cb5"; sets the pitch and the spelling. Give this or pitch.',
                    },
                    start: { type: "number", minimum: 0, description: "Beats from the start of this measure." },
                    duration: { type: "number", exclusiveMinimum: 0, description: "Length in beats." },
                    velocity: { type: "number", minimum: 0, maximum: 1 },
                    voice: {
                      type: "integer",
                      enum: [1, 2],
                      description:
                        "Which voice of the staff: 1 stems up, 2 stems down (a held bass under moving notes). Omit for the automatic voice, which already splits a held note from the notes moving over it.",
                    },
                  },
                  required: ["start", "duration"],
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
        return refused(
          `Live mode is on: write the notes yourself with run_operation score.writeRange. propose_measures is for propose mode (score_status shows the mode).`,
        );
      if (!isRecord(args)) return fail("Arguments must be a JSON object.");
      const checked = checkProposal(project, args);
      if (typeof checked === "string") return fail(`${checked} Nothing was proposed.`);
      const sent: number[] = [];
      try {
        for (const item of checked.items) {
          await host.proposals.propose(item.clipId, item.measureIndex, item.notes, checked.reason, item.scope);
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
        next: "Nothing in the score has changed. Use score_status to see the mode and what the person did with this proposal; no need to wait or re-read the score.",
      });
    },
  };

  return [guide, status, ...served, propose];
}
