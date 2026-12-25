/**
 * Drawing the score: turns the Project (and the agent's proposal) into render parts, calls VexFlow through render.ts, then refreshes the overlay, status line, menus and lyric field.
 *
 * Reads: the Project cells, `state`, the agent's proposal.
 */

import { proposals } from "../app/agent-session";
import { revealedNotes, WAITING } from "../reveal";
import { AGENT_GLOW_MS, drawnNotes } from "./agent-reveal";
import { notesKept, proposedId, proposedSpelling } from "../proposals";
import { scoreHost, wrap } from "../app/dom";
import { staffNotations } from "../notation";
import { fretsCell, keyCell, map, marksCell, notationCell, parts, project, registry, repeatsCell, spellingCell, voicesCell } from "../app/model";
import { state } from "../app/state";
import { midiClip } from "@audiorective/daw/score";
import { placeLyricField } from "../edit/lyrics";
import { type RenderPart, renderScore } from "../render";
import { type Fret, type MarksData, measureSpan, type SourceNote, type Spelling } from "@audiorective/score";
import { fitMenus } from "./menus";
import { renderOverlay } from "./overlay";
import { renderStatus } from "./status";

function paint() {
  const css = getComputedStyle(document.documentElement);
  const v = (name: string) => css.getPropertyValue(name).trim();
  return { ink: v("--ink"), you: v("--you"), agent: v("--agent"), muted: v("--rest") };
}

/** The parts as the renderer takes them; `withProposal: false` leaves the agent's open proposal out (what is printed is the written score). */
export function renderParts(withProposal = true): RenderPart[] {
  const proposal = state.showOriginal || !withProposal ? undefined : proposals;
  return parts().map((p) => {
    const voices = voicesCell.value;
    let notes: SourceNote[] = drawnNotes(p.clipId);
    // An agent's edit that is still being shown; what is printed is the written score, which already has all of it.
    const reveal = withProposal ? state.reveals.get(p.clipId) : undefined;
    if (reveal) notes = revealedNotes(reveal.before, notes, reveal.beats, reveal.step);
    const proposed = proposal?.byClip.get(p.clipId);
    if (proposed) {
      for (const [m, add] of proposed) {
        const [from, to] = measureSpan(map(), m);
        notes = notesKept(notes, p.instrument, add.scope, from, to, voices);
        add.notes.forEach((n, i) => {
          const v = n.voice ?? add.scope?.voice;
          notes.push({ id: proposedId(p.clipId, m, i), pitch: n.pitch, start: n.start, duration: n.duration, ...(v ? { voice: v } : {}) });
        });
      }
    }
    const notation = staffNotations(notationCell.value, p.trackId, p.instrument);
    return { clipId: p.clipId, trackId: p.trackId, instrument: p.instrument, notes, ...(notation.some((n) => n !== "staff") ? { notation } : {}) };
  });
}

/** How each note on the page is written: the song's choices, and those of the agent's open proposal for its notes. */
function spellings(): Readonly<Record<string, Spelling>> {
  const stored = spellingCell.value;
  if (state.showOriginal || !proposals.open) return stored;
  const out: Record<string, Spelling> = { ...stored };
  for (const p of parts()) {
    const notes = midiClip(project, p.clipId)?.midi.notes.value ?? [];
    for (const [m, add] of proposals.byClip.get(p.clipId) ?? [])
      Object.assign(out, proposedSpelling(p.clipId, m, add, notes, p.instrument, measureSpan(map(), m), stored, voicesCell.value));
  }
  return out;
}

/** Spelling, frets and marks as drawn: the song's, and for notes an agent's edit has not taken off the staff yet, what they had. */
function looks(drawn: readonly RenderPart[]) {
  const spelling = spellings();
  const frets = fretsCell.value;
  const marks = marksCell.value;
  const old = [...state.reveals.values()].map((r) => r.look);
  if (!old.length) return { spelling, frets, marks };
  const places: Record<string, Fret> = { ...frets };
  const spelled: Record<string, Spelling> = Object.assign({}, ...old.map((o) => o.spelling), spelling);
  const marked: Record<string, MarksData["notes"][string]> = Object.assign({}, ...old.map((o) => o.marks.notes), marks.notes);
  for (const p of drawn) {
    const reveal = state.reveals.get(p.clipId);
    if (!reveal) continue;
    const edge = reveal.beats[reveal.step + 1] ?? Infinity;
    for (const n of p.notes) {
      const id = n.id.startsWith(WAITING) ? n.id.slice(WAITING.length) : n.id;
      const place = (n.start < edge ? reveal.places?.after : reveal.places?.before)?.get(id);
      if (place) places[n.id] = place;
      if (id === n.id) continue;
      if (reveal.look.spelling[id]) spelled[n.id] = reveal.look.spelling[id];
      if (reveal.look.marks.notes[id]) marked[n.id] = reveal.look.marks.notes[id];
    }
  }
  return { spelling: spelled, frets: places, marks: { ...marks, notes: marked } };
}

export function render() {
  const width = Math.max(320, wrap.clientWidth);
  const rp = renderParts();
  const now = performance.now();
  const agentNotes = new Set<string>();
  for (const [id, t] of state.recentAgent) if (now - t < AGENT_GLOW_MS) agentNotes.add(id);
  for (const p of rp) for (const n of p.notes) if (n.id.startsWith("p:")) agentNotes.add(n.id);
  // An old note the writing has not reached is still the old one, also when the edit keeps its id.
  for (const p of rp) {
    const reveal = state.reveals.get(p.clipId);
    const edge = reveal?.beats[reveal.step + 1];
    if (edge !== undefined) for (const n of p.notes) if (n.start >= edge) agentNotes.delete(n.id);
  }
  // In selected measures the box says what is selected, so what the agent just wrote there keeps the agent's colour.
  const sel = state.selection?.kind === "notes" ? state.selection : undefined;
  const selected = new Set(sel?.measures ? sel.ids.filter((id) => !agentNotes.has(id)) : sel?.ids);
  state.layout = renderScore(scoreHost, {
    parts: rp,
    map: map(),
    width,
    ...looks(rp),
    repeats: repeatsCell.value,
    registry,
    key: keyCell.value.fifths,
    concert: state.concert,
    selected,
    agentNotes,
    paint: paint(),
    ...(state.lyricEntry
      ? {
          lyricEdit: { part: state.lyricEntry.part, verses: state.lyricEntry.verses, noteId: state.lyricEntry.noteId, verse: state.lyricEntry.verse },
        }
      : {}),
  });
  wrap.style.height = `${state.layout.height}px`;
  fitMenus();
  renderOverlay();
  renderStatus();
  placeLyricField();
}
