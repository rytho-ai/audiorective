/**
 * MusicXML in and out: the export download, the import (file input, drop) and the dialog that reports what an import dropped.
 *
 * Reads: the Project; the MusicXML binding.
 */

import { YOU } from "../authors";
import { t } from "../i18n";
import { proposals } from "../app/agent-session";
import { $, wrap } from "../app/dom";
import { context, project, scoreEnv } from "../app/model";
import { state } from "../app/state";
import { applyScoreDoc, exportScore, instrumentsOf } from "@audiorective/daw/score";
import { syncRoom } from "../room";
import { endLyric } from "../edit/lyrics";
import { closeChordEditor } from "../edit/marks";
import { exportFileName, isApproximated, summarizeDropped } from "../import-report";
import { loadZones } from "../samples";
import { notationMetadata, readNotationMetadata } from "../notation";
import { importMusicXml, type ImportResult } from "@audiorective/score/musicxml";
import { afterMeterChange, closeTplMenu } from "./menus";
import { toast } from "./toast";
import { stopPlay } from "./transport";

const importModal = $("#importModal");
export const xmlFile = $("#xmlFile") as HTMLInputElement;

/** Download the score as `<title>.musicxml`. */
export function exportXml() {
  closeTplMenu();
  const { xml, skipped } = exportScore(project, { metadata: notationMetadata });
  const url = URL.createObjectURL(new Blob([xml], { type: "application/vnd.recordare.musicxml+xml" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = exportFileName(project.title);
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
  const moved = skipped.filter((d) => /^note (moved|shortened|lengthened|not written)$/.test(d.what));
  const movedNotes = new Set(moved.map((d) => d.where.replace(/: .*/, ""))).size;
  const left = skipped.reduce((n, d) => n + d.count, 0) - moved.reduce((n, d) => n + d.count, 0);
  const notes = [left ? t("export.left", { n: left }) : "", movedNotes ? t("export.moved", { n: movedNotes }) : ""].filter(Boolean);
  toast(
    notes.length ? t("export.doneNotes", { name: link.download, notes: notes.join(t("export.sep")) }) : t("export.done", { name: link.download }),
  );
}

type ImportOutcome = { name: string } & ({ error: string } | { doc: ImportResult["doc"]; dropped: ImportResult["dropped"] });

/** The dialog after an import: what was dropped (counts by kind), or why the file was refused. */
function showImport(outcome: ImportOutcome) {
  const card = $("#importBody");
  if ("error" in outcome) {
    card.innerHTML = `<h3 id="importTitle">${t("import.failed")}</h3>
      <p class="modalhint">${esc(t("import.unreadable", { name: outcome.name }))}</p>
      <pre class="errtext">${esc(outcome.error)}</pre>`;
  } else {
    const all = summarizeDropped(outcome.dropped);
    const rows = all.filter((r) => !isApproximated(r.raw));
    const approx = all.filter((r) => isApproximated(r.raw));
    const list = (items: typeof all) =>
      `<ul class="droplist">${items.map((r) => `<li><span title="${esc(r.raw)}">${esc(r.label)}</span><b>${r.count}</b></li>`).join("")}</ul>`;
    const { doc } = outcome;
    const notes = doc.parts.reduce((n, p) => n + p.notes.length, 0);
    card.innerHTML = `<h3 id="importTitle">${t("import.done")}</h3>
      <p class="modalhint">${esc(outcome.name)} · ${t("import.summary", { parts: doc.parts.length, measures: doc.measureCount, notes })}</p>
      ${approx.length ? `<p class="dropnote" id="approxNote">${t("import.approx")}</p>${list(approx)}` : ""}
      ${
        rows.length
          ? `<p class="dropnote">${t("import.dropped")}</p>${list(rows)}`
          : approx.length
            ? ""
            : `<p class="dropnote none">${t("import.none")}</p>`
      }`;
  }
  $("#toast").classList.remove("on");
  importModal.hidden = false;
  ($("#importOk") as HTMLButtonElement).focus();
}
export const closeImport = () => {
  importModal.hidden = true;
};
const esc = (text: string) => text.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

/** The zip reader that opens `.mxl` files (fflate) is fetched the first time a file is opened. */
const loadFileReader = () => import("../mxl");

/** Read a MusicXML or .mxl file and replace the score with it, as one edit by the person. */
async function importFile(file: File) {
  closeTplMenu();
  if (state.importing) return;
  if (proposals.open) return toast(t("import.blocked"));
  state.importing = true;
  try {
    let result: ImportResult;
    try {
      const { readMusicXmlFile } = await loadFileReader();
      result = importMusicXml(readMusicXmlFile(new Uint8Array(await file.arrayBuffer())));
    } catch (error) {
      return showImport({ name: file.name, error: (error as Error).message });
    }
    toast(t("top.loading"));
    const zones = new Map(await Promise.all(instrumentsOf(result.doc).map(async (id) => [id, await loadZones(context, id)] as const)));
    stopPlay();
    try {
      applyScoreDoc(
        project,
        { ...result.doc, title: result.doc.title.trim() || file.name.replace(/\.(musicxml|xml|mxl)$/i, "") },
        { env: scoreEnv(), zones, label: t("import.label"), restore: syncRoom, readMetadata: readNotationMetadata, author: YOU },
      );
    } catch (error) {
      return showImport({ name: file.name, error: (error as Error).message });
    }
    afterMeterChange();
    if (state.lyricEntry) endLyric();
    closeChordEditor();
    showImport({ name: file.name, doc: result.doc, dropped: result.dropped });
  } catch (error) {
    toast(t("import.error", { why: (error as Error).message }));
  } finally {
    state.importing = false;
  }
}

const hasFiles = (ev: DragEvent) => !!ev.dataTransfer && [...ev.dataTransfer.types].includes("Files");

/** Drag and drop, the file input and the import dialog's keys. */
export function bindFileDialog() {
  wrap.addEventListener("dragover", (ev) => {
    if (!hasFiles(ev)) return;
    ev.preventDefault();
    wrap.classList.add("dropping");
  });
  wrap.addEventListener("dragleave", (ev) => {
    if (!wrap.contains(ev.relatedTarget as Node | null)) wrap.classList.remove("dropping");
  });
  wrap.addEventListener("drop", (ev) => {
    if (!hasFiles(ev)) return;
    ev.preventDefault();
    wrap.classList.remove("dropping");
    const file = ev.dataTransfer?.files[0];
    if (file) void importFile(file);
  });
  // A file dropped anywhere else must not make the browser leave the page.
  for (const type of ["dragover", "drop"] as const)
    document.addEventListener(type, (ev) => {
      if (hasFiles(ev) && !(ev.target as HTMLElement).closest("#analysisText, #wrap")) ev.preventDefault();
    });
  xmlFile.addEventListener("change", () => {
    const file = xmlFile.files?.[0];
    xmlFile.value = "";
    if (file) void importFile(file);
  });
  importModal.addEventListener("pointerdown", (ev) => {
    if (ev.target === importModal) closeImport();
  });
  document.addEventListener(
    "keydown",
    (ev) => {
      if (importModal.hidden) return;
      ev.stopPropagation();
      if (ev.key === "Escape" || ev.key === "Enter") {
        ev.preventDefault();
        closeImport();
      }
    },
    true,
  );
}
