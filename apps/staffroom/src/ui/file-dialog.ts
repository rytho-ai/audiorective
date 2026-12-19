/**
 * MusicXML in and out: the export download, the import (file input, drop) and the dialog that reports what an import dropped.
 *
 * Reads: the Project; the MusicXML binding.
 */

import { YOU } from "../authors";
import { agent, proposals } from "../app/agent-session";
import { $, wrap } from "../app/dom";
import { context, project, scoreEnv, scriptsFit } from "../app/model";
import { state } from "../app/state";
import { applyScoreDoc, exportScore, instrumentsOf } from "@audiorective/daw/score";
import { syncRoom } from "../room";
import { endLyric } from "../edit/lyrics";
import { closeChordEditor } from "../edit/marks";
import { exportFileName, isApproximated, summarizeDropped } from "../import-report";
import { readMusicXmlFile } from "../mxl";
import { loadZones } from "../samples";
import { importMusicXml, type ImportResult } from "@audiorective/score/musicxml";
import { afterMeterChange, closeTplMenu } from "./menus";
import { toast } from "./toast";
import { stopPlay } from "./transport";

const importModal = $("#importModal");
export const xmlFile = $("#xmlFile") as HTMLInputElement;

/** Download the score as `<title>.musicxml`. */
export function exportXml() {
  closeTplMenu();
  const { xml, skipped } = exportScore(project);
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
  const notes = [
    left ? `${left} 項記號檔案放不下，沒有寫進去` : "",
    movedNotes ? `${movedNotes} 個音的位置或長度在檔案裡只能寫成最接近的值` : "",
  ].filter(Boolean);
  toast(notes.length ? `已匯出 ${link.download}（${notes.join("；")}）` : `已匯出 ${link.download}`);
}

type ImportOutcome = { name: string } & ({ error: string } | { doc: ImportResult["doc"]; dropped: ImportResult["dropped"] });

/** The dialog after an import: what was dropped (counts by kind), or why the file was refused. */
function showImport(outcome: ImportOutcome) {
  const card = $("#importBody");
  if ("error" in outcome) {
    card.innerHTML = `<h3 id="importTitle">無法匯入</h3>
      <p class="modalhint">${esc(outcome.name)} 不是 Staffroom 讀得懂的 MusicXML。樂譜沒有任何改動。</p>
      <pre class="errtext">${esc(outcome.error)}</pre>`;
  } else {
    const all = summarizeDropped(outcome.dropped);
    const rows = all.filter((r) => !isApproximated(r.raw));
    const approx = all.filter((r) => isApproximated(r.raw));
    const list = (items: typeof all) =>
      `<ul class="droplist">${items.map((r) => `<li><span title="${esc(r.raw)}">${esc(r.label)}</span><b>${r.count}</b></li>`).join("")}</ul>`;
    const { doc } = outcome;
    const notes = doc.parts.reduce((n, p) => n + p.notes.length, 0);
    card.innerHTML = `<h3 id="importTitle">匯入完成</h3>
      <p class="modalhint">${esc(outcome.name)} · ${doc.parts.length} 個聲部 · ${doc.measureCount} 小節 · ${notes} 個音。按 Ctrl Z 可以一次撤回整個匯入。</p>
      ${approx.length ? `<p class="dropnote" id="approxNote">下列音符的時間照原樣保留（播放不變），只是譜面上寫不出來，畫成最接近的音值；匯出時會再列出來：</p>${list(approx)}` : ""}
      ${
        rows.length
          ? `<p class="dropnote">下列內容 Staffroom 沒有保留：</p>${list(rows)}`
          : approx.length
            ? ""
            : `<p class="dropnote none">檔案裡的東西都留下來了，沒有任何東西被丟掉。</p>`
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

/** Read a MusicXML or .mxl file and replace the score with it, as one edit by the person. */
async function importFile(file: File) {
  closeTplMenu();
  if (state.importing) return;
  if (agent.busy || proposals.open) return toast("先處理 Agent 的提議，再匯入樂譜");
  state.importing = true;
  try {
    let result: ImportResult;
    try {
      result = importMusicXml(readMusicXmlFile(new Uint8Array(await file.arrayBuffer())));
    } catch (error) {
      return showImport({ name: file.name, error: (error as Error).message });
    }
    toast("載入音色…");
    const zones = new Map(await Promise.all(instrumentsOf(result.doc).map(async (id) => [id, await loadZones(context, id)] as const)));
    stopPlay();
    const fitBefore = scriptsFit();
    try {
      applyScoreDoc(
        project,
        { ...result.doc, title: result.doc.title.trim() || file.name.replace(/\.(musicxml|xml|mxl)$/i, "") },
        { env: scoreEnv(), zones, label: "匯入 MusicXML", restore: syncRoom, author: YOU },
      );
    } catch (error) {
      return showImport({ name: file.name, error: (error as Error).message });
    }
    afterMeterChange(fitBefore);
    if (state.lyricEntry) endLyric();
    closeChordEditor();
    showImport({ name: file.name, doc: result.doc, dropped: result.dropped });
  } catch (error) {
    toast(`匯入失敗：${(error as Error).message}`);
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
