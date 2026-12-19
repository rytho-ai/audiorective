/**
 * The open proposals: measures an agent suggested and the person has not yet accepted or rejected. One store serves both agents
 * (the scripted demo and an external one over MCP), so the overlay, the proposal card, the per-measure ✓ ✕ and "accept all" work
 * the same for both. Nothing here touches the DOM; the app wires `changed` to a redraw.
 *
 * A proposal is one measure of one part, with the notes it would hold, who proposed it and why. Accepting writes through the
 * `score.writeRange` operation as author "agent", so notes that stay keep their marks, and everything accepted together is one undo step.
 */
import type { Project } from "@audiorective/daw/project";
import { AGENT, type WriteRangeResult } from "./binding";
import type { NoteInit } from "./templates";

export type ProposalSource = "scripted" | "external";

/** What one proposed measure holds. `notes` start at beats from the start of the piece. */
export type ProposedMeasure = { notes: NoteInit[]; by: ProposalSource; reason: string; label: string };

/** Which proposal an action means: one measure (0-based) of one part, or of every part when `clipId` is absent. */
export type ProposalKey = { clipId?: string; measure: number };

export type ProposalHost = {
  project: Project;
  /** `[from, to)` in beats of a measure (0-based). */
  span: (measure: number) => readonly [number, number];
  /** Something about the open proposals or the notes they wrote changed; `info` names notes just written. */
  changed: (info?: { clipId: string; noteIds: readonly string[] }) => void;
};

/** Rewrite the notes that start in `[from, to)` of a part as author "agent", in place, so the marks of the notes that stay stay. */
export function writeMeasure(project: Project, [from, to]: readonly [number, number], clipId: string, notes: readonly NoteInit[]): WriteRangeResult {
  return project.operations.call(
    "score.writeRange",
    { clipId, from, to, notes: notes.map((x) => ({ pitch: x.pitch, start: x.start, duration: x.duration, velocity: x.velocity })) },
    { author: AGENT },
  ) as WriteRangeResult;
}

export class ProposalStore {
  /** clip ID to measure (0-based) to the proposed measure. A measure is in at most one proposal: a new one replaces the old. */
  readonly byClip = new Map<string, Map<number, ProposedMeasure>>();
  constructor(private readonly host: ProposalHost) {}

  /** How many (part, measure) proposals are open. */
  get count(): number {
    let n = 0;
    for (const m of this.byClip.values()) n += m.size;
    return n;
  }
  get open(): boolean {
    return this.count > 0;
  }

  /** The distinct measures that have a proposal, any part. */
  measures(): number[] {
    return [...new Set([...this.byClip.values()].flatMap((m) => [...m.keys()]))].sort((a, b) => a - b);
  }

  /** What the card says: who proposed (by source and label), how many measures, and every distinct reason in the order given. */
  summary(): { measures: number; who: { by: ProposalSource; label: string }[]; reasons: string[] } {
    const all = [...this.byClip.values()].flatMap((m) => [...m.values()]);
    const who = new Map(all.map((p) => [`${p.by}:${p.label}`, { by: p.by, label: p.label }]));
    return { measures: this.measures().length, who: [...who.values()], reasons: [...new Set(all.map((p) => p.reason).filter(Boolean))] };
  }

  /** Offer `notes` as the new content of a measure. */
  add(clipId: string, measure: number, notes: readonly NoteInit[], meta: { by: ProposalSource; reason: string; label: string }): void {
    const m = this.byClip.get(clipId) ?? new Map<number, ProposedMeasure>();
    m.set(measure, { notes: notes.map((n) => ({ pitch: n.pitch, velocity: n.velocity, start: n.start, duration: n.duration })), ...meta });
    this.byClip.set(clipId, m);
    this.host.changed();
  }

  /** Write proposed measures into the song as one agent edit; all of them when `only` is absent. */
  accept(only?: ProposalKey): void {
    const writes: { clipId: string; measure: number; notes: NoteInit[]; label: string }[] = [];
    for (const [clipId, measures] of this.byClip)
      for (const [measure, p] of measures) {
        if (only && ((only.clipId && only.clipId !== clipId) || only.measure !== measure)) continue;
        writes.push({ clipId, measure, notes: p.notes, label: p.label });
      }
    if (!writes.length) return;
    const labels = [...new Set(writes.map((w) => w.label))];
    let touched: string[];
    try {
      // One agent edit for everything accepted together; a measure that cannot be written undoes the lot.
      touched = this.host.project.edit(
        labels.length === 1 ? labels[0] : "Agent 的提議",
        () => writes.flatMap((w) => writeMeasure(this.host.project, this.host.span(w.measure), w.clipId, w.notes).touched),
        {
          author: AGENT,
        },
      );
    } catch {
      return;
    }
    this.drop(only, false);
    this.host.changed({ clipId: "", noteIds: touched });
  }

  /** Forget proposed measures; all of them when `only` is absent. */
  drop(only?: ProposalKey, notify = true): void {
    if (!only) this.byClip.clear();
    else
      for (const [clipId, m] of this.byClip) {
        if (!only.clipId || only.clipId === clipId) m.delete(only.measure);
        if (!m.size) this.byClip.delete(clipId);
      }
    if (notify) this.host.changed();
  }

  /** A human edit in a proposed measure makes that measure's proposal stale. Returns whether one was dropped. */
  invalidate(clipId: string, measure: number): boolean {
    if (!this.byClip.get(clipId)?.has(measure)) return false;
    this.drop({ clipId, measure });
    return true;
  }
}
