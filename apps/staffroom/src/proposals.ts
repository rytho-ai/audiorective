/**
 * The open proposals: measures an agent suggested over MCP (`propose_measures`) that the person has not yet accepted or rejected. The overlay,
 * the proposal card, the per-measure ✓ ✕ and "accept all" read this store. Nothing here touches the DOM; the app wires `changed` to a redraw.
 *
 * A proposal is one measure of one part, with the notes it would hold, who proposed it and why. Accepting writes through the
 * `score.writeRange` operation as author "agent", so notes that stay keep their marks, and everything accepted together is one undo step.
 */
import type { Project } from "@audiorective/daw/project";
import { type WriteRangeResult } from "@audiorective/daw/score";
import {
  INSTRUMENTS,
  onStaff,
  planRange,
  resolveSpelling,
  spellingFits,
  voicesOnStaff,
  type InstrumentId,
  type SourceNote,
  type Spelling,
  type Voice,
} from "@audiorective/score";
import type { ProposalScope } from "./agent-bridge/types";
import { AGENT } from "./authors";
import { t } from "./i18n";
import type { NoteInit } from "./templates";

/** Who proposed. Only an agent connected over MCP proposes; the field stays so `pendingBy` and `takeAnswered` name whose proposals they mean. */
export type ProposalSource = "external";

/** What one proposed measure holds. `notes` start at beats from the start of the piece. */
export type ProposedMeasure = { notes: NoteInit[]; by: ProposalSource; reason: string; label: string; scope?: ProposalScope };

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
export function writeMeasure(
  project: Project,
  [from, to]: readonly [number, number],
  clipId: string,
  notes: readonly NoteInit[],
  scope: ProposalScope = {},
): WriteRangeResult {
  return project.operations.call(
    "score.writeRange",
    {
      clipId,
      from,
      to,
      ...(scope.voice ? { voice: scope.voice } : {}),
      ...(scope.staff !== undefined ? { staff: scope.staff } : {}),
      notes: notes.map((x) => ({
        pitch: x.pitch,
        start: x.start,
        duration: x.duration,
        velocity: x.velocity,
        ...(x.name ? { name: x.name } : {}),
        ...(x.voice ? { voice: x.voice } : {}),
      })),
    },
    { author: AGENT },
  ) as WriteRangeResult;
}

/**
 * The notes of a part that stay on the page while a proposed measure `[from, to)` is shown: what accepting would replace is gone from the preview.
 * Without a voice that is every note starting in the range; with a voice only that voice of that staff, as the notes are now, so the other voice is still drawn.
 */
export function notesKept(
  notes: readonly SourceNote[],
  instrument: InstrumentId,
  scope: ProposalScope | undefined,
  from: number,
  to: number,
  explicit: Readonly<Record<string, Voice>>,
): SourceNote[] {
  const { voice, staff } = scope ?? {};
  const here = (n: { pitch: number }) => staff === undefined || onStaff(instrument, staff, n.pitch);
  const voiceOf = voice ? voicesOnStaff(notes, here, explicit) : undefined;
  return notes.filter(
    (n) => n.start < from - 1e-9 || n.start >= to - 1e-9 || !here(n) || (voiceOf !== undefined && (voiceOf.get(n.id) ?? 1) !== voice),
  );
}

/** The ID a proposed note has while it is only drawn: the `i`th note of a measure (0-based) of a part. */
export const proposedId = (clipId: string, measure: number, i: number): string => `p:${clipId}:${measure}:${i}`;

/**
 * How the notes of a proposed measure are written, by `proposedId`, so the preview shows the names accepting would store: the name the agent
 * gave, else the spelling (`stored`) of the note it stays or becomes when that still fits. A note with neither is absent and follows the key.
 */
export function proposedSpelling(
  clipId: string,
  measure: number,
  proposed: Pick<ProposedMeasure, "notes" | "scope">,
  notes: readonly SourceNote[],
  instrument: InstrumentId,
  [from, to]: readonly [number, number],
  stored: Readonly<Record<string, Spelling>>,
  explicit: Readonly<Record<string, Voice>>,
): Record<string, Spelling> {
  const shift = INSTRUMENTS[instrument].transpose;
  const stays = new Set(notesKept(notes, instrument, proposed.scope, from, to, explicit).map((n) => n.id));
  const replaced = notes.filter((n) => !stays.has(n.id));
  // The same matching as the write, so a note inherits here exactly what it keeps there.
  const { keep } = planRange(replaced, from, to, proposed.notes);
  const out: Record<string, Spelling> = {};
  proposed.notes.forEach((n, i) => {
    const written = n.pitch + shift;
    if (n.name) {
      out[proposedId(clipId, measure, i)] = resolveSpelling(written, n.name);
      return;
    }
    const same = keep.find((k) => k.pitch === n.pitch && Math.abs(replaced.find((r) => r.id === k.id)!.start - n.start) < 1e-2);
    const choice = same && stored[same.id];
    if (choice && spellingFits(written, choice)) out[proposedId(clipId, measure, i)] = choice;
  });
  return out;
}

/** What became of one proposed measure: the person accepted it, rejected it, or edited it (which drops the proposal). */
export type ProposalResult = "accepted" | "rejected" | "dropped";
type Answered = { clipId: string; measure: number; by: ProposalSource; result: ProposalResult };

export class ProposalStore {
  /** Proposals answered since an agent last asked (`takeAnswered`). */
  private readonly answered: Answered[] = [];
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

  /** The open proposals made by one source, by part: the measures (0-based) still waiting for the person. */
  pendingBy(by: ProposalSource): { clipId: string; measures: number[] }[] {
    return [...this.byClip]
      .map(([clipId, m]) => ({
        clipId,
        measures: [...m]
          .filter(([, p]) => p.by === by)
          .map(([measure]) => measure)
          .sort((a, b) => a - b),
      }))
      .filter((p) => p.measures.length);
  }

  /** What the person did with `by`'s proposals since the last call: each answered measure (0-based) once. */
  takeAnswered(by: ProposalSource): { clipId: string; measure: number; result: ProposalResult }[] {
    const mine = this.answered.filter((a) => a.by === by);
    for (const a of mine) this.answered.splice(this.answered.indexOf(a), 1);
    return mine.map(({ clipId, measure, result }) => ({ clipId, measure, result }));
  }

  /** Offer `notes` as the new content of a measure. */
  add(
    clipId: string,
    measure: number,
    notes: readonly NoteInit[],
    meta: { by: ProposalSource; reason: string; label: string; scope?: ProposalScope },
  ): void {
    const m = this.byClip.get(clipId) ?? new Map<number, ProposedMeasure>();
    m.set(measure, {
      notes: notes.map((n) => ({
        pitch: n.pitch,
        velocity: n.velocity,
        start: n.start,
        duration: n.duration,
        ...(n.name ? { name: n.name } : {}),
        ...(n.voice ? { voice: n.voice } : {}),
      })),
      ...meta,
    });
    this.byClip.set(clipId, m);
    this.host.changed();
  }

  /** Write proposed measures into the song as one agent edit; all of them when `only` is absent. */
  accept(only?: ProposalKey): void {
    const writes: { clipId: string; measure: number; notes: NoteInit[]; label: string; scope?: ProposalScope }[] = [];
    for (const [clipId, measures] of this.byClip)
      for (const [measure, p] of measures) {
        if (only && ((only.clipId && only.clipId !== clipId) || only.measure !== measure)) continue;
        writes.push({ clipId, measure, notes: p.notes, label: p.label, ...(p.scope ? { scope: p.scope } : {}) });
      }
    if (!writes.length) return;
    const labels = [...new Set(writes.map((w) => w.label))];
    let touched: string[];
    try {
      // One agent edit for everything accepted together; a measure that cannot be written undoes the lot.
      touched = this.host.project.edit(
        labels.length === 1 ? labels[0] : t("agent.proposal"),
        () => writes.flatMap((w) => writeMeasure(this.host.project, this.host.span(w.measure), w.clipId, w.notes, w.scope).touched),
        {
          author: AGENT,
        },
      );
    } catch {
      return;
    }
    this.forget(only, "accepted");
    this.host.changed({ clipId: "", noteIds: touched });
  }

  /** Remove proposed measures from the store and note how each one ended. */
  private forget(only: ProposalKey | undefined, result: ProposalResult): void {
    for (const [clipId, m] of this.byClip) {
      if (only?.clipId && only.clipId !== clipId) continue;
      for (const [measure, p] of m)
        if (!only || only.measure === measure) {
          m.delete(measure);
          this.answered.push({ clipId, measure, by: p.by, result });
        }
      if (!m.size) this.byClip.delete(clipId);
    }
    if (this.answered.length > 200) this.answered.splice(0, this.answered.length - 200);
  }

  /** Reject proposed measures; all of them when `only` is absent. */
  drop(only?: ProposalKey, notify = true): void {
    this.forget(only, "rejected");
    if (notify) this.host.changed();
  }

  /** A human edit in a proposed measure makes that measure's proposal stale. Returns whether one was dropped. */
  invalidate(clipId: string, measure: number): boolean {
    if (!this.byClip.get(clipId)?.has(measure)) return false;
    this.forget({ clipId, measure }, "dropped");
    this.host.changed();
    return true;
  }
}
