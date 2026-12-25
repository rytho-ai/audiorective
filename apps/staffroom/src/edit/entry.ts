/**
 * Note entry and selection: input mode, triplets, moving the cursor or the selection, selecting a hit, extending a range, and the palette's duration and dot.
 *
 * Reads: `state`, the layout.
 */

import { fretsCell, map, mine, partClip, parts, project, scoreEnv, shiftOf, syncMine } from "../app/model";
import { selectedNotes, selectionVoice } from "../app/selection";
import { endTriplet, noteLength, state } from "../app/state";
import { editNotes } from "@audiorective/daw/score";
import { YOU } from "../authors";
import type { Layout } from "../render";
import { DURATIONS, measureAtBeat, measureAtTick, TICKS_PER_BEAT, toBeats, toTicks } from "@audiorective/score";
import { scheduleRender } from "../ui/render-loop";
import { renderStatus } from "../ui/status";
import { t } from "../i18n";
import { toast } from "../ui/toast";
import { afterHumanEdit, audition, changeDuration, kitPart } from "./commands";

export function toggleInput() {
  if (state.input) {
    state.input = null;
    endTriplet();
  } else if (state.selection) {
    const sel = state.selection;
    let pos: number;
    if (sel.kind === "rest") pos = sel.start;
    else {
      const n = partClip(sel.part).clip.midi.notes.value.find((x) => sel.ids.includes(x.id));
      pos = sel.measures ? map().measures[sel.measures[0]].startTick : n ? toTicks(n.start) : 0;
    }
    const f = sel.kind === "notes" ? (fretsCell.value[sel.ids[0]] ?? state.layout?.fingering.get(sel.ids[0])) : undefined;
    const voice = selectionVoice();
    state.input = { part: sel.part, staff: sel.staff, pos, string: f?.string ?? 1, ...(voice ? { voice } : {}) };
  } else state.input = { part: 0, staff: 0, pos: 0, string: 1 };
  const p = state.input && parts()[state.input.part];
  mine.selectRange(null);
  mine.point(state.input && p ? { trackId: p.trackId, beat: toBeats(state.input.pos) } : null);
  scheduleRender();
}

const TRIPLET_UNIT: Readonly<Record<number, { unit: number; code: string }>> = {
  12: { unit: 4, code: "32" },
  24: { unit: 8, code: "16" },
  48: { unit: 16, code: "8" },
  96: { unit: 32, code: "q" },
};

/**
 * Ctrl+3: turn a value into a triplet of the next shorter unit filling the same span (an eighth into sixteenth triplets,
 * a quarter into eighth triplets, a half into quarter triplets). A selected note keeps its pitch on the first unit and
 * becomes one undo step; the cursor then waits on the second unit and the next two entries fill the rest. A selected
 * rest, or the input cursor, starts the triplet with the palette value as the span. After the last unit the value the
 * person had comes back.
 */
export function makeTriplet() {
  if (state.tripletRun) return toast(t("triplet.running"));
  let where: { part: number; staff: number; pos: number };
  let span: number;
  const notes = selectedNotes();
  if (!state.input && notes && kitPart(notes.sel.part)) return toast(t("triplet.drums"));
  if (state.input) {
    where = state.input;
    span = toTicks(DURATIONS[state.duration] * (state.dotted ? 1.5 : 1));
  } else if (notes) {
    where = { part: notes.sel.part, staff: notes.sel.staff, pos: toTicks(notes.notes[0].start) };
    span = toTicks(notes.notes[0].duration);
  } else if (state.selection?.kind === "rest") {
    where = { part: state.selection.part, staff: state.selection.staff, pos: state.selection.start };
    span = toTicks(DURATIONS[state.duration] * (state.dotted ? 1.5 : 1));
  } else return toast(t("triplet.needTarget"));
  const triplet = TRIPLET_UNIT[span];
  if (!triplet) return toast(span === 6 || span === 3 ? t("triplet.tooShort") : t("triplet.values"));
  const bar = measureAtTick(map(), where.pos);
  if (!bar || bar.compound) return toast(t("triplet.compound"));
  if ((where.pos - bar.startTick) % span !== 0 || where.pos + span > bar.startTick + bar.ticks) return toast(t("triplet.placement"));
  const restore = { duration: state.duration, dotted: state.dotted };
  const voice = state.input ? state.input.voice : selectionVoice();
  const first = where.pos + (notes && !state.input ? triplet.unit : 0);
  if (notes && !state.input) {
    const { clip } = partClip(notes.sel.part);
    const ids = notes.notes.map((n) => n.id);
    project.edit(
      t("palette.triplet"),
      () => {
        editNotes(project, clip, scoreEnv(), (draft) => {
          for (const n of draft) if (ids.includes(n.id!)) n.duration = triplet.unit / TICKS_PER_BEAT;
        });
      },
      { author: YOU },
    );
    afterHumanEdit(notes.sel.part, [notes.notes[0].start]);
    state.lastPitch.set(`${where.part}:${where.staff}`, notes.notes[0].pitch + shiftOf(where.part));
  }
  state.tripletRun = { end: where.pos + span, unit: triplet.unit, restore };
  state.duration = triplet.code;
  state.dotted = false;
  state.input = { part: where.part, staff: where.staff, pos: first, string: state.input?.string ?? 1, ...(voice ? { voice } : {}) };
  const p = parts()[where.part];
  mine.point({ trackId: p.trackId, beat: toBeats(first) });
  scheduleRender();
}

export function moveSelection(dir: 1 | -1) {
  if (!state.layout) return;
  if (state.input) {
    const step = toTicks(noteLength());
    const max = map().totalTicks - 1;
    state.input = { ...state.input, pos: Math.max(0, Math.min(max, state.input.pos + dir * step)) };
    mine.point({ trackId: parts()[state.input.part].trackId, beat: toBeats(state.input.pos) });
    scheduleRender();
    return;
  }
  if (!state.selection) return;
  const sel = state.selection;
  const list = state.layout.hits.filter((h) => h.part === sel.part && h.staff === sel.staff).sort((a, b) => a.start - b.start);
  const at = list.findIndex((h) =>
    sel.kind === "notes" ? h.noteIds.some((id) => sel.ids.includes(id)) : h.rest && h.start === sel.start && (h.voice ?? 1) === (sel.voice ?? 1),
  );
  const next = list[at + dir];
  if (!next) return;
  selectHit(next);
}

export function selectHit(h: Layout["hits"][number], keyIndex?: number) {
  if (h.rest) {
    state.selection = { kind: "rest", part: h.part, staff: h.staff, start: h.start, ...(h.voice ? { voice: h.voice } : {}) };
    syncMine(null, []);
    mine.point({ trackId: parts()[h.part].trackId, beat: toBeats(h.start) });
  } else {
    const ids = keyIndex === undefined ? h.noteIds.filter((id) => !id.startsWith("p:")) : [h.noteIds[keyIndex]].filter((id) => !id.startsWith("p:"));
    if (!ids.length) {
      toast(t("proposal.notYet"));
      return;
    }
    state.selection = { kind: "notes", part: h.part, staff: h.staff, ids, anchor: ids[0] };
    syncMine(h.part, ids);
    const clip = partClip(h.part).clip;
    audition(
      h.part,
      clip.midi.notes.value.filter((n) => ids.includes(n.id)).map((n) => n.pitch),
    );
  }
  scheduleRender();
}

/** Grow the selection from its anchor note to the clicked note, over every note of the part between them. Shift+click. */
export function extendSelection(clickedId: string) {
  if (state.selection?.kind !== "notes") return;
  const sel = state.selection;
  const { clip } = partClip(sel.part);
  const notes = clip.midi.notes.value;
  const anchor = notes.find((n) => n.id === (sel.anchor ?? sel.ids[0]));
  const clicked = notes.find((n) => n.id === clickedId);
  if (!anchor || !clicked) return;
  const lo = Math.min(anchor.start, clicked.start);
  const hi = Math.max(anchor.start, clicked.start);
  const ids = notes.filter((n) => n.start >= lo - 1e-9 && n.start <= hi + 1e-9).map((n) => n.id);
  state.selection = { kind: "notes", part: sel.part, staff: sel.staff, ids, anchor: anchor.id };
  syncMine(sel.part, ids);
  scheduleRender();
}

/** Select the whole measures `a` to `b` (from 0, in either order) of a part, empty ones included. */
export function selectMeasures(part: number, staff: number, a: number, b: number) {
  const [from, to] = [Math.min(a, b), Math.max(a, b)];
  const measureOf = (start: number) => measureAtBeat(map(), start)?.index ?? -1;
  const ids = partClip(part)
    .clip.midi.notes.value.filter((n) => measureOf(n.start) >= from && measureOf(n.start) <= to)
    .map((n) => n.id);
  state.selection = { kind: "notes", part, staff, ids, measures: [from, to] };
  syncMine(part, ids, [from, to]);
  scheduleRender();
}

/** A dot makes a value half as long again; the score writes it from the 32nd (a dotted 64th is not a whole tick) to the half note. */
const canDot = (code: string) => code !== "w" && code !== "64";
const ORDER = ["64", "32", "16", "8", "q", "h", "w"];
/** Shorter (-1) or longer (+1) palette value, for tab input where digits are frets. */
export function stepDuration(dir: 1 | -1) {
  const i = Math.max(0, Math.min(ORDER.length - 1, ORDER.indexOf(state.duration) + dir));
  setDuration(ORDER[i]);
}
export function setDuration(code: string) {
  endTriplet();
  state.duration = code;
  if (!canDot(code)) state.dotted = false;
  if (!state.input && state.selection?.kind === "notes") changeDuration();
  renderStatus();
}
export function toggleDot() {
  endTriplet();
  if (!canDot(state.duration)) return;
  state.dotted = !state.dotted;
  if (!state.input && state.selection?.kind === "notes") changeDuration();
  renderStatus();
}
