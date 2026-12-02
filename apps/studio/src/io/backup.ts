/** 匯出音訊備份: the library's audio fallback (mix.wav, tracks/<id>.wav, manifest.json in a ZIP) with a progress bar, cancel and a save picker. */
import { exportAudioFallbackTo } from "@audiorective/daw/runtime";
import type { App } from "../app";
import { h } from "../dom";
import { openModal, toast } from "./toast";
import { settings } from "../settings";
import { t } from "../i18n";

type SavePicker = (options: {
  suggestedName: string;
  types?: Array<{ description: string; accept: Record<string, string[]> }>;
}) => Promise<{ createWritable(): Promise<WritableStream<Uint8Array>> }>;

const safe = (s: string) => (s.trim() || t("app.untitled")).replace(/[\\/:*?"<>|]+/g, "_").slice(0, 80);
const mb = (bytes: number) => (bytes >= 1048576 ? `${(bytes / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`);

let running = false;

/** The reason in the person's words; the library's own sentence follows it. */
function explain(message: string): string[] {
  if (/unresolved devices/i.test(message))
    return [t("backup.unresolved"), t("backup.unresolvedHow", { message: message.replace(/^.*unresolved devices:?\s*/i, "") })];
  if (/storage|opfs|quota|write/i.test(message)) return [t("backup.storage"), t("backup.why", { message })];
  if (/offline render|allocate/i.test(message)) return [t("backup.alloc"), t("backup.why", { message })];
  return [t("backup.why", { message })];
}

export function openBackup(app: App) {
  if (running) {
    toast(t("backup.busy"), "warn");
    return null;
  }
  const picker = (window as Window & { showSaveFilePicker?: SavePicker }).showSaveFilePicker;
  let tail = Math.min(60, Math.max(0, settings.exportTailSeconds.value));
  let abort: AbortController | null = null;

  const tailInput = h("input", {
    class: "rec-num",
    type: "number",
    min: "0",
    max: "60",
    step: "0.5",
    value: String(tail),
    "data-role": "backup-tail",
    "aria-label": t("backup.tailLabel"),
  }) as HTMLInputElement;
  tailInput.addEventListener("keydown", (e) => e.stopPropagation());
  tailInput.addEventListener("change", () => {
    tail = Math.min(60, Math.max(0, Number(tailInput.value) || 0));
    tailInput.value = String(tail);
  });
  const n = app.project.tracks.length;
  const notes = [
    h("div", { class: "form-hint", style: { margin: "0 0 4px" } }, n > 15 ? t("backup.notes.many", { n }) : t("backup.notes.tracks", { n })),
    h("div", { class: "form-hint", style: { margin: "0 0 4px" } }, t("backup.notes.filters")),
    picker ? null : h("div", { class: "form-hint", style: { margin: "0 0 4px" } }, t("backup.noPicker")),
  ];
  const bar = h("i");
  const track = h("div", { class: "progress", hidden: "", "data-role": "backup-progress" }, bar);
  const pctEl = h("span", {}, "");
  const subEl = h("span", {}, "");
  const line = h("div", { class: "progress-line", hidden: "" }, pctEl, subEl);
  const result = h("div", { class: "result", hidden: "", "data-role": "backup-result" });
  const go = h("button", { class: "pill on", "data-role": "backup-go", onclick: () => void start() }, t("backup.go"));
  const cancel = h(
    "button",
    { class: "pill", "data-role": "backup-cancel", onclick: () => (abort ? abort.abort() : modal.close()) },
    t("backup.cancel"),
  );
  const body = h(
    "div",
    { "data-role": "backup-dialog" },
    h("p", { style: { marginBottom: "10px" } }, t("backup.intro")),
    h(
      "div",
      { class: "form-row" },
      h("label", { class: "k" }, t("backup.k.tail")),
      tailInput,
      h("span", { class: "form-hint", style: { margin: "0" } }, t("backup.tailUnit")),
    ),
    ...notes,
    track,
    line,
    result,
    h("div", { class: "modal-actions", style: { marginTop: "14px" } }, cancel, go),
  );
  const modal = openModal(t("backup.title"), body, { wide: true, onClose: () => abort?.abort() });

  const showResult = (...lines: Array<string | Node>) => {
    result.hidden = false;
    result.replaceChildren(...lines.map((l) => (typeof l === "string" ? h("div", { class: "form-hint", style: { margin: "0 0 4px" } }, l) : l)));
  };

  async function start() {
    if (running) return;
    const name = `${safe(app.project.title)} - ${t("backup.title")}.zip`;
    // the save window needs the click's user gesture, so it opens before any work starts
    let file: { createWritable(): Promise<WritableStream<Uint8Array>> } | undefined;
    if (picker) {
      try {
        file = await picker({ suggestedName: name, types: [{ description: "ZIP", accept: { "application/zip": [".zip"] } }] });
      } catch (err) {
        if (err instanceof DOMException && err.name === "AbortError") return showResult(t("backup.pickerCancelled"));
        file = undefined; // a failing picker falls back to a download
      }
    }
    running = true;
    abort = new AbortController();
    const signal = abort.signal;
    go.disabled = true;
    tailInput.disabled = true;
    result.hidden = true;
    track.hidden = false;
    line.hidden = false;
    track.classList.remove("indet");
    bar.style.width = "0%";
    pctEl.textContent = t("backup.rendering", { pct: 0 });
    subEl.textContent = "";
    const t0 = performance.now();
    const parts: Uint8Array[] = [];
    let written = 0;
    try {
      const destination = file
        ? await file.createWritable()
        : new WritableStream<Uint8Array>({
            write: (chunk) => {
              parts.push(chunk);
              written += chunk.byteLength;
            },
          });
      await exportAudioFallbackTo(app.ws, destination, {
        tailSeconds: tail,
        signal,
        onProgress: (f) => {
          const pct = Math.round(f * 100);
          bar.style.width = `${pct}%`;
          pctEl.textContent = f >= 1 ? t("backup.writing") : t("backup.rendering", { pct });
          subEl.textContent = `${Math.round((performance.now() - t0) / 1000)} s`;
        },
      });
      let size = written;
      if (!file) {
        const blob = new Blob(parts as BlobPart[], { type: "application/zip" });
        size = blob.size;
        const url = URL.createObjectURL(blob);
        const a = Object.assign(document.createElement("a"), { href: url, download: name });
        document.body.append(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 15_000);
      }
      bar.style.width = "100%";
      pctEl.textContent = "100%";
      showResult(t("backup.doneLine", { name, size: size ? mb(size) : "", sec: ((performance.now() - t0) / 1000).toFixed(1) }));
      toast(t("backup.done", { name, size: size ? mb(size) : "" }), "ok");
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      if (signal.aborted || (err instanceof DOMException && err.name === "AbortError") || /cancel/i.test(message)) {
        track.hidden = true;
        line.hidden = true;
        showResult(t("backup.cancelled"));
        toast(t("backup.cancelledToast"), "warn");
      } else {
        console.error(err);
        track.hidden = true;
        line.hidden = true;
        showResult(h("div", { style: { marginBottom: "6px", fontWeight: "600" } }, t("backup.failed")), ...explain(message));
        toast(t("backup.failedToast"), "error");
      }
    } finally {
      running = false;
      abort = null;
      go.disabled = false;
      tailInput.disabled = false;
    }
  }
  return modal;
}
