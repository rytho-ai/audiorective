/**
 * The parts card: mixer rows (instrument menu, mute, solo, volume), changing an instrument, adding and removing a measure.
 *
 * Reads: the Project's tracks, `state.openMenu`.
 */

import { $ } from "../app/dom";
import { t } from "../i18n";
import { context, map, marksCell, measures, notationCell, parts, partsCell, project, syncMine, syncSound } from "../app/model";
import { NOTATIONS, type Notation, numberableStaves, offersNumbered, staffNotations } from "../notation";
import { endTriplet, state } from "../app/state";
import { midiClip, setMeasureCount } from "@audiorective/daw/score";
import { roomAmount, setRoom } from "../room";
import { YOU } from "../authors";
import { setNaturalVibratoSwitch } from "../edit/marks";
import { loadZones } from "../samples";
import { acceptsGuitarMarks, drumForKey, type InstrumentId, INSTRUMENTS, isGuitarMark, isKit, toTicks } from "@audiorective/score";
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
        <button class="ms" data-mute="${i}" aria-pressed="${track.muted}" title="${t("parts.mute")}">M</button>
        <button class="ms" data-solo="${i}" aria-pressed="${track.solo}" title="${t("parts.solo")}">S</button>
        ${notationControl(i, p.instrument, p.trackId)}
        <input class="vol" type="range" min="0" max="1.4" step="0.01" value="${track.volume}" data-vol="${i}" aria-label="${t("parts.volume", { name: instrumentName(p.instrument) })}" style="--v:${(track.volume / 1.4) * 100}%">
      </div>`;
    })
    .join("");
  $("#barCount").textContent = `${t("parts.measures", { n: measures() })} · ${meterWords()}`;
  renderSound();
}

/**
 * How a part is written: staff, numbered, or both. A drum part has no such choice. A part with two staves that can be numbered (a
 * piano) gets one choice per hand, each a small labelled row; any other part gets one choice.
 */
function notationControl(part: number, instrument: InstrumentId, trackId: string): string {
  if (!offersNumbered(instrument)) return "";
  const each = staffNotations(notationCell.value, trackId, instrument);
  const name = instrumentName(instrument);
  const buttons = (staff: number | undefined, now: Notation, hand?: string) =>
    NOTATIONS.map(
      (n) =>
        `<button data-notation="${part}:${n}${staff === undefined ? "" : `:${staff}`}" aria-pressed="${n === now}" title="${
          hand ? t(`parts.notation.${n}.tip.hand` as const, { hand }) : t(`parts.notation.${n}.tip` as const)
        }">${t(`parts.notation.${n}` as const)}</button>`,
    ).join("");
  const staves = numberableStaves(instrument);
  if (staves.length < 2)
    return `<div class="seg notation" role="group" aria-label="${t("parts.notation", { name })}">${buttons(undefined, each[staves[0]])}</div>`;
  return `<div class="notation-hands">${staves
    .map((staff) => {
      const hand = t(staff === 0 ? "parts.notation.hand.0" : "parts.notation.hand.1");
      return `<span class="hand">${hand}</span><div class="seg notation" role="group" aria-label="${t("parts.notation.hand", { name, hand })}">${buttons(staff, each[staff], hand)}</div>`;
    })
    .join("")}</div>`;
}

/** Write a part, or one staff of it (0 = the upper, the right hand), in the chosen notation, as one undo step of the person's. */
export function changeNotation(part: number, notation: Notation, staff?: number) {
  const p = parts()[part];
  if (!p) return;
  const each = staffNotations(notationCell.value, p.trackId, p.instrument);
  if ((staff === undefined ? numberableStaves(p.instrument) : [staff]).every((i) => each[i] === notation)) return;
  project.edit(
    t("op.notation"),
    () => void project.operations.call("score.setNotation", { clipId: p.clipId, notation, ...(staff === undefined ? {} : { staff }) }),
    { author: YOU },
  );
  if (state.input?.part === part || state.selection?.part === part) scheduleRender();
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
    return lost ? t("parts.keptToKit.lost", { n: lost }) : t("parts.keptToKit");
  }
  return t("parts.keptToPitch");
}

export async function changeInstrument(part: number, id: InstrumentId) {
  const p = parts()[part];
  if (p.instrument === id) return renderMixer(); // the menu was closed in state: draw it closed
  toast(t("parts.loadingSound", { name: instrumentName(id) }));
  const zones = await loadZones(context, id);
  // Guitar techniques stay in the song when a guitar becomes another instrument (neither drawn nor played; switching back restores them).
  const keptTechniques =
    acceptsGuitarMarks(p.instrument) && !acceptsGuitarMarks(id)
      ? (midiClip(project, p.clipId)?.midi.notes.value ?? []).filter((n) => Object.keys(marksCell.value.notes[n.id] ?? {}).some(isGuitarMark)).length
      : 0;
  project.edit(
    t("parts.changeTo", { name: instrumentName(id) }),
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
  toast(
    t("parts.changed", {
      part: part + 1,
      name: instrumentName(id),
      note: keptAsKeysNote(p.clipId, p.instrument, id) + (keptTechniques ? t("parts.guitarMarksKept", { n: keptTechniques }) : ""),
    }),
  );
  scheduleRender();
  refreshPanel();
}

export function resizePiece(delta: 1 | -1) {
  const next = measures() + delta;
  if (next < 1 || next > 32) return;
  project.edit(delta > 0 ? t("parts.addBar") : t("parts.removeBar"), () => setMeasureCount(project, { count: next }), { author: YOU });
  const end = map().totalBeats;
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
