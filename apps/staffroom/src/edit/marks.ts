/**
 * Marks on notes: guitar techniques, articulations, slurs, hairpins, dynamics, the chord symbol box, and the words that describe a note's marks.
 *
 * Reads: the marks cell, the selection.
 */

import { CHORD_MARK } from "../app-marks";
import { wrap } from "../app/dom";
import { marksCell, parts, project, registry, scoreEnv, syncSound } from "../app/model";
import { selectedNotes, selectedRange } from "../app/selection";
import { state } from "../app/state";
import { midiClipsOf, setDynamicsMode, setMark, setNaturalVibrato } from "@audiorective/daw/score";
import { YOU } from "../authors";
import { acceptsGuitarMarks, commandApplies, type DynamicsMode, withNoteMark } from "@audiorective/score";
import { t, type MsgId } from "../i18n";
import { staffBox } from "../ui/overlay";
import { scheduleRender } from "../ui/render-loop";
import { toast } from "../ui/toast";
import { kitPart } from "./commands";

/** What is written on a note, in the words a player uses. Guitar techniques kept on a part that has no tab staff are left out, as they are not drawn or played. */
export function markWords(id: string, part?: number): string[] {
  const guitar = part === undefined || acceptsGuitarMarks(parts()[part].instrument);
  const entries = Object.entries(marksCell.value.notes[id] ?? {}).filter(([mark]) => guitar || !mark.startsWith("guitar."));
  const out = entries.map(([mark, data]) => {
    if (mark === "dynamic") return String(data.level);
    if (mark === CHORD_MARK) return String(data.symbol);
    if (mark.startsWith("guitar.")) return techName(mark.slice(7) as TechKey) ?? mark;
    return markName(mark) ?? registry.get(mark)?.describe(data) ?? mark;
  });
  for (const r of marksCell.value.ranges)
    if (r.from === id || r.to === id)
      out.push(
        t(r.from === id ? "marks.rangeStart" : "marks.rangeEnd", {
          name: r.mark === "hairpin" ? hairpinName(r.data.direction as string) : (markName(r.mark) ?? r.mark),
        }),
      );
  return out;
}

// ---------------------------------------------------------------- guitar techniques
export type TechKey = "bend" | "slide" | "legato" | "pm" | "vibrato";
export const TECH_MARK: Record<TechKey, string> = {
  bend: "guitar.bend",
  slide: "guitar.slide",
  legato: "guitar.legato",
  pm: "guitar.pm",
  vibrato: "guitar.vibrato",
};
const techName = (kind: TechKey): string | undefined => (kind in TECH_MARK ? t(`marks.tech.${kind}` as MsgId) : undefined);

/** Toggle a technique on the selected guitar notes; bend cycles ½ → full → off. One undo step by "you". */
export function toggleTechnique(kind: TechKey) {
  if (state.selection?.kind !== "notes") return toast(t("marks.needGuitar"));
  const sel = state.selection;
  if (!acceptsGuitarMarks(parts()[sel.part].instrument)) return toast(t("marks.guitarOnly"));
  if (!sel.ids.length) return toast(t("marks.needGuitar"));
  const current = marksCell.value.notes[sel.ids[0]] ?? {};
  const mark = TECH_MARK[kind];
  project.edit(
    techName(kind)!,
    () => {
      let next = marksCell.value;
      if (kind === "bend") {
        const semitones = current[mark]?.semitones;
        next = withNoteMark(next, sel.ids, mark, semitones === undefined ? { semitones: 1 } : semitones === 1 ? { semitones: 2 } : null);
      } else if (current[mark]) next = withNoteMark(next, sel.ids, mark, null);
      else {
        next = withNoteMark(next, sel.ids, mark, {});
        // A note leads into the next one either by sliding or by hammer-on/pull-off, not both.
        if (kind === "slide") next = withNoteMark(next, sel.ids, TECH_MARK.legato, null);
        if (kind === "legato") next = withNoteMark(next, sel.ids, TECH_MARK.slide, null);
      }
      marksCell.set(next);
      syncSound(sel.part);
    },
    { author: YOU },
  );
  scheduleRender();
}

/** Mark id to message id, for the marks the app names itself; the others are described by their registry entry. */
const MARK_MESSAGES: Record<string, MsgId> = {
  staccato: "marks.staccato",
  tenuto: "marks.tenuto",
  accent: "marks.accent",
  slur: "marks.slur",
  hairpin: "marks.hairpin",
  dynamic: "marks.dynamic",
  pedal: "marks.pedal",
  fermata: "marks.fermata",
  rit: "marks.rit",
  accel: "marks.accel",
  atempo: "marks.atempo",
  [CHORD_MARK]: "marks.chord",
};
/** What a mark is called, in the language in use. */
export const markName = (mark: string): string | undefined => (MARK_MESSAGES[mark] ? t(MARK_MESSAGES[mark]) : undefined);
/** "Crescendo" or "Diminuendo" for a hairpin's direction. */
export const hairpinName = (direction: string): string => t(direction === "crescendo" ? "marks.crescendo" : "marks.diminuendo");

const sameData = (a: Record<string, unknown> | undefined, b: Record<string, unknown>) => !!a && JSON.stringify(a) === JSON.stringify(b);

/** Toggle a note mark on the selected notes (one Undo step by "you"): set it when any note lacks it, clear it when all have it. */
export function toggleNoteMark(mark: string, data: Record<string, unknown> = {}, label = markName(mark) ?? mark) {
  const s = selectedNotes();
  if (!s) return toast(t("marks.needNote"));
  if ((mark === "staccato" || mark === "tenuto") && !commandApplies(parts()[s.sel.part].instrument, mark))
    return toast(t("marks.notForDrums", { name: markName(mark) ?? mark }));
  const all = s.notes.every((n) => sameData(marksCell.value.notes[n.id]?.[mark], data));
  project.edit(
    all ? t("edit.remove", { name: label }) : label,
    () => void setMark(project, midiClipsOf(project), scoreEnv(), { mark, noteIds: s.notes.map((n) => n.id), data, clear: all }),
    { author: YOU },
  );
  scheduleRender();
}

/** Toggle a range mark (slur, hairpin) over the selected notes; it needs a Shift+click selection of two or more notes. */
export function toggleRangeMark(mark: string, data: Record<string, unknown> = {}, label = markName(mark) ?? mark) {
  const range = selectedRange();
  if (!range) return toast(t("marks.needRange"));
  if (mark === "slur" && kitPart(state.selection?.kind === "notes" ? state.selection.part : -1)) return toast(t("marks.slurNotForDrums"));
  const existing = marksCell.value.ranges.find((r) => r.mark === mark && r.from === range.from && r.to === range.to);
  const all = sameData(existing?.data, data);
  project.edit(
    all ? t("edit.remove", { name: label }) : label,
    () => void setMark(project, midiClipsOf(project), scoreEnv(), { mark, range, data, clear: all }),
    {
      author: YOU,
    },
  );
  scheduleRender();
}

/** A dynamic on the first selected note: "from this note on, in this part". `null` clears it. */
export function setDynamic(level: string | null) {
  const s = selectedNotes();
  if (!s) return toast(t("marks.needNote"));
  const first = s.notes[0];
  project.edit(
    level ? t("marks.dynamicEdit", { level }) : t("marks.dynamicRemove"),
    () =>
      void setMark(project, midiClipsOf(project), scoreEnv(), { mark: "dynamic", noteIds: [first.id], data: level ? { level } : {}, clear: !level }),
    { author: YOU },
  );
  scheduleRender();
}

/** How dynamics sound in this song: velocity, gain curve, both, or the default (velocity for steps, gain for a swell on one note). */
/** The song-wide natural-vibrato switch: on gives long notes of instruments that have a vibrato a gentle delayed one. */
export function setNaturalVibratoSwitch(on: boolean) {
  if ((marksCell.value.settings.naturalVibrato !== false) === on) return;
  project.edit(t("parts.vib"), () => setNaturalVibrato(project, scoreEnv(), on), { author: YOU });
}

export function setDynamicsSound(mode: DynamicsMode | undefined) {
  if (marksCell.value.settings.dynamicsMode === mode) return;
  project.edit(t("marks.dynamicsSound"), () => setDynamicsMode(project, scoreEnv(), mode), { author: YOU });
  scheduleRender();
}

// A small text box above the selected note, to type a chord symbol into (Ctrl K).

export function closeChordEditor() {
  state.chordEditor?.remove();
  state.chordEditor = null;
}
export function openChordEditor() {
  const s = selectedNotes();
  if (!s || !state.layout) return toast(t("marks.needNoteChord"));
  closeChordEditor();
  const first = s.notes[0];
  const hit = state.layout.hits.find((h) => h.part === s.sel.part && h.noteIds.includes(first.id));
  const box = hit && staffBox(hit.part, hit.staff, hit.measure);
  if (!hit || !box) return;
  const el = document.createElement("div");
  el.className = "chordedit";
  el.innerHTML = `<input type="text" maxlength="12" placeholder="${t("marks.chordPlaceholder")}" aria-label="${t("marks.chord")}" title="${t("marks.chordKeys")}" />`;
  const field = el.querySelector("input")!;
  field.value = String(marksCell.value.notes[first.id]?.[CHORD_MARK]?.symbol ?? "");
  field.addEventListener("keydown", (ev) => {
    if (ev.key === "Escape") {
      ev.stopPropagation();
      closeChordEditor();
    } else if (ev.key === "Enter") {
      ev.preventDefault();
      const symbol = field.value.trim();
      project.edit(
        symbol ? t("marks.chordEdit", { symbol }) : t("marks.chordRemove"),
        () =>
          void setMark(project, midiClipsOf(project), scoreEnv(), {
            mark: CHORD_MARK,
            noteIds: [first.id],
            data: symbol ? { symbol } : {},
            clear: !symbol,
          }),
        { author: YOU },
      );
      closeChordEditor();
      scheduleRender();
    }
  });
  el.style.visibility = "hidden";
  wrap.appendChild(el);
  state.chordEditor = el;
  const spot = freeSpot(el.offsetWidth, el.offsetHeight, { x: hit.x, y: (box.top + box.bottom) / 2 });
  el.style.left = `${spot.left}px`;
  el.style.top = `${spot.top}px`;
  el.style.visibility = "";
  field.focus({ preventScroll: true });
  field.select();
  el.scrollIntoView({ block: "nearest", inline: "nearest" });
  toast(t("marks.chordToast"));
}

/**
 * Where a `w`×`h` box goes on the score so that it covers no staff (with room for the notes and stems around it), stays inside
 * the score, and is as near `near` as it can be. When no such place exists, the one that covers least.
 */
function freeSpot(w: number, h: number, near: { x: number; y: number }): { left: number; top: number } {
  const width = wrap.clientWidth;
  const height = Math.max(state.layout?.height ?? 0, wrap.clientHeight);
  const left = Math.min(Math.max(4, near.x - 44), Math.max(4, width - w - 4));
  // One rectangle for each staff of each system, with the room that notes, stems and ledger lines take around it.
  const rows = new Map<string, { x0: number; x1: number; top: number; bottom: number }>();
  for (const st of state.layout?.staves ?? []) {
    const key = `${st.system}:${st.part}:${st.staff}`;
    const r = rows.get(key) ?? { x0: st.x, x1: st.x + st.width, top: st.top, bottom: st.bottom };
    r.x0 = Math.min(r.x0, st.x);
    r.x1 = Math.max(r.x1, st.x + st.width);
    rows.set(key, r);
  }
  const PAD = 14;
  const covered = (top: number) =>
    [...rows.values()].reduce((sum, r) => {
      const across = left < r.x1 && left + w > r.x0;
      const overlap = Math.min(top + h, r.bottom + PAD) - Math.max(top, r.top - PAD);
      return across && overlap > 0 ? sum + overlap : sum;
    }, 0);
  const tops = [...rows.values()].flatMap((r) => [r.top - PAD - h - 4, r.bottom + PAD + 14]).filter((t) => t >= 2 && t + h <= height - 2);
  if (!tops.length) return { left, top: Math.max(2, near.y - h / 2) };
  tops.sort((a, b) => covered(a) - covered(b) || Math.abs(a + h / 2 - near.y) - Math.abs(b + h / 2 - near.y));
  return { left, top: tops[0] };
}
