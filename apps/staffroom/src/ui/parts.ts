/**
 * The parts strip above the score: one chip per part (instrument menu, mute, solo, a volume popover), the measure count, and the small
 * panel of the More chip. Also changing an instrument, and adding and removing a measure.
 *
 * Reads: the Project's tracks, `state.openMenu`, `state.openVolume`.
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
import { fitMenus, menuItems, navigateMenu, setMoreOpen } from "./menus";
import { refreshPanel, scheduleRender } from "./render-loop";
import { toast } from "./toast";
import { instrumentName } from "../names";

export function renderMixer() {
  const ps = parts();
  const was = document.activeElement instanceof HTMLElement ? focusKey(document.activeElement) : null;
  $("#mixer").innerHTML = ps
    .map((p, i) => {
      const track = project.tracks.find((t) => t.id === p.trackId)!;
      const open = state.openMenu === String(i);
      const items = (Object.keys(INSTRUMENTS) as InstrumentId[])
        .map((id) => `<button role="menuitemradio" data-pick="${i}:${id}" aria-checked="${id === p.instrument}">${instrumentName(id)}</button>`)
        .join("");
      const volOpen = state.openVolume === i;
      const name = instrumentName(p.instrument);
      return `<div class="prow chip">
        <div class="pick"><button class="picker" data-menu="${i}" aria-haspopup="menu" aria-expanded="${open}">${instrumentName(p.instrument)}${notationBadge(p.instrument, p.trackId)}<svg width="10" height="10" viewBox="0 0 10 10"><path d="M2 3.5l3 3 3-3" fill="none" stroke="currentColor" stroke-width="1.4"/></svg></button>
          <div class="menu partmenu ${open ? "on" : ""}" role="menu" aria-label="${instrumentName(p.instrument)}">${items}${notationSection(i, p.instrument, p.trackId)}</div></div>
        <button class="ms" data-mute="${i}" aria-pressed="${track.muted}" title="${t("parts.mute")}">M</button>
        <button class="ms" data-solo="${i}" aria-pressed="${track.solo}" title="${t("parts.solo")}">S</button>
        <span class="volwrap"><button class="volbtn" data-volbtn="${i}" aria-haspopup="dialog" aria-expanded="${volOpen}" title="${t("parts.volume", { name })}" aria-label="${t("parts.volume", { name })}"><svg width="14" height="14" viewBox="0 0 16 16" aria-hidden="true"><path d="M2.5 6.2h2.3L8 3.4v9.2L4.8 9.8H2.5z" fill="currentColor"/><path d="M10.4 5.8a3.1 3.1 0 010 4.4M12.2 4a5.6 5.6 0 010 8" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"/></svg></button>
          <div class="menu volmenu ${volOpen ? "on" : ""}" role="group" aria-label="${t("parts.volume", { name })}"><input class="vol" type="range" min="0" max="1.4" step="0.01" value="${track.volume}" data-vol="${i}" aria-label="${t("parts.volume", { name })}" style="--v:${(track.volume / 1.4) * 100}%"></div></span>
      </div>`;
    })
    .join("");
  $("#barCount").textContent = t("parts.measures", { n: measures() });
  renderSound();
  if (was) $("#mixer").querySelector<HTMLElement>(`[${was.attr}="${was.value}"]`)?.focus(); // a redraw keeps the keyboard where it was
  fitMenus(); // an open menu or volume popover stands fixed under its chip; the redraw made it afresh
}

/** What identifies a control of the mixer across a redraw (its data attribute and value), or null for anything else. */
function focusKey(el: HTMLElement): { attr: string; value: string } | null {
  if (!el.closest("#mixer")) return null;
  for (const attr of ["data-notation", "data-pick", "data-menu", "data-mute", "data-solo", "data-volbtn", "data-vol"]) {
    const value = el.getAttribute(attr);
    if (value !== null) return { attr, value };
  }
  return null;
}

/**
 * How a part is written: staff, numbered, or both; a section at the end of its instrument menu. A drum part has no such choice. A part
 * with two staves that can be numbered (a piano) gets one choice per hand, each a labelled row; any other part gets one choice.
 */
function notationSection(part: number, instrument: InstrumentId, trackId: string): string {
  if (!offersNumbered(instrument)) return "";
  const each = staffNotations(notationCell.value, trackId, instrument);
  const name = instrumentName(instrument);
  const buttons = (staff: number | undefined, now: Notation, hand?: string) =>
    NOTATIONS.map(
      (n) =>
        `<button role="menuitemradio" data-notation="${part}:${n}${staff === undefined ? "" : `:${staff}`}" aria-checked="${n === now}" title="${
          hand ? t(`parts.notation.${n}.tip.hand` as const, { hand }) : t(`parts.notation.${n}.tip` as const)
        }">${t(`parts.notation.${n}` as const)}</button>`,
    ).join("");
  const staves = numberableStaves(instrument);
  const body =
    staves.length < 2
      ? `<div class="seg notation" role="group" aria-label="${t("parts.notation", { name })}">${buttons(undefined, each[staves[0]])}</div>`
      : staves
          .map((staff) => {
            const hand = t(staff === 0 ? "parts.notation.hand.0" : "parts.notation.hand.1");
            return `<span class="hand">${hand}</span><div class="seg notation" role="group" aria-label="${t("parts.notation.hand", { name, hand })}">${buttons(staff, each[staff], hand)}</div>`;
          })
          .join("");
  return `<div class="menusep"></div><p class="menuhead">${t("parts.notation.head")}</p><div class="notation-section">${body}</div>`;
}

/**
 * A tiny mark on the instrument button when the part is not written on a plain staff, so a numbered part is still recognisable in the
 * row: "123" when any staff of it is numbers-only, "+123" when the numbers sit under the staff. The tooltip says which.
 */
function notationBadge(instrument: InstrumentId, trackId: string): string {
  if (!offersNumbered(instrument)) return "";
  const each = staffNotations(notationCell.value, trackId, instrument);
  const staves = numberableStaves(instrument);
  const used = staves.map((i) => each[i]);
  if (used.every((n) => n === "staff")) return "";
  const name = instrumentName(instrument);
  const words =
    staves.length < 2
      ? t(`parts.notation.${used[0]}` as const)
      : staves
          .map((i, k) => `${t(i === 0 ? "parts.notation.hand.0" : "parts.notation.hand.1")}: ${t(`parts.notation.${used[k]}` as const)}`)
          .join(" · ");
  const mark = used.includes("numbered") ? "123" : "+123";
  return `<i class="nbadge" title="${t("parts.notation", { name })}: ${words}">${mark}</i>`;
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

/** Close the open volume popover (the keyboard returns to its chip's button when `focus`). */
function closeVolume(focus = false) {
  const open = state.openVolume;
  if (open === null) return;
  state.openVolume = null;
  renderMixer();
  if (focus) $("#mixer").querySelector<HTMLElement>(`[data-volbtn="${open}"]`)?.focus();
}

/** The part chips' volume popovers, the More chip's panel, the room slider and the natural-vibrato switch. */
export function bindParts() {
  const more = $("#moreSettingsBtn");
  more.addEventListener("click", () => setMoreOpen(!$("#moreSettings").classList.contains("on")));
  document.addEventListener("click", (ev) => {
    const target = ev.target as HTMLElement;
    if (!target.closest(".morewrap")) setMoreOpen(false);
    if (!target.closest(".volwrap")) closeVolume();
  });
  // The instrument menus answer the keyboard like the toolbar's: arrows, Home, End; Escape closes and returns to the button. The
  // mixer is redrawn on every change, so the focus is put back on the fresh button.
  const mixer = $("#mixer");
  mixer.addEventListener("keydown", (ev) => {
    // The volume popover: Escape closes it and returns to its speaker button; the slider keeps its own arrow keys.
    if (ev.key === "Escape" && (ev.target as HTMLElement).closest(".volmenu, [data-volbtn]") && state.openVolume !== null) {
      ev.preventDefault();
      ev.stopPropagation();
      return closeVolume(true);
    }
    const pick = (ev.target as HTMLElement).closest<HTMLElement>(".pick");
    const menu = pick?.querySelector<HTMLElement>(".menu.on");
    const part = pick?.querySelector<HTMLElement>("[data-menu]")?.dataset.menu;
    if (!menu || part === undefined) return;
    const closed = ev.key === "Escape";
    const close = () => {
      state.openMenu = null;
      renderMixer();
    };
    if (navigateMenu(ev, menu, null, close) && closed) mixer.querySelector<HTMLElement>(`[data-menu="${part}"]`)?.focus();
  });
  mixer.addEventListener("click", (ev) => {
    const speaker = (ev.target as HTMLElement).closest<HTMLElement>("[data-volbtn]");
    if (speaker) {
      const i = Number(speaker.dataset.volbtn);
      state.openVolume = state.openVolume === i ? null : i;
      state.openMenu = null;
      renderMixer();
      // a keyboard activation puts the keyboard on the slider, so the arrow keys set the volume at once
      if (ev.detail === 0 && state.openVolume !== null) mixer.querySelector<HTMLElement>(`[data-vol="${i}"]`)?.focus();
      return;
    }
    if (ev.detail !== 0 || !(ev.target as HTMLElement).closest("[data-menu]")) return; // a keyboard activation opens the menu on its first item
    requestAnimationFrame(() => {
      const menu = mixer.querySelector<HTMLElement>(".menu.on:not(.volmenu)");
      if (menu) menuItems(menu)[0]?.focus();
    });
  });
  // Leaving the popover with the keyboard (Tab) folds it.
  mixer.addEventListener("focusout", (ev) => {
    const next = ev.relatedTarget as HTMLElement | null;
    if (state.openVolume !== null && next && !next.closest(".volwrap")) closeVolume();
  });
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
