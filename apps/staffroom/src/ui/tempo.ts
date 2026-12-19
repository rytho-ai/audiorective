/**
 * The tempo button in the top bar and its in-place editor.
 *
 * Reads: the Project's tempo map.
 */

import { $ } from "../app/dom";
import { project, scoreEnv } from "../app/model";
import { setTempo } from "@audiorective/daw/score";
import { YOU } from "../authors";
import { bpmText, clampBpm, MAX_BPM, MIN_BPM } from "@audiorective/score";
import { scheduleRender } from "./render-loop";
import { toast } from "./toast";

/** The tempo in the top bar, unless it is being edited. */
export function renderTempo() {
  $("#tempoVal").textContent = bpmText(project.tempoMap.initialBpm);
}

/** Click the tempo to type a new one in place: Enter or leaving the field keeps it, Escape does not. */
export function editTempo() {
  const field = $("#tempoEdit") as HTMLInputElement;
  const button = $("#tempoBtn");
  field.value = bpmText(project.tempoMap.initialBpm);
  button.hidden = true;
  field.hidden = false;
  field.focus();
  field.select();
}
function endTempoEdit(keep: boolean) {
  const field = $("#tempoEdit") as HTMLInputElement;
  if (field.hidden) return;
  const typed = Number(field.value.trim().replace(",", "."));
  field.hidden = true;
  $("#tempoBtn").hidden = false;
  if (!keep) return;
  if (!field.value.trim() || !Number.isFinite(typed)) return toast("速度要是一個數字，例如 96");
  const bpm = clampBpm(typed);
  if (bpm !== typed) toast(`速度只能在 ${MIN_BPM} 到 ${MAX_BPM} 之間，改成 ${bpmText(bpm)}`);
  if (bpm === project.tempoMap.initialBpm) return;
  project.edit(`速度 ♩ = ${bpmText(bpm)}`, () => void setTempo(project, scoreEnv(), { bpm }), { author: YOU });
  scheduleRender();
}

/** Typing a new tempo in place. */
export function bindTempo() {
  $("#tempoEdit").addEventListener("keydown", (ev) => {
    const key = (ev as KeyboardEvent).key;
    const field = ev.target as HTMLInputElement;
    if (key === "Enter") {
      ev.preventDefault();
      endTempoEdit(true);
    } else if (key === "Escape") {
      ev.preventDefault();
      ev.stopPropagation();
      endTempoEdit(false);
    } else if (key === "ArrowUp" || key === "ArrowDown") {
      ev.preventDefault();
      const step = (ev as KeyboardEvent).shiftKey ? 10 : 1;
      field.value = bpmText(clampBpm((Number(field.value) || project.tempoMap.initialBpm) + (key === "ArrowUp" ? step : -step)));
      field.select();
    }
  });
  $("#tempoEdit").addEventListener("blur", () => endTempoEdit(true));
}
