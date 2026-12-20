/**
 * Lyric entry (Ctrl L): the text field under the note, and each key's step through notes and verses.
 *
 * Reads: `state.lyricEntry`, the Project's lyrics.
 */

import { wrap } from "../app/dom";
import { partClip, project, scoreEnv, syncMine } from "../app/model";
import { selectedNotes } from "../app/selection";
import { endTriplet, state } from "../app/state";
import { lyricOf, midiClipsOf, setLyric } from "@audiorective/daw/score";
import { YOU } from "../authors";
import { LYRIC_LINE } from "../render";
import { lineOf, type LyricKey, lyricStep, lyricTargets } from "@audiorective/score";
import { scheduleRender } from "../ui/render-loop";
import { t } from "../i18n";
import { toast } from "../ui/toast";
import { kitPart } from "./commands";
import { closeChordEditor } from "./marks";

const LYRIC_KEYS: Record<string, LyricKey> = {
  " ": "space",
  "-": "hyphen",
  Enter: "enter",
  ArrowDown: "down",
  ArrowUp: "up",
  Escape: "escape",
};

/** The part's notes that can take a syllable, in time order (see `lyricTargets`). */
function lyricPlan(part: number) {
  const clip = partClip(part).clip;
  return lyricTargets(clip.midi.notes.value.map((n) => ({ id: n.id, pitch: n.pitch, start: n.start })));
}

export function startLyric() {
  const s = selectedNotes();
  if (!s) return toast(t("lyric.needNote"));
  if (kitPart(s.sel.part)) return toast(t("lyric.noDrums"));
  state.input = null;
  endTriplet();
  closeChordEditor();
  const { targetOf } = lyricPlan(s.sel.part);
  const noteId = targetOf.get(s.notes[0].id) ?? s.notes[0].id;
  state.lyricEntry = { part: s.sel.part, staff: s.sel.staff, noteId, verse: 0, verses: 1, field: null, shown: "" };
  state.selection = { kind: "notes", part: s.sel.part, staff: s.sel.staff, ids: [noteId] };
  syncMine(s.sel.part, [noteId]);
  // The field exists and has focus before the next frame, so the first keys typed after Ctrl L or the button are not lost.
  // It stays invisible until `placeLyricField` has put it under the note.
  makeLyricField(state.lyricEntry);
  fillLyricField();
  scheduleRender();
}

/** The text input of a lyric entry, added to the page and ready for keys. */
function makeLyricField(e: NonNullable<typeof state.lyricEntry>) {
  const field = document.createElement("input");
  field.type = "text";
  field.className = "lyricedit";
  field.maxLength = 40;
  field.setAttribute("aria-label", t("mark.lyric"));
  field.autocomplete = "off";
  field.spellcheck = false;
  field.style.opacity = "0";
  field.addEventListener("keydown", lyricKeydown);
  field.addEventListener("blur", () => {
    if (state.lyricEntry?.field === field) applyLyric("escape");
  });
  wrap.appendChild(field);
  e.field = field;
  return field;
}

export function endLyric() {
  const e = state.lyricEntry;
  if (!e) return;
  state.lyricEntry = null;
  const field = e.field;
  if (field) {
    field.remove();
  }
  scheduleRender();
}

/** Put the text field under the note being typed, creating it on first use and filling it when the note or verse changes. */
export function placeLyricField() {
  const e = state.lyricEntry;
  if (!e || !state.layout) return;
  const hit = state.layout.hits.find((h) => h.part === e.part && !h.tab && h.noteIds.includes(e.noteId));
  const slot =
    hit &&
    state.layout.lyrics.find(
      (l) => l.part === e.part && l.system === state.layout!.systems.find((x) => hit.measure >= x.first && hit.measure <= x.last)?.system,
    );
  if (!hit || !slot) return;
  const field = e.field ?? makeLyricField(e);
  const width = 84;
  field.style.left = `${Math.min(Math.max(2, hit.x - width / 2), Math.max(2, wrap.clientWidth - width - 2))}px`;
  field.style.top = `${slot.y + e.verse * LYRIC_LINE - 15}px`;
  field.style.width = `${width}px`;
  field.style.opacity = "";
  if (e.shown !== `${e.noteId}:${e.verse}`) fillLyricField();
  field.scrollIntoView({ block: "nearest", inline: "nearest" });
}

/** Show the stored syllable of the note and verse being typed. Done as soon as the cursor moves, not on the next frame, so fast typing lands in the right place. */
function fillLyricField() {
  const e = state.lyricEntry;
  if (!e?.field) return;
  e.shown = `${e.noteId}:${e.verse}`;
  e.field.value = lineOf(lyricOf(project, e.noteId), e.verse)?.text ?? "";
  e.field.focus();
  e.field.select();
}

function lyricKeydown(ev: KeyboardEvent) {
  const field = ev.currentTarget as HTMLInputElement;
  const mod = ev.ctrlKey || ev.metaKey;
  let key: LyricKey | undefined = LYRIC_KEYS[ev.key];
  if (mod && ev.key.toLowerCase() === "z") {
    ev.preventDefault();
    ev.stopPropagation();
    const r = project.undo({ author: YOU });
    if (r.status !== "applied") toast(t("history.nothingToUndo"));
    fillLyricField();
    scheduleRender();
    return;
  }
  if (mod || ev.altKey) return;
  if (ev.key === "ArrowLeft" && field.selectionStart === 0 && field.selectionEnd === 0) key = "left";
  else if (ev.key === "ArrowRight" && field.selectionStart === field.value.length && field.selectionEnd === field.value.length) key = "right";
  if (!key) return;
  ev.preventDefault();
  ev.stopPropagation();
  applyLyric(key);
}

/** One key of the entry: store the syllable (one undo step by the person) and move on. See `lyricStep`. */
function applyLyric(key: LyricKey) {
  const e = state.lyricEntry;
  if (!e) return;
  const step = lyricStep(lyricPlan(e.part).order, (id) => lyricOf(project, id), { noteId: e.noteId, verse: e.verse }, e.field?.value ?? "", key);
  if (step.write) {
    const { noteId, verse, line } = step.write;
    project.edit(
      line ? t("lyric.edit", { text: line.text }) : t("lyric.clear"),
      () => setLyric(project, midiClipsOf(project), scoreEnv(), { noteId, verse, line }),
      {
        author: YOU,
      },
    );
  }
  if (!step.next) return endLyric();
  const moved = step.next.noteId !== e.noteId;
  e.noteId = step.next.noteId;
  e.verse = step.next.verse;
  e.verses = Math.max(e.verses, e.verse + 1);
  if (moved) {
    state.selection = { kind: "notes", part: e.part, staff: e.staff, ids: [e.noteId] };
    syncMine(e.part, [e.noteId]);
  }
  fillLyricField();
  scheduleRender();
}
