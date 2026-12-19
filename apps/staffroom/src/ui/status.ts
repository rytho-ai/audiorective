/**
 * The line under the score and the state of the palette buttons (pressed, disabled), and the refresh of the menus that depend on the selection.
 *
 * Reads: `state` (selection, input, palette value, lyric entry), the marks cell.
 */

import { $ } from "../app/dom";
import { keyCell, keyOf, map, marksCell, parts, project, shiftOf, spellingCell, tabOf } from "../app/model";
import { selectedNotes, selectedRange } from "../app/selection";
import { state } from "../app/state";
import { midiClip } from "../binding";
import { TECH_MARK, type TechKey, markWords } from "../edit/marks";
import { drumForKey } from "../score/drums";
import { INSTRUMENTS, isKit, isTab } from "../score/instruments";
import { measureAtTick, toTicks } from "../score/meter";
import { commandApplies, type StaffCommand } from "../score/staff";
import { pitchName } from "../score/notation";
import { renderDynMenu, renderKeyMenu, renderMeterMenu, renderRepeatMenu } from "./menus";
import { renderTempo } from "./tempo";

const DUR_NAME: Record<string, string> = {
  "64": "六十四分音符",
  "32": "三十二分音符",
  "16": "十六分音符",
  "8": "八分音符",
  q: "四分音符",
  h: "二分音符",
  w: "全音符",
};
/** "Flute · bar 3 beat 2" for a tick position; beats count in the meter's own unit (dotted quarters in 6/8). */
export function where(part: number, ticks: number) {
  const bar = measureAtTick(map(), ticks) ?? map().measures[0];
  const beat = (ticks - bar.startTick) / bar.beatTicks + 1;
  return `${INSTRUMENTS[parts()[part].instrument].name} · 第 ${bar.index + 1} 小節第 ${Number.isInteger(beat) ? beat : beat.toFixed(2).replace(/0$/, "")} 拍`;
}

function noteName(part: number, pitch: number, id: string) {
  if (isKit(parts()[part].instrument)) return `${drumForKey(pitch)?.name.zh ?? "不在鼓組對應表裡"}（MIDI ${pitch}）`;
  const shift = shiftOf(part);
  const written = pitchName(pitch + shift, spellingCell.value[id], keyOf(part));
  const f = state.layout?.fingering.get(id);
  return `${written}${shift % 12 !== 0 ? `（實際 ${pitchName(pitch, spellingCell.value[id], keyCell.value.fifths)}）` : ""}${f ? ` · 第 ${f.string} 弦 ${f.fret} 格` : ""}`;
}
export function renderStatus() {
  const el = $("#selinfo");
  const valueName = `${state.dotted ? "附點" : ""}${DUR_NAME[state.duration]}${state.tripletRun ? "三連音" : ""}`;
  if (state.lyricEntry)
    el.textContent = `歌詞輸入 · ${INSTRUMENTS[parts()[state.lyricEntry.part].instrument].name} · 第 ${state.lyricEntry.verse + 1} 段 · 空白鍵＝下一個音，連字號＝這個字還沒完，Enter／↓＝下一段，↑＝上一段，Esc＝結束`;
  else if (state.input && tabOf(state.input.part, state.input.staff))
    el.textContent = `輸入模式 · ${where(state.input.part, state.input.pos)} · 第 ${state.input.string} 弦 · ${valueName} · 數字鍵輸入格數，↑↓ 換弦，+ 變短、− 變長`;
  else if (state.input && isKit(parts()[state.input.part].instrument))
    el.textContent = `輸入模式 · ${where(state.input.part, state.input.pos)} · ${valueName} · 按鼓件的字母輸入：A 大鼓、B 小鼓、C 閉合腳踏鈸、D 開放腳踏鈸、E 碎音鈸、F 叮叮鈸（同一拍再按另一個字母就是和弦；選一個音按 Delete 刪掉）`;
  else if (state.input) el.textContent = `輸入模式 · ${where(state.input.part, state.input.pos)} · ${valueName} · 按 A–G 輸入`;
  else if (state.selection?.kind === "notes") {
    const sel = state.selection;
    const clip = midiClip(project, parts()[sel.part]?.clipId ?? "");
    const notes = clip?.midi.notes.value.filter((n) => sel.ids.includes(n.id!)) ?? [];
    el.textContent = notes.length
      ? `${where(sel.part, toTicks(notes[0].start))} · ${notes.length > 5 ? `選了 ${notes.length} 個音` : notes.map((n) => noteName(sel.part, n.pitch, n.id)).join("、")} · ${notes[0].duration} 拍${markWords(notes[0].id).length ? ` · ${markWords(notes[0].id).join("、")}` : ""}`
      : "點一顆音符開始編輯";
  } else if (state.selection?.kind === "rest") el.textContent = `${where(state.selection.part, state.selection.start)} · 休止符 · 按 A–G 填入音符`;
  else el.textContent = "點一顆音符或休止符開始編輯，按 N 進入輸入模式";
  document.querySelectorAll<HTMLButtonElement>("[data-dur]").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.dur === state.duration)));
  $("#dotBtn").setAttribute("aria-pressed", String(state.dotted));
  $("#tripletBtn").setAttribute("aria-pressed", String(!!state.tripletRun));
  const marks = state.selection?.kind === "notes" ? marksCell.value.notes[state.selection.ids[0]] : undefined;
  const guitarSelected = state.selection?.kind === "notes" && !!INSTRUMENTS[parts()[state.selection.part].instrument].staves.find(isTab);
  document.querySelectorAll<HTMLButtonElement>("[data-tech]").forEach((b) => {
    const kind = b.dataset.tech as TechKey;
    b.setAttribute("aria-pressed", String(!!marks?.[TECH_MARK[kind]]));
    b.disabled = !guitarSelected;
    if (kind === "bend") {
      const semitones = marks?.["guitar.bend"]?.semitones;
      b.querySelector("span")!.textContent = semitones === 1 ? "推弦 ½" : semitones === 2 ? "推弦 全" : "推弦";
    }
  });
  const chosen = selectedNotes();
  // A drum has no pitch, no spelling, no lyrics, and a struck drum rings by itself: those buttons are greyed while a drum staff is the one being worked on.
  const working = state.input ?? state.selection;
  const applies = (command: StaffCommand) => !working || commandApplies(parts()[working.part].instrument, command);
  document.querySelectorAll<HTMLButtonElement>("[data-acc]").forEach((b) => (b.disabled = !applies("accidental")));
  ($("#respellBtn") as HTMLButtonElement).disabled = !applies("respell");
  document.querySelectorAll<HTMLButtonElement>("[data-mark]").forEach((b) => {
    b.disabled = !chosen || !applies(b.dataset.mark as StaffCommand);
    b.setAttribute("aria-pressed", String(!!chosen && chosen.notes.every((n) => !!marksCell.value.notes[n.id]?.[b.dataset.mark!])));
  });
  const range = selectedRange();
  document.querySelectorAll<HTMLButtonElement>("[data-range]").forEach((b) => {
    const kind = b.dataset.range!;
    b.disabled = !range || (kind === "slur" && !applies("slur"));
    const mark = kind === "slur" ? "slur" : "hairpin";
    b.setAttribute(
      "aria-pressed",
      String(
        !!range &&
          marksCell.value.ranges.some(
            (r) => r.mark === mark && r.from === range.from && r.to === range.to && (kind === "slur" || r.data.direction === kind),
          ),
      ),
    );
  });
  ($("#chordBtn") as HTMLButtonElement).disabled = !chosen;
  ($("#lyricBtn") as HTMLButtonElement).disabled = !chosen || !applies("lyric");
  $("#lyricBtn").setAttribute("aria-pressed", String(!!state.lyricEntry));
  $("#dynBtn").toggleAttribute("disabled", !chosen);
  $("#dynBtn").setAttribute("aria-pressed", String(!!chosen && !!marksCell.value.notes[chosen.notes[0].id]?.dynamic));
  renderDynMenu();
  renderMeterMenu();
  renderKeyMenu();
  renderRepeatMenu();
  renderTempo();
  $("#inputBtn").setAttribute("aria-pressed", String(!!state.input));
}
