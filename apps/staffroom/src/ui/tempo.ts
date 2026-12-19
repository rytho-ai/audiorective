/**
 * The tempo button in the top bar and its in-place editor.
 *
 * Reads: the Project's tempo map, the selected measure and the playhead.
 */

import { $ } from "../app/dom";
import { map, project, scoreEnv } from "../app/model";
import { selectedMeasure } from "../app/selection";
import { setTempo } from "@audiorective/daw/score";
import { YOU } from "../authors";
import { bpmText, clampBpm, MAX_BPM, MIN_BPM, positionOfBeat } from "@audiorective/score";
import { scheduleRender } from "./render-loop";
import { writtenBeatNow } from "./transport";
import { toast } from "./toast";

/** The place the tempo field speaks for: the start of the selected measure, else where the playhead is, else the start. */
function focusBeat(): number {
  const m = selectedMeasure();
  if (m !== undefined) return map().measures[m]?.startBeat ?? 0;
  return writtenBeatNow() ?? 0;
}

/** The tempo in force at a beat: the latest change at or before it, or the starting tempo. */
function tempoAt(beat: number): { beat: number; bpm: number } {
  const changes = project.tempoMap.changes.filter((c) => c.beat <= beat + 1e-9);
  return changes.length ? changes[changes.length - 1] : { beat: 0, bpm: project.tempoMap.initialBpm };
}

/** Only the number in the top bar: the tempo in force at the selection or the playhead. Cheap enough for every frame. */
export function renderTempoValue() {
  const val = $("#tempoVal");
  const text = bpmText(tempoAt(focusBeat()).bpm);
  if (val.textContent !== text) val.textContent = text;
}

/** The tempo in the top bar, unless it is being edited: the tempo in force at the selection or the playhead, and how many later changes the piece has. */
export function renderTempo() {
  const here = tempoAt(focusBeat());
  renderTempoValue();
  const more = $("#tempoMore");
  const n = project.tempoMap.changes.length;
  more.hidden = n === 0;
  const text = n ? `${n} 處變化` : "";
  if (more.textContent !== text) more.textContent = text;
  const words = [{ beat: 0, bpm: project.tempoMap.initialBpm }, ...project.tempoMap.changes]
    .map((c) => {
      const at = positionOfBeat(map(), c.beat);
      return `第 ${at.measure} 小節${at.beat ? `第 ${bpmText(at.beat)} 拍後` : ""}：${bpmText(c.bpm)}`;
    })
    .join("、");
  $("#tempoBtn").title = n
    ? `速度：目前這一段是 ${bpmText(here.bpm)}。全曲的速度：${words}。點一下改這一段（Enter），按 Shift+Enter 則從選取的小節起改`
    : "速度：點一下可以改（30–240，每分鐘幾拍）；選一個小節再按 Shift+Enter，可以從那裡起換速度";
}

/** Click the tempo to type a new one in place: Enter or leaving the field keeps it, Escape does not. */
export function editTempo() {
  const field = $("#tempoEdit") as HTMLInputElement;
  const button = $("#tempoBtn");
  field.value = bpmText(tempoAt(focusBeat()).bpm);
  field.dataset.at = String(focusBeat());
  button.hidden = true;
  field.hidden = false;
  field.focus();
  field.select();
}
/** `from` true (Shift+Enter): a new change from the selected measure on; otherwise the change in force is edited in place. */
function endTempoEdit(keep: boolean, from = false) {
  const field = $("#tempoEdit") as HTMLInputElement;
  if (field.hidden) return;
  const typed = Number(field.value.trim().replace(",", "."));
  const at = Number(field.dataset.at ?? 0);
  field.hidden = true;
  $("#tempoBtn").hidden = false;
  if (!keep) return;
  if (!field.value.trim() || !Number.isFinite(typed)) return toast("速度要是一個數字，例如 96");
  const bpm = clampBpm(typed);
  if (bpm !== typed) toast(`速度只能在 ${MIN_BPM} 到 ${MAX_BPM} 之間，改成 ${bpmText(bpm)}`);
  const force = tempoAt(at);
  if (!from && bpm === force.bpm) return;
  const target = from ? positionOfBeat(map(), at) : positionOfBeat(map(), force.beat);
  if (from && selectedMeasure() === undefined) return toast("先選一個小節，才能從那裡起換速度");
  const args = from || force.beat > 0 ? { bpm, measure: target.measure, ...(target.beat ? { beat: target.beat } : {}) } : { bpm };
  const where = from || force.beat > 0 ? `第 ${target.measure} 小節起 ` : "";
  project.edit(`速度 ${where}♩ = ${bpmText(bpm)}`, () => void setTempo(project, scoreEnv(), args), { author: YOU });
  scheduleRender();
}

/** Typing a new tempo in place. */
export function bindTempo() {
  $("#tempoEdit").addEventListener("keydown", (ev) => {
    const key = (ev as KeyboardEvent).key;
    const field = ev.target as HTMLInputElement;
    if (key === "Enter") {
      ev.preventDefault();
      endTempoEdit(true, (ev as KeyboardEvent).shiftKey);
    } else if (key === "Escape") {
      ev.preventDefault();
      ev.stopPropagation();
      endTempoEdit(false);
    } else if (key === "ArrowUp" || key === "ArrowDown") {
      ev.preventDefault();
      const step = (ev as KeyboardEvent).shiftKey ? 10 : 1;
      field.value = bpmText(clampBpm((Number(field.value) || tempoAt(Number(field.dataset.at ?? 0)).bpm) + (key === "ArrowUp" ? step : -step)));
      field.select();
    }
  });
  $("#tempoEdit").addEventListener("blur", () => endTempoEdit(true));
}
