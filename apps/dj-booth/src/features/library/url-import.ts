// features/library/url-import.ts: add a track from a direct link to an audio file (Jamendo, Free Music Archive, your own server ...).
// The browser downloads it itself, so the other site must allow cross-origin downloads (CORS); when it does not, the error says so and
// what to do instead. The bytes are checked by decoding them before the file joins the library, so a link to a web page or a broken
// file is refused with a reason rather than failing later on a deck. Stream sites (YouTube and the like) are deliberately not supported:
// their terms forbid it, most of that music is under copyright, and their lossy audio is below what a DJ plays on a system.
import { cell } from "@audiorective/core";
import type { App } from "../../core/app";
import { t } from "../../core/i18n";
import type { Scope } from "../../core/scope";
import type { TrackEntry } from "../../state/tracks";
import { h, setText } from "../../ui/dom";
import { lib } from "./api";

const MAX_BYTES = 500 * 1024 * 1024;
const EXT_OF_TYPE: Record<string, string> = {
  "audio/mpeg": "mp3",
  "audio/mp3": "mp3",
  "audio/wav": "wav",
  "audio/x-wav": "wav",
  "audio/wave": "wav",
  "audio/flac": "flac",
  "audio/x-flac": "flac",
  "audio/ogg": "ogg",
  "audio/opus": "opus",
  "audio/aac": "aac",
  "audio/mp4": "m4a",
  "audio/x-m4a": "m4a",
  "audio/aiff": "aiff",
  "audio/x-aiff": "aiff",
};

/** a download in progress (one at a time), for the forms' progress text */
export const urlImport = cell<{ name: string; received: number; total: number | null } | null>(null);

class UrlImportError extends Error {}

/** Download `raw`, check it decodes as audio, and import it. Throws `UrlImportError` with a translated, actionable message. */
export async function importFromUrl(app: App, raw: string): Promise<TrackEntry | null> {
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    throw new UrlImportError(t("lib.url.invalid"));
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") throw new UrlImportError(t("lib.url.invalid"));
  if (urlImport.value) throw new UrlImportError(t("lib.url.busy"));
  const segment = decodeURIComponent(url.pathname.split("/").filter(Boolean).pop() ?? "") || url.hostname;
  urlImport.value = { name: segment, received: 0, total: null };
  try {
    let res: Response;
    try {
      res = await fetch(url, { mode: "cors", credentials: "omit" });
    } catch {
      // the browser hides the reason: almost always the site not allowing cross-origin downloads, else the network
      throw new UrlImportError(t("lib.url.cors", { host: url.hostname }));
    }
    if (!res.ok) throw new UrlImportError(t("lib.url.http", { status: res.status }));
    const type = (res.headers.get("content-type") ?? "").split(";")[0]!.trim().toLowerCase();
    if (type.startsWith("text/html")) throw new UrlImportError(t("lib.url.page"));
    const total = Number(res.headers.get("content-length")) || null;
    if (total && total > MAX_BYTES) throw new UrlImportError(t("lib.url.tooBig"));
    // read with progress
    const parts: Uint8Array[] = [];
    let received = 0;
    const reader = res.body?.getReader();
    if (reader) {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        parts.push(value);
        received += value.byteLength;
        if (received > MAX_BYTES) {
          void reader.cancel();
          throw new UrlImportError(t("lib.url.tooBig"));
        }
        urlImport.value = { name: segment, received, total };
      }
    } else parts.push(new Uint8Array(await res.arrayBuffer()));
    const blob = new Blob(parts as BlobPart[], { type: type.startsWith("audio/") ? type : "" });
    // decode a copy first: a page, a playlist or a broken file is refused here, with the link still in the field
    try {
      await app.ctx.decodeAudioData(await blob.arrayBuffer());
    } catch {
      throw new UrlImportError(t("lib.url.notAudio"));
    }
    const ext = EXT_OF_TYPE[type];
    const name = /\.[a-z0-9]{2,5}$/i.test(segment) || !ext ? segment : `${segment}.${ext}`;
    // a stable lastModified (the server's date, else 0) makes the same link import as the same track, not a duplicate
    const modified = Date.parse(res.headers.get("last-modified") ?? "") || 0;
    const file = new File([blob], name, { type: blob.type || (ext ? `audio/${ext}` : "audio/mpeg"), lastModified: modified });
    const rows = await lib().importFiles([file]);
    return rows[0] ?? null;
  } finally {
    urlImport.value = null;
  }
}

/** the reason to show for a failed import */
export const urlImportMessage = (err: unknown) =>
  err instanceof UrlImportError ? err.message : t("lib.url.failed", { reason: (err as Error).message });

/**
 * The "From URL" control: a button that opens an inline field (paste, Enter imports, Escape closes), a progress text while the file
 * downloads, and the reason in the field's line when it fails. `onImported` gets the new row (the Library route selects it).
 */
export function urlImportControl(scope: Scope, app: App, onImported: (e: TrackEntry) => void = () => {}) {
  const open = h("button", { class: "btn", type: "button", "data-action": "import-url", "aria-expanded": "false" }, t("lib.url.button"));
  const input = h("input", {
    class: "url-input",
    type: "url",
    placeholder: t("lib.url.placeholder"),
    "aria-label": t("lib.url.label"),
    "data-role": "url-input",
  });
  const go = h("button", { class: "btn", type: "button", "data-action": "import-url-go" }, t("lib.url.go"));
  const close = h("button", { class: "btn", type: "button", "aria-label": t("lib.url.close") }, "×");
  const note = h("span", { class: "url-note", role: "status" });
  const form = h("div", { class: "url-form", hidden: true }, input, go, close, note);
  const setOpen = (on: boolean) => {
    form.hidden = !on;
    open.setAttribute("aria-expanded", String(on));
    if (on) input.focus();
    else setText(note, "");
  };
  const submit = async () => {
    if (!input.value.trim() || urlImport.value) return;
    note.dataset.kind = "info";
    try {
      const row = await importFromUrl(app, input.value);
      input.value = "";
      setText(note, row ? t("lib.url.done", { title: row.title }) : "");
      if (row) onImported(row);
    } catch (err) {
      note.dataset.kind = "warn";
      setText(note, urlImportMessage(err));
    }
  };
  scope.on(open, "click", () => setOpen(form.hidden));
  scope.on(close, "click", () => setOpen(false));
  scope.on(go, "click", () => void submit());
  scope.on(input, "keydown", (e: KeyboardEvent) => {
    e.stopPropagation(); // typing a link must not fire deck shortcuts
    if (e.key === "Enter") void submit();
    if (e.key === "Escape") setOpen(false);
  });
  const mb = (n: number) => (n / 1048576).toFixed(1);
  scope.sub(urlImport, (p) => {
    go.disabled = !!p;
    if (!p) return;
    note.dataset.kind = "info";
    setText(
      note,
      p.total
        ? t("lib.url.progress", { name: p.name, got: mb(p.received), total: mb(p.total) })
        : t("lib.url.progressOpen", { name: p.name, got: mb(p.received) }),
    );
  });
  return { button: open, form };
}
