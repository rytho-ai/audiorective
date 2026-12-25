/**
 * Drawing the score: turns the Project (and the agent's proposal) into render parts, calls VexFlow through render.ts, then refreshes the overlay, status line, menus and lyric field.
 *
 * Reads: the Project cells, `state`, the agent's proposal.
 */

import { proposals } from "../app/agent-session";
import { notesKept, proposedId, proposedSpelling } from "../proposals";
import { scoreHost, wrap } from "../app/dom";
import { staffNotations } from "../notation";
import { fretsCell, keyCell, map, marksCell, notationCell, parts, project, registry, repeatsCell, spellingCell, voicesCell } from "../app/model";
import { state } from "../app/state";
import { midiClip } from "@audiorective/daw/score";
import { placeLyricField } from "../edit/lyrics";
import { type RenderPart, renderScore } from "../render";
import { measureSpan, type SourceNote, type Spelling } from "@audiorective/score";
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
    const clip = midiClip(project, p.clipId);
    const voices = voicesCell.value;
    let notes: SourceNote[] = clip
      ? clip.midi.notes.value.map((n) => ({
          id: n.id,
          pitch: n.pitch,
          start: n.start,
          duration: n.duration,
          ...(voices[n.id] ? { voice: voices[n.id] } : {}),
        }))
      : [];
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

export function render() {
  const width = Math.max(320, wrap.clientWidth);
  const rp = renderParts();
  const now = performance.now();
  const agentNotes = new Set<string>();
  for (const [id, t] of state.recentAgent) if (now - t < 2500) agentNotes.add(id);
  for (const p of rp) for (const n of p.notes) if (n.id.startsWith("p:")) agentNotes.add(n.id);
  state.layout = renderScore(scoreHost, {
    parts: rp,
    map: map(),
    width,
    spelling: spellings(),
    frets: fretsCell.value,
    marks: marksCell.value,
    repeats: repeatsCell.value,
    registry,
    key: keyCell.value.fifths,
    concert: state.concert,
    selected: new Set(state.selection?.kind === "notes" ? state.selection.ids : []),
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
