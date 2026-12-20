/**
 * Startup: the effects that redraw on any change of the Project, the top bar, loading the sounds, the playback Workspace, and the `window.__score` handle.
 *
 * Reads: the whole app.
 */

import { createPlayback, exportScore, importScore, readParts } from "@audiorective/daw/score";
import { roomExt } from "../room";
import { measuresPerSystem } from "../render";
import { loadZones } from "../samples";
import { INSTRUMENTS, isKit, isTab, locate } from "@audiorective/score";
import { t } from "../i18n";
import { renderHistory } from "../ui/history";
import { renderSound } from "../ui/parts";
import { renderKitMenu, renderTemplateMenu } from "../ui/menus";
import { refreshChat, refreshPanel, scheduleRender } from "../ui/render-loop";
import { toast } from "../ui/toast";
import { frame, syncLoop, syncPlayback, writtenBeatNow } from "../ui/transport";
import { $, wrap } from "./dom";
import {
  context,
  fretsCell,
  keyCell,
  map,
  marksCell,
  notationCell,
  others,
  parts,
  partsCell,
  project,
  registry,
  repeatsCell,
  scoreEnv,
  spellingCell,
  syncSound,
  voicesCell,
} from "./model";
import { notationMetadata, readNotationMetadata } from "../notation";
import { state } from "./state";
import { effect, untracked } from "@audiorective/core";
import { Workspace } from "@audiorective/daw/runtime";

/** Start everything that runs on its own: effects on the Project, the top bar, the first chat message, loading the sounds and the playback Workspace. */
export function startApp() {
  effect(() => {
    void project.cells.content.value;
    void spellingCell.value;
    void voicesCell.value;
    void keyCell.value;
    void marksCell.value;
    void repeatsCell.value;
    void fretsCell.value;
    void partsCell.value;
    void others.value;
    scheduleRender();
  });
  // How each part is written: the score and the mixer's buttons follow, through an undo too.
  effect(() => {
    void notationCell.value;
    untracked(() => {
      scheduleRender();
      refreshPanel();
    });
  });
  effect(() => {
    void project.cells.historyEntries.value;
    renderHistory();
  });
  // The room slider and the natural-vibrato switch show what the song holds, through an undo too.
  effect(() => {
    void marksCell.value;
    void project.extension(roomExt).value;
    untracked(renderSound);
  });
  // Every change of the written Project (notes, marks that change sound, repeats, meter, tempo, mixer) goes on to the playback Project, at once.
  effect(() => {
    void project.cells.revision.value;
    void project.cells.content.value;
    void repeatsCell.value;
    untracked(syncPlayback);
  });
  new ResizeObserver(() => scheduleRender()).observe(wrap);
  matchMedia("(prefers-color-scheme: dark)").addEventListener("change", scheduleRender);

  renderTemplateMenu();
  renderKitMenu();

  // The parts of the top bar that depend on what the score holds, kept in step through an import, an undo and a redo.
  effect(() => {
    const title = project.title;
    const ps = readParts(project);
    void partsCell.value;
    untracked(() => {
      $(".title").textContent = title;
      document.title = `${title} · Staffroom`;
      $("#concertBtn").hidden = !ps.some((p) => INSTRUMENTS[p.instrument].transpose % 12 !== 0);
      const hasGuitar = ps.some((p) => INSTRUMENTS[p.instrument].staves.some(isTab));
      document.querySelectorAll<HTMLElement>(".techgroup").forEach((el) => (el.hidden = !hasGuitar));
      $("#kitPick").hidden = !ps.some((p) => isKit(p.instrument));
    });
  });
  refreshChat();
  refreshPanel();
  requestAnimationFrame(frame);

  (async () => {
    await document.fonts.ready;
    scheduleRender();
    const status = $("#loadSt");
    try {
      const ps = parts();
      let done = 0;
      const zones = await Promise.all(
        ps.map(async (p) => {
          const z = await loadZones(context, p.instrument);
          done++;
          status.textContent = t("top.loadingProgress", { done, total: ps.length });
          return z;
        }),
      );
      ps.forEach((p, i) => project.setTrackSampler(p.trackId, { zones: zones[i] }));
      ps.forEach((_, i) => syncSound(i));
      project.clearHistory();
      state.playback = createPlayback(project, { registry });
      state.workspace = await Workspace.create(context, state.playback.project, { destination: context.destination });
      syncLoop();
      state.workspace.loop.setEnabled(true);
      // A new set of tracks (an import, or its undo) needs the playing graph rebuilt, which also stops playback.
      const playing = state.workspace;
      effect(() => {
        if (playing.cells.needsSync.value)
          untracked(() => {
            void playing
              .sync()
              .then(syncLoop)
              .catch((error: Error) => toast(t("app.playbackFailed", { why: error.message })));
          });
      });
      status.textContent = "";
      status.hidden = true;
    } catch (error) {
      status.textContent = t("app.soundsFailed", { why: (error as Error).message });
    }
    refreshPanel();
  })();
}

/** `window.__score`: what the browser checks read back. */
export function exposeDebugHandle() {
  Object.assign(window, {
    __score: {
      project,
      parts,
      get layout() {
        return state.layout;
      },
      get selection() {
        return state.selection;
      },
      /** The playback Project (the written one unrolled) and its plan. */
      get playback() {
        return state.playback && { project: state.playback.project, plan: state.playback.plan() };
      },
      /** Where playback is: the written beat and measure, and the played beat. */
      position() {
        const beat = writtenBeatNow();
        const here = beat === undefined ? undefined : locate(map(), beat);
        return { writtenBeat: beat, measure: here ? here.measure.index + 1 : undefined, shown: document.getElementById("pos")?.textContent };
      },
      measuresPerSystem,
      /** MusicXML of the piece, and a file's text read back into it (as the person's open-file does); the import returns what the file could not hold. */
      exportXml: () => exportScore(project, { metadata: notationMetadata }).xml,
      importXml: (text: string) => importScore(project, text, { env: scoreEnv(), readMetadata: readNotationMetadata }),
      /** The metronome: its switches, the clicks it scheduled (`log`), and how the last count-in met the transport start. */
      get metronome() {
        const m = state.metronome;
        return { on: state.metronomeOn, countInOn: state.countInOn, counting: !!m?.counting, log: m?.log ?? [], lastCountIn: m?.lastCountIn };
      },
    },
  });
}
