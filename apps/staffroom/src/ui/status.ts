/**
 * The line under the score and the state of the palette buttons (pressed, disabled), and the refresh of the menus that depend on the selection.
 *
 * Reads: `state` (selection, input, palette value, lyric entry), the marks cell.
 */

import { $ } from "../app/dom";
import { t, type MsgId } from "../i18n";
import { keyCell, keyOf, map, marksCell, parts, project, shiftOf, spellingCell, tabOf, voicesCell } from "../app/model";
import { selectedNotes, selectedRange } from "../app/selection";
import { state } from "../app/state";
import { midiClip } from "@audiorective/daw/score";
import { TECH_MARK, type TechKey, markWords } from "../edit/marks";
import { commandApplies, INSTRUMENTS, isKit, isTab, measureAtTick, pitchName, type StaffCommand, toTicks } from "@audiorective/score";
import { renderDynMenu, renderKeyMenu, renderMeterMenu, renderRepeatMenu } from "./menus";
import { renderTempo } from "./tempo";
import { drumNameOfKey, instrumentName } from "../names";
import { measureRanges } from "../external-agent";

/** The name of a palette value (`state.duration`): "quarter note". */
const durName = (duration: string) => t(`dur.${duration}` as MsgId);
/** "Flute · bar 3 beat 2" for a tick position; beats count in the meter's own unit (dotted quarters in 6/8). */
export function where(part: number, ticks: number) {
  const bar = measureAtTick(map(), ticks) ?? map().measures[0];
  const beat = (ticks - bar.startTick) / bar.beatTicks + 1;
  return t("status.where", {
    name: instrumentName(parts()[part].instrument),
    measure: bar.index + 1,
    beat: Number.isInteger(beat) ? beat : beat.toFixed(2).replace(/0$/, ""),
  });
}

/** " · voice 2" when the note is written in two voices; "(auto)" says the score chose it. */
function voiceWords(id: string, part: number): string {
  const hit = state.layout?.hits.find((h) => h.part === part && !h.rest && h.noteIds.includes(id));
  if (!hit?.voice) return voicesCell.value[id] ? t("status.voice", { n: voicesCell.value[id] }) : "";
  return voicesCell.value[id] ? t("status.voice", { n: hit.voice }) : t("status.voiceAuto", { n: hit.voice });
}

function noteName(part: number, pitch: number, id: string) {
  if (isKit(parts()[part].instrument)) return t("status.drumKey", { name: drumNameOfKey(pitch) ?? t("status.notInKit"), pitch });
  const shift = shiftOf(part);
  const written = pitchName(pitch + shift, spellingCell.value[id], keyOf(part));
  const f = state.layout?.fingering.get(id);
  return `${written}${shift % 12 !== 0 ? t("status.concert", { name: pitchName(pitch, spellingCell.value[id], keyCell.value.fifths) }) : ""}${f ? t("status.fret", { string: f.string, fret: f.fret }) : ""}`;
}
/** The voice of the selection: the badge on the voice button (the voice they are drawn in) and which menu item is the choice made (none: auto). */
function renderVoiceControl(chosen: ReturnType<typeof selectedNotes>) {
  const button = $("#voiceBtn") as HTMLButtonElement;
  const badge = $("#voiceBadge");
  const drum = state.selection?.kind === "notes" && isKit(parts()[state.selection.part].instrument);
  button.disabled = !chosen || drum;
  document.querySelectorAll<HTMLButtonElement>("[data-voice]").forEach((b) => (b.disabled = !chosen || drum));
  const ids = new Set(chosen?.notes.map((n) => n.id) ?? []);
  const drawn = new Set((state.layout?.hits ?? []).filter((h) => !h.rest && h.noteIds.some((id) => ids.has(id))).map((h) => h.voice ?? 1));
  const explicit = new Set<number | "auto">(chosen?.notes.map((n) => voicesCell.value[n.id] ?? "auto"));
  badge.hidden = !chosen || drum || !drawn.size;
  badge.textContent = [...drawn].sort().join("+");
  badge.title = explicit.size === 1 && explicit.has("auto") ? t("status.voiceBadge.auto") : t("status.voiceBadge.set");
  badge.classList.toggle("auto", explicit.size === 1 && explicit.has("auto"));
  document.querySelectorAll<HTMLButtonElement>("[data-voice]").forEach((b) => {
    const want = b.dataset.voice === "auto" ? "auto" : Number(b.dataset.voice);
    b.setAttribute("aria-pressed", String(!!chosen && explicit.size === 1 && explicit.has(want)));
  });
}

export function renderStatus() {
  const el = $("#selinfo");
  const valueName = `${state.dotted ? t("status.dotted") : ""}${durName(state.duration)}${state.tripletRun ? t("status.triplet") : ""}`;
  if (state.lyricEntry)
    el.textContent = t("status.lyric", { name: instrumentName(parts()[state.lyricEntry.part].instrument), verse: state.lyricEntry.verse + 1 });
  else if (state.input && tabOf(state.input.part, state.input.staff))
    el.textContent = t("status.inputTab", { where: where(state.input.part, state.input.pos), string: state.input.string, value: valueName });
  else if (state.input && isKit(parts()[state.input.part].instrument))
    el.textContent = t("status.inputKit", { where: where(state.input.part, state.input.pos), value: valueName });
  else if (state.input) el.textContent = t("status.input", { where: where(state.input.part, state.input.pos), value: valueName });
  else if (state.selection?.kind === "notes") {
    const sel = state.selection;
    const clip = midiClip(project, parts()[sel.part]?.clipId ?? "");
    const notes = clip?.midi.notes.value.filter((n) => sel.ids.includes(n.id!)) ?? [];
    el.textContent = sel.measures
      ? `${t("agent.where", { name: instrumentName(parts()[sel.part].instrument), measures: measureRanges(Array.from({ length: sel.measures[1] - sel.measures[0] + 1 }, (_, i) => sel.measures![0] + i + 1)) })} · ${t("status.notesSelected", { n: notes.length })}`
      : notes.length
        ? `${where(sel.part, toTicks(notes[0].start))} · ${notes.length > 5 ? t("status.notesSelected", { n: notes.length }) : notes.map((n) => noteName(sel.part, n.pitch, n.id)).join(t("list.sep"))} · ${t("status.beats", { n: notes[0].duration })}${markWords(notes[0].id, sel.part).length ? ` · ${markWords(notes[0].id, sel.part).join(t("list.sep"))}` : ""}${voiceWords(notes[0].id, sel.part)}`
        : t("status.clickNote");
  } else if (state.selection?.kind === "rest") el.textContent = t("status.rest", { where: where(state.selection.part, state.selection.start) });
  else el.textContent = t("status.idle");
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
      b.querySelector("span")!.textContent = semitones === 1 ? t("tech.bend.half") : semitones === 2 ? t("tech.bend.whole") : t("tech.bend");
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
  renderVoiceControl(chosen);
  $("#dynBtn").toggleAttribute("disabled", !chosen);
  $("#dynBtn").setAttribute("aria-pressed", String(!!chosen && !!marksCell.value.notes[chosen.notes[0].id]?.dynamic));
  renderDynMenu();
  renderMeterMenu();
  renderKeyMenu();
  renderRepeatMenu();
  renderTempo();
  $("#inputBtn").setAttribute("aria-pressed", String(!!state.input));
}
