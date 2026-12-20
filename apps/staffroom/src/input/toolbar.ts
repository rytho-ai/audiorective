/**
 * Clicks on buttons and menu items: the one dispatcher that sends each to the module that owns it.
 *
 * Reads: the buttons' ids and data attributes in index.html.
 */

import type { AgentMode } from "../agent-bridge";
import { proposals } from "../app/agent-session";
import { $ } from "../app/dom";
import { parts, project } from "../app/model";
import { state } from "../app/state";
import { deleteSelected, enterDrumPiece, insertAt, respell, setAccidental, setVoiceOfSelection } from "../edit/commands";
import { makeTriplet, setDuration, toggleDot, toggleInput } from "../edit/entry";
import { startLyric } from "../edit/lyrics";
import {
  hairpinName,
  type TechKey,
  closeChordEditor,
  openChordEditor,
  setDynamic,
  setDynamicsSound,
  toggleNoteMark,
  toggleRangeMark,
  toggleTechnique,
} from "../edit/marks";
import type { DynamicsMode, InstrumentId } from "@audiorective/score";
import { chooseMode } from "../ui/agent-panel";
import { acceptAnalysis, closeAnalysis, openAnalysis } from "../ui/analysis-dialog";
import { closeImport, exportXml, xmlFile } from "../ui/file-dialog";
import { redoMine, undoAgentBatch, undoMine } from "../ui/history";
import {
  changeKey,
  changeMeter,
  changeRepeat,
  closeDynMenu,
  closePops,
  closeTplMenu,
  bindPaletteMenus,
  fitMenus,
  renderDynMenu,
  renderMeterMenu,
  togglePop,
} from "../ui/menus";
import { changeInstrument, changeNotation, renderMixer, resizePiece } from "../ui/parts";
import type { Notation } from "../notation";
import { scheduleRender } from "../ui/render-loop";
import { editTempo } from "../ui/tempo";
import { stopPlay, togglePlay } from "../ui/transport";

/** One click handler for the toolbar, menus, panels and dialogs buttons. */
export function bindToolbar() {
  bindPaletteMenus();
  document.addEventListener("click", (ev) => {
    requestAnimationFrame(fitMenus);
    const t = ev.target as HTMLElement;
    const btn = t.closest<HTMLElement>("button, [data-pick]");
    if (!t.closest(".tplwrap")) closeTplMenu();
    if (!t.closest(".dynpick")) closePops();
    if (!t.closest(".chordedit") && !t.closest("#chordBtn")) closeChordEditor();
    if (!t.closest(".pick")) {
      if (state.openMenu !== null) {
        state.openMenu = null;
        renderMixer();
      }
    }
    if (!btn) return;
    const d = btn.dataset;
    if (btn.closest("#markMenu") || btn.closest("#voiceMenu") || btn.closest("#moreMenu")) closePops();
    if (d.analysis !== undefined) openAnalysis();
    else if (btn.id === "analysisCancel") closeAnalysis();
    else if (btn.id === "analysisAccept") acceptAnalysis();
    else if (btn.id === "importOk") closeImport();
    else if (d.file === "import") xmlFile.click();
    else if (d.file === "export") exportXml();
    else if (d.dur) setDuration(d.dur);
    else if (btn.id === "dotBtn") toggleDot();
    else if (btn.id === "tripletBtn") makeTriplet();
    else if (btn.id === "newBtn") {
      const menu = $("#tplMenu");
      menu.classList.toggle("on");
      btn.setAttribute("aria-expanded", String(menu.classList.contains("on")));
    } else if (d.tpl) location.search = `?t=${d.tpl}`;
    else if (btn.id === "concertBtn") {
      state.concert = !state.concert;
      btn.setAttribute("aria-pressed", String(state.concert));
      scheduleRender();
    } else if (btn.id === "inputBtn") toggleInput();
    else if (btn.id === "restBtn") {
      if (state.input) insertAt(state.input.part, state.input.staff, state.input.pos, null);
      else deleteSelected();
    } else if (d.acc) setAccidental(Number(d.acc) as -1 | 0 | 1);
    else if (btn.id === "respellBtn") respell();
    else if (d.kit !== undefined) {
      closePops();
      enterDrumPiece(Number(d.kit));
    } else if (d.tech) toggleTechnique(d.tech as TechKey);
    else if (d.mark) toggleNoteMark(d.mark);
    else if (d.range) {
      if (d.range === "slur" || d.range === "pedal" || d.range === "rit" || d.range === "accel") toggleRangeMark(d.range);
      else toggleRangeMark("hairpin", { direction: d.range }, hairpinName(d.range));
    } else if (btn.id === "chordBtn") openChordEditor();
    else if (btn.id === "lyricBtn") startLyric();
    else if (btn.id === "tempoBtn") editTempo();
    else if (d.voice) setVoiceOfSelection(d.voice === "auto" ? null : (Number(d.voice) as 1 | 2));
    else if (btn.id === "moreBtn") togglePop("moreBtn", "moreMenu");
    else if (btn.id === "voiceBtn") togglePop("voiceBtn", "voiceMenu");
    else if (btn.id === "markBtn") togglePop("markBtn", "markMenu");
    else if (btn.id === "kitBtn") togglePop("kitBtn", "kitMenu");
    else if (btn.id === "dynBtn") togglePop("dynBtn", "dynMenu");
    else if (btn.id === "meterBtn") togglePop("meterBtn", "meterMenu");
    else if (btn.id === "keyBtn") togglePop("keyBtn", "keyMenu");
    else if (btn.id === "repBtn") togglePop("repBtn", "repMenu");
    else if (d.rep) {
      closePops();
      changeRepeat(d.rep);
    } else if (d.key !== undefined) {
      closePops();
      changeKey(Number(d.key));
    } else if (d.meterScope) {
      state.meterScope = d.meterScope as "all" | "from";
      renderMeterMenu();
    } else if (d.meter) {
      closePops();
      const [n, den] = d.meter.split("/").map(Number);
      changeMeter(n, den);
    } else if (d.dyn !== undefined) {
      closeDynMenu();
      setDynamic(d.dyn || null);
    } else if (d.dynmode) {
      setDynamicsSound(d.dynmode === "default" ? undefined : (d.dynmode as DynamicsMode));
      renderDynMenu();
    } else if (btn.id === "undoYou" || btn.id === "undoMineTool") undoMine();
    else if (btn.id === "redoMineTool") redoMine();
    else if (btn.id === "undoAgent") undoAgentBatch();
    else if (btn.id === "playBtn") void togglePlay();
    else if (btn.id === "stopBtn") stopPlay();
    else if (btn.id === "loopBtn") {
      state.loopOn = !state.loopOn;
      btn.setAttribute("aria-pressed", String(state.loopOn));
      state.workspace?.loop.setEnabled(state.loopOn);
    } else if (btn.id === "themeBtn") {
      const root = document.documentElement;
      const dark = root.dataset.theme ? root.dataset.theme === "dark" : matchMedia("(prefers-color-scheme: dark)").matches;
      root.dataset.theme = dark ? "light" : "dark";
      scheduleRender();
    } else if (d.mode && !btn.hasAttribute("disabled")) chooseMode(d.mode as AgentMode);
    else if (btn.id === "acceptAll") proposals.accept();
    else if (btn.id === "dropAll") proposals.drop();
    else if (d.menu !== undefined) {
      state.openMenu = state.openMenu === d.menu ? null : d.menu;
      renderMixer();
    } else if (d.pick) {
      const [i, id] = d.pick.split(":");
      state.openMenu = null;
      void changeInstrument(Number(i), id as InstrumentId);
    } else if (d.mute) {
      const p = parts()[Number(d.mute)];
      project.setTrackMuted(p.trackId, !project.tracks.find((x) => x.id === p.trackId)!.muted);
      renderMixer();
    } else if (d.solo) {
      const p = parts()[Number(d.solo)];
      project.setTrackSolo(p.trackId, !project.tracks.find((x) => x.id === p.trackId)!.solo);
      renderMixer();
    } else if (d.notation) {
      const [i, n, staff] = d.notation.split(":");
      changeNotation(Number(i), n as Notation, staff === undefined ? undefined : Number(staff));
    } else if (btn.id === "addBar") resizePiece(1);
    else if (btn.id === "removeBar") resizePiece(-1);
  });
}
