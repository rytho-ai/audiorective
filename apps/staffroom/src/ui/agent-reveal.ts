/**
 * The agent's edits as the person sees them: the notes change along the staff in time order with the agent's cursor on them, the page follows
 * when they are out of sight, and the new notes stay in the agent's colour for a while. The Project already holds the finished edit, so
 * playback, undo and saving never wait for this.
 *
 * Reads: the Project, `state.reveals`, `state.layout`, `state.input`.
 */

import { measureAtBeat, type SourceNote } from "@audiorective/score";
import { midiClip } from "@audiorective/daw/score";
import { wrap } from "../app/dom";
import { fretsCell, map, marksCell, parts, project, spellingCell, syncMine, voicesCell } from "../app/model";
import { state } from "../app/state";
import { changedBeats, stepTime } from "../reveal";
import { tabPlaces } from "../tab";
import { scheduleRender } from "./render-loop";

/** How long a note the agent wrote keeps the agent's colour. */
export const AGENT_GLOW_MS = 6000;
/** After the person touched the page it stays where they left it for this long. */
const HANDS_OFF_MS = 2500;
/** Kept clear above and below the system the page scrolls to. */
const MARGIN = 72;

export type ScoreSnapshot = Readonly<{
  notes: ReadonlyMap<string, readonly SourceNote[]>;
  /** What was drawn on notes that may be gone after the edit. */
  marks: (typeof marksCell)["value"];
  spelling: (typeof spellingCell)["value"];
  frets: (typeof fretsCell)["value"];
}>;

/** The notes of a part as they are drawn. */
export function drawnNotes(clipId: string): SourceNote[] {
  const voices = voicesCell.value;
  return (midiClip(project, clipId)?.midi.notes.value ?? []).map((n) => ({
    id: n.id,
    pitch: n.pitch,
    start: n.start,
    duration: n.duration,
    ...(voices[n.id] ? { voice: voices[n.id] } : {}),
  }));
}

/** The score before an agent's call, to show afterwards what the call changed. */
export const snapshotScore = (): ScoreSnapshot => ({
  notes: new Map(parts().map((p) => [p.clipId, drawnNotes(p.clipId)])),
  marks: marksCell.value,
  spelling: spellingCell.value,
  frets: fretsCell.value,
});

let touched = -Infinity;
let ticking = false;

/** Show what changed since `before`. Without motion (the person's system setting, a hidden tab) the notes are simply there, in the agent's colour. */
export function revealSince(before: ScoreSnapshot) {
  const now = performance.now();
  let first: number | undefined;
  for (const p of parts()) {
    const was = before.notes.get(p.clipId);
    if (!was) continue;
    const running = state.reveals.get(p.clipId);
    const old = running?.before ?? was;
    const after = drawnNotes(p.clipId);
    if (!changedBeats(was, after).length) continue;
    const beats = changedBeats(old, after);
    first = Math.min(first ?? Infinity, beats[0] ?? changedBeats(was, after)[0]);
    const known = new Map(was.map((n) => [n.id, n]));
    for (const n of after) if (known.get(n.id)?.pitch !== n.pitch || known.get(n.id)?.start !== n.start) state.recentAgent.set(n.id, now);
    if (!beats.length || document.hidden || matchMedia("(prefers-reduced-motion: reduce)").matches) state.reveals.delete(p.clipId);
    else {
      const look = running?.look ?? before;
      const placesBefore = running?.places?.before ?? tabPlaces(p.instrument, old, look.frets, look.marks);
      const placesAfter = tabPlaces(p.instrument, after, fretsCell.value, marksCell.value);
      const places = placesBefore && placesAfter ? { places: { before: placesBefore, after: placesAfter } } : {};
      state.reveals.set(p.clipId, { before: old, look, ...places, beats, step: 0, startedAt: now });
    }
  }
  if (first === undefined) return;
  setTimeout(scheduleRender, AGENT_GLOW_MS + 100);
  scheduleRender();
  if (state.reveals.size) {
    if (!ticking) requestAnimationFrame(tick);
    ticking = true;
  } else {
    keepMeasures();
    follow(first);
  }
}

function tick() {
  const now = performance.now();
  for (const [clipId, r] of state.reveals) {
    const step = Math.floor((now - r.startedAt) / stepTime(r.beats.length));
    if (step >= r.beats.length) {
      // The colour lasts from the moment the last note is there.
      const old = new Set(r.before.map((n) => n.id));
      for (const n of drawnNotes(clipId)) if (!old.has(n.id) && state.recentAgent.has(n.id)) state.recentAgent.set(n.id, now);
      state.reveals.delete(clipId);
      scheduleRender();
    } else if (step !== r.step) {
      r.step = step;
      scheduleRender();
    }
  }
  const lead = [...state.reveals.values()][0];
  if (lead) {
    follow(lead.beats[lead.step]);
    requestAnimationFrame(tick);
    return;
  }
  ticking = false;
  keepMeasures();
  setTimeout(scheduleRender, AGENT_GLOW_MS + 100);
}

/** Show the finished edit at once: the person is about to act on the score, and must act on the notes that are there. */
export function finishReveals() {
  if (!state.reveals.size) return;
  state.reveals.clear();
  scheduleRender();
}

/** Selected measures stay selected when the agent rewrites them: the selection takes the notes that are there now. */
function keepMeasures() {
  const sel = state.selection;
  if (sel?.kind !== "notes" || !sel.measures) return;
  const [from, to] = sel.measures;
  const at = (start: number) => measureAtBeat(map(), start)?.index ?? -1;
  const ids = drawnNotes(parts()[sel.part].clipId)
    .filter((n) => at(n.start) >= from && at(n.start) <= to)
    .map((n) => n.id);
  state.selection = { kind: "notes", part: sel.part, staff: sel.staff, ids, measures: sel.measures };
  syncMine(sel.part, ids, sel.measures);
}

let shown = -1;
/** Scroll to the system that holds `beat` when it is out of sight, unless the person is using the page. */
function follow(beat: number) {
  const measure = measureAtBeat(map(), beat)?.index;
  const system = state.layout?.systems.find((s) => measure !== undefined && measure >= s.first && measure <= s.last);
  if (!system || system.system === shown) return;
  if (state.input || state.lyricEntry || performance.now() - touched < HANDS_OFF_MS) return;
  shown = system.system;
  const page = wrap.getBoundingClientRect().top;
  const top = page + system.top;
  const height = system.bottom - system.top;
  if (top >= MARGIN && top + height <= innerHeight - MARGIN / 2) return;
  const room = Math.max(MARGIN, (innerHeight - height) / 2);
  scrollTo({ top: scrollY + top - room, behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
}

/** Notice when the person uses the page. Call once. */
export function bindReveal() {
  const touch = () => {
    touched = performance.now();
    shown = -1;
  };
  for (const type of ["wheel", "touchmove"] as const) addEventListener(type, touch, { passive: true, capture: true });
  for (const type of ["pointerdown", "keydown"] as const)
    addEventListener(
      type,
      () => {
        touch();
        finishReveals();
      },
      { capture: true },
    );
}
