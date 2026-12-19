/**
 * A scripted stand-in for an agent. It edits through `applyEdits` as author "agent", exactly the JSON
 * route a real agent uses over MCP, and shows where it works with its own selection pointer.
 */
import type { Project } from "@audiorective/daw/project";
import { selectionFor, selectionsOf } from "@audiorective/daw/selection";
import { AGENT, YOU, midiClip, type Part } from "./binding";
import type { InstrumentId } from "./score/instruments";
import { BEATS_PER_MEASURE } from "./score/notation";
import { phrase, type NoteInit } from "./templates";

export type AgentMode = "live" | "propose";
/** One measure the agent writes; `instrument` targets another part than the task's own. */
type Step = { measure: number; notes: NoteInit[]; instrument?: InstrumentId };
export type AgentTask = { id: string; label: string; instrument: InstrumentId; pace: number; steps: Step[]; reply: string };

const bars = (lines: string[], from = 0): Step[] => lines.map((t, i) => ({ measure: from + i, notes: phrase(from + i, t) }));

export const TASKS: AgentTask[] = [
  {
    id: "cello",
    label: "大提琴低音線",
    instrument: "cello",
    pace: 520,
    reply: "照每小節的和弦（C、Am、F、G、C、Dm、G7、C）走分解和弦，第 8 小節收在主音。",
    steps: bars([
      "C3:1 E3:1 G3:1 E3:1",
      "A2:1 C3:1 E3:1 C3:1",
      "F2:1 A2:1 C3:1 A2:1",
      "G2:1 B2:1 D3:1 B2:1",
      "C3:1 E3:1 G3:1 E3:1",
      "D3:1 F3:1 A3:1 F3:1",
      "G2:1 B2:1 D3:1 F3:1",
      "C3:4",
    ]),
  },
  {
    id: "violin",
    label: "小提琴對位",
    instrument: "violin",
    pace: 520,
    reply: "放在長笛下方一個八度左右，旋律動的時候它停、旋律停的時候它動。",
    steps: bars(["G4:2 E4:1 G4:1", "A4:3 C5:1", "C5:2 A4:2", "D5:1 B4:1 G4:2", "G4:1.5 A4:0.5 G4:2", "F4:2 A4:2", "B4:1 G4:1 A4:1 B4:1", "E4:4"]),
  },
  {
    id: "piano",
    label: "鋼琴和弦",
    instrument: "piano",
    pace: 520,
    reply: "右手每小節兩個二分音符和弦，左手全音符低音，避開長笛的音域。",
    steps: bars([
      "C4+E4+G4+C3:2 C4+E4+G4:2",
      "C4+E4+A4+A2:2 C4+E4+A4:2",
      "C4+F4+A4+F2:2 C4+F4+A4:2",
      "D4+G4+B4+G2:2 D4+G4+B4:2",
      "C4+E4+G4+C3:2 C4+E4+G4:2",
      "D4+F4+A4+D3:2 D4+F4+A4:2",
      "D4+F4+B4+G2:2 D4+F4+G4+B4:2",
      "C4+E4+G4+C3:4",
    ]).map((s) => ({
      ...s,
      // Left-hand notes (below middle C) hold the whole bar.
      notes: s.notes.map((x) => (x.pitch < 60 ? { ...x, duration: BEATS_PER_MEASURE } : x)),
    })),
  },
  {
    id: "flute",
    label: "長笛第 5–6 小節裝飾",
    instrument: "flute",
    pace: 420,
    reply: "把第 5、6 小節的開頭改成十六分音符的經過音，其他音不動。這兩小節是你寫的，改之前先說一聲。",
    steps: bars(["E5:0.25 F5:0.25 G5:0.25 A5:0.25 G5:1 C6:1 E6:1", "D6:1 C6:0.5 B5:0.5 A5:0.5 G5:0.5 A5:1"], 4),
  },
  {
    id: "satb",
    label: "合唱第 5–8 小節",
    instrument: "soprano",
    pace: 260,
    reply: "照 IV V | I vi | ii V | I 續寫四個聲部，避開平行五度和八度，內聲部間距不超過八度。",
    steps: (() => {
      const voices: [InstrumentId, string[]][] = [
        ["soprano", ["C5:2 B4:2", "C5:2 C5:2", "D5:2 B4:2", "C5:4"]],
        ["alto", ["F4:2 D4:2", "E4:2 E4:2", "F4:2 D4:2", "E4:4"]],
        ["tenor", ["A3:2 G3:2", "G3:2 A3:2", "A3:2 G3:2", "G3:4"]],
        ["bass", ["F2:2 G2:2", "C3:2 A2:2", "D3:2 G2:2", "C3:4"]],
      ];
      // Measure by measure, all four voices, the way a person fills a chorale.
      return [0, 1, 2, 3].flatMap((i) => voices.map(([instrument, b]) => ({ measure: 4 + i, notes: phrase(4 + i, b[i]), instrument })));
    })(),
  },
];

export function matchTask(text: string): AgentTask | undefined {
  const t = text.toLowerCase();
  if (/大提琴|低音|cello|bass/.test(t)) return TASKS[0];
  if (/小提琴|對位|violin|counter/.test(t)) return TASKS[1];
  if (/鋼琴|和弦|伴奏|piano|chord/.test(t)) return TASKS[2];
  if (/長笛|裝飾|潤飾|flute/.test(t)) return TASKS[3];
  if (/合唱|四部|續寫|chorale|satb/.test(t)) return TASKS[4];
  return undefined;
}

export type Proposal = { task: AgentTask; byClip: Map<string, Map<number, NoteInit[]>> };

export type AgentHost = {
  project: Project;
  parts: () => readonly Part[];
  measures: () => number;
  mode: () => AgentMode;
  say: (text: string) => void;
  changed: (info?: { clipId: string; noteIds: readonly string[] }) => void;
};

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export class ScriptedAgent {
  busy = false;
  proposal: Proposal | null = null;
  constructor(private readonly host: AgentHost) {}

  /** Is "you" working in this part and measure right now (selected note or input pointer)? */
  private youAreHere(part: Part, measure: number): boolean {
    const mine = selectionsOf(this.host.project).value[YOU];
    if (!mine) return false;
    const from = measure * BEATS_PER_MEASURE;
    const to = from + BEATS_PER_MEASURE;
    if (mine.pointer && mine.pointer.trackId === part.trackId && mine.pointer.beat >= from && mine.pointer.beat < to) return true;
    if (!mine.noteIds.length) return false;
    const clip = midiClip(this.host.project, part.clipId);
    return !!clip?.midi.notes.value.some((n) => mine.noteIds.includes(n.id) && n.start >= from && n.start < to);
  }

  async run(task: AgentTask): Promise<void> {
    if (this.busy || this.proposal) return;
    const partFor = (step: Step) => this.host.parts().find((p) => p.instrument === (step.instrument ?? task.instrument));
    if (!task.steps.some((step) => partFor(step))) {
      this.host.say(`譜上沒有${task.instrument === "cello" ? "大提琴" : task.instrument}聲部，我先不動。`);
      return;
    }
    this.busy = true;
    const live = this.host.mode() === "live";
    const pointer = selectionFor(this.host.project, AGENT);
    const byClip = new Map<string, Map<number, NoteInit[]>>();
    let written = 0;
    const measuresTouched = new Set<number>();
    const skipped: number[] = [];
    this.host.changed();
    for (const step of task.steps) {
      const part = partFor(step);
      if (!part || step.measure >= this.host.measures()) continue;
      pointer.point({ trackId: part.trackId, beat: step.measure * BEATS_PER_MEASURE });
      this.host.changed();
      await sleep(task.pace);
      if (this.youAreHere(part, step.measure)) {
        if (!skipped.includes(step.measure + 1)) skipped.push(step.measure + 1);
        continue;
      }
      if (live) {
        const clip = midiClip(this.host.project, part.clipId);
        if (!clip) break;
        const from = step.measure * BEATS_PER_MEASURE;
        const old = clip.midi.notes.value.filter((x) => x.start >= from - 1e-9 && x.start < from + BEATS_PER_MEASURE - 1e-9).map((x) => x.id);
        const receipt = this.host.project.applyEdits({
          expectedVersion: this.host.project.overview().version,
          label: task.label,
          author: AGENT,
          ops: [
            ...(old.length ? [{ type: "removeNotes" as const, clip: { clipId: part.clipId }, noteIds: old }] : []),
            {
              type: "addNotes" as const,
              clip: { clipId: part.clipId },
              notes: step.notes.map((x) => ({ pitch: x.pitch, start: x.start, duration: x.duration, velocity: x.velocity })),
            },
          ],
        });
        if (receipt.status !== "applied") {
          skipped.push(step.measure + 1);
          continue;
        }
        const created = receipt.createdNotes?.flatMap((c) => c.ids) ?? [];
        this.host.changed({ clipId: part.clipId, noteIds: created });
      } else {
        const m = byClip.get(part.clipId) ?? new Map();
        m.set(step.measure, step.notes);
        byClip.set(part.clipId, m);
        this.proposal = { task, byClip };
        this.host.changed();
      }
      written++;
      measuresTouched.add(step.measure);
    }
    pointer.point(null);
    this.busy = false;
    const skipText = skipped.length ? `第 ${skipped.join("、")} 小節你正在用，我跳過了。` : "";
    if (live) this.host.say(`${task.reply}已寫入 ${measuresTouched.size} 個小節。${skipText}`);
    else if (this.proposal) this.host.say(`${task.reply}這是提議，紫色的 ${measuresTouched.size} 個小節還沒寫進譜裡。${skipText}`);
    else this.host.say(`這次沒有可以提議的小節。${skipText}`);
    this.host.changed();
  }

  /** Write proposed measures into the song as one agent edit; all of them when `only` is absent. */
  accept(only?: { clipId?: string; measure: number }): void {
    const proposal = this.proposal;
    if (!proposal) return;
    const ops: Parameters<Project["applyEdits"]>[0]["ops"][number][] = [];
    for (const [clipId, measures] of proposal.byClip) {
      const clip = midiClip(this.host.project, clipId);
      if (!clip) continue;
      for (const [measure, notes] of measures) {
        if (only && ((only.clipId && only.clipId !== clipId) || only.measure !== measure)) continue;
        const from = measure * BEATS_PER_MEASURE;
        const old = clip.midi.notes.value.filter((x) => x.start >= from - 1e-9 && x.start < from + BEATS_PER_MEASURE - 1e-9).map((x) => x.id);
        if (old.length) ops.push({ type: "removeNotes", clip: { clipId }, noteIds: old });
        ops.push({
          type: "addNotes",
          clip: { clipId },
          notes: notes.map((x) => ({ pitch: x.pitch, start: x.start, duration: x.duration, velocity: x.velocity })),
        });
      }
    }
    if (!ops.length) return;
    const receipt = this.host.project.applyEdits({
      expectedVersion: this.host.project.overview().version,
      label: proposal.task.label,
      author: AGENT,
      ops,
    });
    if (receipt.status === "applied") {
      const created = receipt.createdNotes?.flatMap((c) => c.ids) ?? [];
      this.drop(only);
      this.host.changed({ clipId: "", noteIds: created });
    }
  }

  /** Forget proposed measures; all of them when `only` is absent. */
  drop(only?: { clipId?: string; measure: number }): void {
    if (!this.proposal) return;
    if (!only) this.proposal = null;
    else {
      for (const [clipId, m] of this.proposal.byClip) if (!only.clipId || only.clipId === clipId) m.delete(only.measure);
      if ([...this.proposal.byClip.values()].every((m) => m.size === 0)) this.proposal = null;
    }
    this.host.changed();
  }

  /** A human edit in a proposed measure makes that measure's proposal stale. Returns whether one was dropped. */
  invalidate(clipId: string, measure: number): boolean {
    const m = this.proposal?.byClip.get(clipId);
    if (!m?.has(measure)) return false;
    this.drop({ clipId, measure });
    return true;
  }
}
