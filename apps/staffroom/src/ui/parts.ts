/**
 * The parts card: mixer rows (instrument menu, mute, solo, volume), changing an instrument, adding and removing a measure.
 *
 * Reads: the Project's tracks, `state.openMenu`.
 */

import { $ } from "../app/dom";
import { context, map, marksCell, measures, parts, partsCell, project, syncMine, syncSound } from "../app/model";
import { endTriplet, state } from "../app/state";
import { midiClip, trimRepeatMarks } from "@audiorective/daw/score";
import { roomAmount, setRoom } from "../room";
import { YOU } from "../authors";
import { setNaturalVibratoSwitch } from "../edit/marks";
import { loadZones } from "../samples";
import { beatsOf, drumForKey, type InstrumentId, INSTRUMENTS, isKit, toTicks } from "@audiorective/score";
import { meterWords } from "./menus";
import { refreshPanel, scheduleRender } from "./render-loop";
import { toast } from "./toast";
import { instrumentName } from "../names";

export function renderMixer() {
  const ps = parts();
  $("#mixer").innerHTML = ps
    .map((p, i) => {
      const track = project.tracks.find((t) => t.id === p.trackId)!;
      const items = (Object.keys(INSTRUMENTS) as InstrumentId[])
        .map((id) => `<button role="menuitem" data-pick="${i}:${id}" aria-checked="${id === p.instrument}">${instrumentName(id)}</button>`)
        .join("");
      return `<div class="prow">
        <div class="pick"><button class="picker" data-menu="${i}" aria-expanded="${state.openMenu === String(i)}">${instrumentName(p.instrument)}<svg width="10" height="10" viewBox="0 0 10 10"><path d="M2 3.5l3 3 3-3" fill="none" stroke="currentColor" stroke-width="1.4"/></svg></button>
          <div class="menu ${state.openMenu === String(i) ? "on" : ""}" role="menu">${items}</div></div>
        <button class="ms" data-mute="${i}" aria-pressed="${track.muted}" title="靜音">M</button>
        <button class="ms" data-solo="${i}" aria-pressed="${track.solo}" title="獨奏">S</button>
        <input class="vol" type="range" min="0" max="1.4" step="0.01" value="${track.volume}" data-vol="${i}" aria-label="${instrumentName(p.instrument)} 音量" style="--v:${(track.volume / 1.4) * 100}%">
      </div>`;
    })
    .join("");
  $("#barCount").textContent = `${measures()} 小節 · ${meterWords()}`;
  renderSound();
}

/** The room slider and the natural-vibrato switch, from what the song holds. */
export function renderSound() {
  const slider = $<HTMLInputElement>("#roomSlider");
  const percent = Math.round(roomAmount(project) * 100);
  slider.value = String(percent);
  slider.style.setProperty("--v", `${percent}%`);
  slider.setAttribute("aria-valuetext", `${percent}%`);
  $("#roomVal").textContent = `${percent}%`;
  $("#vibBtn").setAttribute("aria-pressed", String(marksCell.value.settings.naturalVibrato !== false));
}

/**
 * What a switch between a pitched instrument and a drum kit does to the notes, in words for the toast: nothing is rewritten, each note keeps
 * its MIDI number, which the kit reads as a drum (key 38 is the snare) and a pitched staff reads as a pitch.
 */
function keptAsKeysNote(clipId: string, from: InstrumentId, to: InstrumentId): string {
  if (isKit(from) === isKit(to)) return "";
  const notes = midiClip(project, clipId)?.midi.notes.value ?? [];
  if (!notes.length) return "";
  if (isKit(to)) {
    const lost = notes.filter((n) => !drumForKey(n.pitch)).length;
    return lost ? `。音符照原本的 MIDI 音鍵留著，${lost} 個不是鼓件，會畫在譜中間那條線上` : "。音符照原本的 MIDI 音鍵留著，每個音鍵就是一件鼓";
  }
  return "。音符照原本的 MIDI 音鍵留著，現在當成音高來讀（鼓的音鍵都在低音域）";
}

export async function changeInstrument(part: number, id: InstrumentId) {
  const p = parts()[part];
  if (p.instrument === id) return renderMixer(); // the menu was closed in state: draw it closed
  toast(`載入${instrumentName(id)}音色…`);
  const zones = await loadZones(context, id);
  project.edit(
    `換成${instrumentName(id)}`,
    () => {
      project.setTrackSampler(p.trackId, { zones });
      partsCell.update((d) => {
        d[p.trackId] = id;
      });
      syncSound(part); // the new instrument may play (or not play) a natural vibrato
    },
    { author: YOU },
  );
  if (state.selection?.part === part) {
    state.selection = null;
    syncMine(null, []);
  }
  if (state.input?.part === part) {
    state.input = null;
    endTriplet();
  }
  toast(`第 ${part + 1} 聲部換成${instrumentName(id)}${keptAsKeysNote(p.clipId, p.instrument, id)}`);
  scheduleRender();
  refreshPanel();
}

export function resizePiece(delta: 1 | -1) {
  const next = measures() + delta;
  if (next < 1 || next > 32) return;
  // A new bar copies the last one's signature; removing a bar drops the last one.
  const last = map().measures[measures() - 1];
  const end = delta > 0 ? last.startBeat + last.beats + beatsOf(last.numerator, last.denominator) : last.startBeat;
  project.edit(
    delta > 0 ? "加一小節" : "刪最後一小節",
    () => {
      parts().forEach((p) => project.resizeClip(p.clipId, { end }));
      trimRepeatMarks(project);
    },
    { author: YOU },
  );
  if (state.input && state.input.pos >= toTicks(end)) state.input = null;
  scheduleRender();
  refreshPanel();
}

/** The volume sliders in the mixer, the room slider and the natural-vibrato switch. */
export function bindParts() {
  $("#vibBtn").addEventListener("click", () => {
    setNaturalVibratoSwitch($("#vibBtn").getAttribute("aria-pressed") !== "true");
    renderSound();
  });
  document.addEventListener("input", (ev) => {
    const t = ev.target as HTMLInputElement;
    if (t.id === "roomSlider") {
      setRoom(project, Number(t.value) / 100);
      renderSound();
    }
    if (t.dataset.vol) {
      const p = parts()[Number(t.dataset.vol)];
      project.setTrackVolume(p.trackId, Number(t.value));
      t.style.setProperty("--v", `${(Number(t.value) / 1.4) * 100}%`);
    }
  });
}
