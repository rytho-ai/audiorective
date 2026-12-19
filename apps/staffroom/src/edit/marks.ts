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
import { commandApplies, type DynamicsMode, INSTRUMENTS, isTab, withNoteMark } from "@audiorective/score";
import { staffBox } from "../ui/overlay";
import { scheduleRender } from "../ui/render-loop";
import { toast } from "../ui/toast";
import { kitPart } from "./commands";

/** What is written on a note, in the words a player uses. */
export function markWords(id: string): string[] {
  const out = Object.entries(marksCell.value.notes[id] ?? {}).map(([mark, data]) => {
    if (mark === "dynamic") return String(data.level);
    if (mark === CHORD_MARK) return String(data.symbol);
    if (mark.startsWith("guitar.")) return TECH_NAMES[mark.slice(7) as TechKey] ?? mark;
    return MARK_NAMES[mark] ?? registry.get(mark)?.describe(data) ?? mark;
  });
  for (const r of marksCell.value.ranges)
    if (r.from === id || r.to === id)
      out.push(
        `${r.mark === "hairpin" ? HAIRPIN_NAMES[r.data.direction as keyof typeof HAIRPIN_NAMES] : (MARK_NAMES[r.mark] ?? r.mark)}${r.from === id ? "（起）" : "（止）"}`,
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
const TECH_NAMES: Record<TechKey, string> = { bend: "推弦", slide: "滑音", legato: "搥勾弦", pm: "悶音", vibrato: "顫音" };

/** Toggle a technique on the selected guitar notes; bend cycles ½ → full → off. One undo step by "you". */
export function toggleTechnique(kind: TechKey) {
  if (state.selection?.kind !== "notes") return toast("先選一顆吉他或貝斯的音");
  const sel = state.selection;
  if (!INSTRUMENTS[parts()[sel.part].instrument].staves.find(isTab)) return toast("技巧記號目前只給吉他和貝斯");
  const current = marksCell.value.notes[sel.ids[0]] ?? {};
  const mark = TECH_MARK[kind];
  project.edit(
    `${TECH_NAMES[kind]}`,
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

const MARK_NAMES: Record<string, string> = {
  staccato: "斷奏",
  tenuto: "保持音",
  accent: "重音",
  slur: "圓滑線",
  hairpin: "漸強漸弱",
  dynamic: "力度",
  pedal: "延音踏板",
  fermata: "延長記號",
  rit: "漸慢",
  accel: "漸快",
  atempo: "回原速",
  [CHORD_MARK]: "和弦記號",
};
export const HAIRPIN_NAMES = { crescendo: "漸強", diminuendo: "漸弱" } as const;

const sameData = (a: Record<string, unknown> | undefined, b: Record<string, unknown>) => !!a && JSON.stringify(a) === JSON.stringify(b);

/** Toggle a note mark on the selected notes (one Undo step by "you"): set it when any note lacks it, clear it when all have it. */
export function toggleNoteMark(mark: string, data: Record<string, unknown> = {}, label = MARK_NAMES[mark] ?? mark) {
  const s = selectedNotes();
  if (!s) return toast("先選一顆音符");
  if ((mark === "staccato" || mark === "tenuto") && !commandApplies(parts()[s.sel.part].instrument, mark))
    return toast(`${MARK_NAMES[mark] ?? mark}不適用鼓組：鼓敲下去就會自己響，只有重音和力度會改變聲音`);
  const all = s.notes.every((n) => sameData(marksCell.value.notes[n.id]?.[mark], data));
  project.edit(
    all ? `取消${label}` : label,
    () => void setMark(project, midiClipsOf(project), scoreEnv(), { mark, noteIds: s.notes.map((n) => n.id), data, clear: all }),
    { author: YOU },
  );
  scheduleRender();
}

/** Toggle a range mark (slur, hairpin) over the selected notes; it needs a Shift+click selection of two or more notes. */
export function toggleRangeMark(mark: string, data: Record<string, unknown> = {}, label = MARK_NAMES[mark] ?? mark) {
  const range = selectedRange();
  if (!range) return toast("先選一顆音，再按住 Shift 點最後一顆音，選出一段");
  if (mark === "slur" && kitPart(state.selection?.kind === "notes" ? state.selection.part : -1)) return toast("圓滑線不適用鼓組");
  const existing = marksCell.value.ranges.find((r) => r.mark === mark && r.from === range.from && r.to === range.to);
  const all = sameData(existing?.data, data);
  project.edit(all ? `取消${label}` : label, () => void setMark(project, midiClipsOf(project), scoreEnv(), { mark, range, data, clear: all }), {
    author: YOU,
  });
  scheduleRender();
}

/** A dynamic on the first selected note: "from this note on, in this part". `null` clears it. */
export function setDynamic(level: string | null) {
  const s = selectedNotes();
  if (!s) return toast("先選一顆音符");
  const first = s.notes[0];
  project.edit(
    level ? `力度 ${level}` : "取消力度",
    () =>
      void setMark(project, midiClipsOf(project), scoreEnv(), { mark: "dynamic", noteIds: [first.id], data: level ? { level } : {}, clear: !level }),
    { author: YOU },
  );
  scheduleRender();
}

/** How dynamics sound in this song: velocity, gain curve, both, or the default (velocity for steps, gain for a swell on one note). */
/** The song-wide 自然抖音 switch: on gives long notes of instruments that have a vibrato a gentle delayed one. */
export function setNaturalVibratoSwitch(on: boolean) {
  if ((marksCell.value.settings.naturalVibrato !== false) === on) return;
  project.edit("自然抖音", () => setNaturalVibrato(project, scoreEnv(), on), { author: YOU });
}

export function setDynamicsSound(mode: DynamicsMode | undefined) {
  if (marksCell.value.settings.dynamicsMode === mode) return;
  project.edit("力度的發聲方式", () => setDynamicsMode(project, scoreEnv(), mode), { author: YOU });
  scheduleRender();
}

// A small text box above the selected note, to type a chord symbol into (Ctrl K).

export function closeChordEditor() {
  state.chordEditor?.remove();
  state.chordEditor = null;
}
export function openChordEditor() {
  const s = selectedNotes();
  if (!s || !state.layout) return toast("先選一顆音符，再按 Ctrl K 打和弦");
  closeChordEditor();
  const first = s.notes[0];
  const hit = state.layout.hits.find((h) => h.part === s.sel.part && h.noteIds.includes(first.id));
  const box = hit && staffBox(hit.part, hit.staff, hit.measure);
  if (!hit || !box) return;
  const el = document.createElement("div");
  el.className = "chordedit";
  el.innerHTML = `<input type="text" maxlength="12" placeholder="和弦，例如 Am7" aria-label="和弦記號" title="Enter 確定 · Esc 取消 · 留空清除" />`;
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
        symbol ? `和弦 ${symbol}` : "取消和弦記號",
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
  toast("和弦：Enter 確定 · Esc 取消 · 留空清除");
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
