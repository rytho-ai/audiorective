// features/library/route.ts: the Library screen. Left: crates, credits, storage. Middle: toolbar (import, search, sort, queue) and the track
// table. Right: the selected track (edit, analysis, saved grid fix and hot cues, crates, credit, delete). All text goes through t().
// It reads app.library and the controller's cells, and changes the library only through the controller.
import "./library.css";
import { cell } from "@audiorective/core";
import type { App } from "../../core/app";
import type { Dispose } from "../../core/features";
import { t } from "../../core/i18n";
import { dismiss, swap } from "../../core/motion";
import { Scope } from "../../core/scope";
import { defineSetting, settings } from "../../core/settings";
import { trackDraggable } from "../../core/dnd";
import type { TrackEntry } from "../../state/tracks";
import { fmtTime, h } from "../../ui/dom";
import { keyCell } from "../../ui/key";
import { playedMark } from "../../ui/played";
import { camelotRank } from "../../engine/key";
import { formatBytes, formatStorage, lib, rowStatus, tagName, trackInfo, type RowStatus } from "./api";
import { ROW_TAGS, type ShownTag } from "../../engine/tags";
import type { DeletePlan } from "./controller";
import { folderOfPick } from "./folders";
import { urlImportControl } from "./url-import";

type SortKey = "title" | "artist" | "bpm" | "key" | "length" | "added";
interface Sort {
  key: SortKey;
  dir: "asc" | "desc";
}
const SORT_KEYS: readonly SortKey[] = ["title", "artist", "bpm", "key", "length", "added"];
const sortSetting = defineSetting<Sort>(
  "library.sort",
  { key: "added", dir: "desc" },
  (v) => !!v && SORT_KEYS.includes((v as Sort).key) && ((v as Sort).dir === "asc" || (v as Sort).dir === "desc"),
);

interface CrateView {
  id: string;
  label: string;
  match: (e: TrackEntry) => boolean;
  user: boolean;
}

export function statusText(s: RowStatus): string {
  switch (s.kind) {
    case "analyzing":
      return t("deck.analyzing", { pct: s.pct });
    case "queued":
      return t("lib.status.queued");
    case "failed":
      return t("lib.status.failed");
    case "none":
      return t("lib.status.none");
    default:
      return "";
  }
}

export function mountLibraryRoute(root: HTMLElement, app: App): Dispose {
  const scope = new Scope();
  const L = lib();
  const crateSel = cell("all");
  const query = cell("");
  /** the id of the tag the table is filtered by (engine/tags.ts), or null for all */
  const tagSel = cell<string | null>(null);
  /** a pending confirmation: a track delete, a crate delete or the reset */
  const confirm = cell<{ kind: "track"; plan: DeletePlan } | { kind: "crate"; id: string } | { kind: "reset" } | null>(null);
  const crateForm = cell<"new" | { rename: string } | null>(null);
  let refusal = "";

  /** track id -> when it was played in this set (History crate, played mark); refreshed when the table renders */
  let played = app.history.playedInSet();
  const crates = (): CrateView[] => [
    { id: "all", label: t("lib.crate.all"), match: () => true, user: false },
    { id: "recent", label: t("lib.crate.recent"), match: (e) => Date.now() - e.added < 86_400_000, user: false },
    { id: "history", label: t("lib.crate.history"), match: (e) => played.has(e.id), user: false },
    { id: "demo", label: t("lib.crate.demo"), match: (e) => e.crates.includes("demo"), user: false },
    { id: "test", label: t("lib.crate.test"), match: (e) => e.crates.includes("test"), user: false },
    ...L.crates.value.map((c) => ({ id: c.id, label: c.name, match: (e: TrackEntry) => e.crates.includes(c.id), user: true })),
  ];
  const current = () => crates().find((c) => c.id === crateSel.value) ?? crates()[0]!;

  const entryOf = (id: string | null) => app.library.value.find((e) => e.id === id) ?? null;
  const sortValue = (e: TrackEntry, k: SortKey): string | number | null => {
    if (k === "title") return e.title.toLowerCase();
    if (k === "artist") return e.artist.toLowerCase();
    if (k === "bpm") return trackInfo(app, e).bpm;
    if (k === "key") {
      const key = trackInfo(app, e).key;
      return key ? camelotRank(key) : null;
    }
    if (k === "length") return e.duration ?? null;
    return e.added;
  };
  const visible = (): TrackEntry[] => {
    const c = current();
    const q = query.value.trim().toLowerCase();
    const rows = app.library.value.filter((e) => {
      if (!c.match(e)) return false;
      if (tagSel.value && !trackInfo(app, e).tags.some((x) => x.id === tagSel.value)) return false;
      if (!q) return true;
      const bpm = trackInfo(app, e).bpm;
      return `${e.title} ${e.artist} ${bpm ? Math.round(bpm) : ""}`.toLowerCase().includes(q);
    });
    // the History crate is the set in play order, whatever the sort
    if (c.id === "history") return rows.sort((a, b) => played.get(a.id)! - played.get(b.id)!);
    const { key, dir } = sortSetting.value;
    const sign = dir === "asc" ? 1 : -1;
    // tracks without a value (not analysed, length unknown) sort last in either direction
    return rows.sort((a, b) => {
      const x = sortValue(a, key);
      const y = sortValue(b, key);
      if (x === null && y === null) return 0;
      if (x === null) return 1;
      if (y === null) return -1;
      return (x < y ? -1 : x > y ? 1 : 0) * sign;
    });
  };
  app.browseList = visible;
  scope.add(() => (app.browseList = () => app.library.value));

  // ---------- left column
  const crateNav = h("nav", { class: "lb-crates", "aria-label": t("lib.crates") });
  const credits = h("details", { class: "lb-credits" });
  const storage = h("div", { class: "lb-storage" });
  const tagBox = h("div", { class: "lb-tagbox", "data-role": "tag-filter" });
  const left = h("aside", { class: "lb-left" }, crateNav, tagBox, credits, storage);

  function renderCrates() {
    played = app.history.playedInSet();
    const list = crates();
    const form = crateForm.value;
    const sel = current();
    const items = list.map((c) => {
      const n = app.library.value.filter(c.match).length;
      const b = h(
        "button",
        { class: "lb-crate", type: "button", "aria-current": String(c.id === sel.id), "data-crate": c.id },
        h("span", { class: "lb-crate-name" }, c.label),
        h("span", { class: "lb-crate-n" }, String(n)),
      );
      b.addEventListener("click", () => (crateSel.value = c.id));
      if (c.user) {
        // a track row dropped here joins this crate
        // dragenter and dragover must both be cancelled, or the browser never fires `drop`
        const over = (ev: DragEvent) => {
          if (ev.dataTransfer?.types.includes("application/x-dj-booth-track")) {
            ev.preventDefault();
            b.dataset.over = "true";
          }
        };
        b.addEventListener("dragenter", over);
        b.addEventListener("dragover", over);
        b.addEventListener("dragleave", () => delete b.dataset.over);
        b.addEventListener("drop", (ev) => {
          ev.preventDefault();
          ev.stopPropagation();
          delete b.dataset.over;
          const e = entryOf(ev.dataTransfer?.getData("application/x-dj-booth-track") ?? "");
          if (e) {
            L.setCrate(e, c.id, true);
            app.notify("lib.notice.addedToCrate", { title: e.title, crate: c.label }, "info");
          }
        });
      }
      return b;
    });
    const head = h("div", { class: "lb-head" }, h("span", { class: "lb-title" }, t("lib.crates")));
    const add = h("button", { class: "btn", type: "button", "data-action": "crate-new" }, t("lib.crate.add"));
    add.addEventListener("click", () => (crateForm.value = crateForm.value === "new" ? null : "new"));
    head.append(add);
    const extras: Node[] = [];
    if (form) {
      const input = h("input", {
        class: "lb-input",
        type: "text",
        "aria-label": t("lib.crate.name"),
        placeholder: t("lib.crate.name"),
        value: form === "new" ? "" : form.rename,
        "data-role": "crate-name",
      });
      const ok = h("button", { class: "btn", type: "button" }, t("lib.save"));
      const cancel = h("button", { class: "btn", type: "button" }, t("lib.cancel"));
      const commit = () => {
        if (form === "new") {
          const c = L.addCrate(input.value);
          if (c) crateSel.value = c.id;
        } else L.renameCrate(sel.id, input.value);
        crateForm.value = null;
      };
      ok.addEventListener("click", commit);
      cancel.addEventListener("click", () => (crateForm.value = null));
      input.addEventListener("keydown", (ev) => {
        ev.stopPropagation();
        if (ev.key === "Enter") commit();
        if (ev.key === "Escape") crateForm.value = null;
      });
      extras.push(h("div", { class: "lb-form" }, input, ok, cancel));
      queueMicrotask(() => input.focus());
    }
    if (sel.user && !form) {
      const c = confirm.value;
      if (c?.kind === "crate" && c.id === sel.id) {
        const n = L.crateSize(sel.id);
        const yes = h("button", { class: "btn danger", type: "button", "data-action": "crate-delete-confirm" }, t("lib.crate.deleteConfirm"));
        const no = h("button", { class: "btn", type: "button" }, t("lib.cancel"));
        const box = h(
          "div",
          { class: "lb-confirm" },
          h("p", {}, t("lib.crate.deleteAsk", { name: sel.label, n })),
          h("div", { class: "lb-row" }, yes, no),
        );
        yes.addEventListener("click", () =>
          dismiss(box, () => {
            confirm.value = null;
            crateSel.value = "all";
            L.deleteCrate(sel.id);
          }),
        );
        no.addEventListener("click", () => dismiss(box, () => (confirm.value = null)));
        extras.push(box);
      } else {
        const ren = h("button", { class: "btn", type: "button", "data-action": "crate-rename" }, t("lib.crate.rename"));
        const del = h("button", { class: "btn", type: "button", "data-action": "crate-delete" }, t("lib.crate.delete"));
        ren.addEventListener("click", () => (crateForm.value = { rename: sel.label }));
        del.addEventListener("click", () => (confirm.value = { kind: "crate", id: sel.id }));
        extras.push(h("div", { class: "lb-row" }, ren, del));
      }
    }
    crateNav.replaceChildren(head, ...extras, h("div", { class: "lb-crate-list" }, ...items));
  }

  /** the tags of the tracks in the open crate, most common first: each one filters the table */
  let tagsSig = "";
  function renderTags() {
    const counts = new Map<string, { tag: ShownTag; n: number }>();
    for (const e of app.library.value.filter(current().match))
      for (const tag of trackInfo(app, e).tags) counts.set(tag.id, { tag, n: (counts.get(tag.id)?.n ?? 0) + 1 });
    const list = [...counts.values()].sort((a, b) => b.n - a.n || tagName(a.tag).localeCompare(tagName(b.tag))).slice(0, 14);
    const sig = JSON.stringify([tagSel.value, settings.tagAnalysis.value, list.map((x) => [x.tag.id, x.n])]);
    if (sig === tagsSig) return;
    tagsSig = sig;
    const sel = tagSel.value;
    const head = h("div", { class: "lb-head" }, h("span", { class: "lb-title" }, t("lib.tags")));
    if (sel) {
      const clear = h("button", { class: "btn", type: "button", "data-action": "tag-clear" }, t("lib.tags.clear"));
      clear.addEventListener("click", () => (tagSel.value = null));
      head.append(clear);
    }
    const chips = list.map(({ tag, n }) => {
      const b = h(
        "button",
        {
          class: "lb-tag-chip",
          type: "button",
          "aria-pressed": String(tag.id === sel),
          "data-tag": tag.id,
          title: t("lib.tags.filter", { tag: tagName(tag) }),
        },
        h("span", {}, tagName(tag)),
        h("span", { class: "n" }, String(n)),
      );
      b.addEventListener("click", () => (tagSel.value = tag.id === tagSel.value ? null : tag.id));
      return b;
    });
    tagBox.replaceChildren(
      head,
      chips.length
        ? h("div", { class: "lb-taglist" }, ...chips)
        : h("p", { class: "lb-note" }, settings.tagAnalysis.value ? t("lib.tags.none") : t("lib.tags.off")),
      ...(chips.length ? [h("p", { class: "lb-note" }, t("lib.tags.note"))] : []),
    );
  }

  function renderCredits() {
    const cc = app.library.value.filter((e) => e.credit && e.crates.includes("demo"));
    credits.hidden = !cc.length;
    const open = credits.open;
    credits.replaceChildren(
      h("summary", {}, t("lib.credits", { n: cc.length })),
      h("p", { class: "lb-note" }, t("lib.credits.note")),
      h(
        "ul",
        {},
        ...cc.map((e) => {
          const src = e.credit!.source;
          return h(
            "li",
            {},
            h("span", { class: "lb-credit-title" }, e.artist ? `${e.artist} · ${e.title}` : e.title),
            src.startsWith("http") ? h("a", { href: src, target: "_blank", rel: "noreferrer noopener" }, t("lib.credits.source")) : null,
          );
        }),
      ),
    );
    credits.open = open;
  }

  let storageToken = 0;
  async function renderStorage() {
    const token = ++storageToken;
    const info = await L.storage();
    if (token !== storageToken) return;
    const c = confirm.value;
    const kids: Node[] = [
      h("div", { class: "lb-title" }, t("lib.storage")),
      h("div", { class: "lb-storage-used", "data-role": "storage-used" }, formatStorage(info)),
      h("p", { class: "lb-note" }, info.persistent ? t("lib.storage.note", { n: info.tracks }) : t("lib.storage.unavailable")),
    ];
    if (c?.kind === "reset") {
      const imported = app.library.value.filter((e) => e.file).length;
      const analyses = L.analysisCount();
      const nCrates = L.crates.value.length;
      const yes = h("button", { class: "btn danger", type: "button", "data-action": "reset-confirm" }, t("lib.reset.confirm"));
      const no = h("button", { class: "btn", type: "button" }, t("lib.cancel"));
      const box = h(
        "div",
        { class: "lb-confirm" },
        h("p", {}, t("lib.reset.ask", { imported, size: formatBytes(info.bytes), analyses, crates: nCrates })),
        h("div", { class: "lb-row" }, yes, no),
      );
      yes.addEventListener("click", () =>
        dismiss(box, async () => {
          confirm.value = null;
          if (await L.resetToDemo()) app.notify("lib.notice.reset", {}, "info");
        }),
      );
      no.addEventListener("click", () => dismiss(box, () => (confirm.value = null)));
      kids.push(box);
    } else {
      const clear = h("button", { class: "btn", type: "button", "data-action": "reset" }, t("lib.reset"));
      const restore = h("button", { class: "btn", type: "button", "data-action": "restore-demo" }, t("lib.restoreDemo"));
      clear.addEventListener("click", () => (confirm.value = { kind: "reset" }));
      restore.addEventListener("click", async () => {
        const n = await L.restoreDemos();
        app.notify(n ? "lib.notice.restored" : "lib.notice.nothingToRestore", { n }, "info");
      });
      kids.push(h("div", { class: "lb-row wrap" }, restore, clear));
    }
    storage.replaceChildren(...kids);
  }

  // ---------- middle: toolbar and table
  const picker = h("input", { type: "file", multiple: true, accept: "audio/*,.flac,.m4a,.aac,.opus", hidden: true, "data-role": "file-input" });
  const folderPicker = h("input", { type: "file", multiple: true, hidden: true, "data-role": "folder-input" });
  folderPicker.setAttribute("webkitdirectory", "");
  const importBtn = h("button", { class: "btn", type: "button", "data-action": "import-files" }, t("lib.import"));
  const folderBtn = h("button", { class: "btn", type: "button", "data-action": "import-folder" }, t("lib.importFolder"));
  const analyseBtn = h("button", { class: "btn", type: "button", "data-action": "analyse-all" }, "");
  const fromUrl = urlImportControl(scope, app, (row) => (app.selected.value = row.id));
  const queueText = h("span", { class: "lb-queue", "data-role": "queue", role: "status" });
  const count = h("span", { class: "lb-count" });
  const search = h("input", {
    class: "lb-search",
    type: "search",
    placeholder: t("lib.search.long"),
    "aria-label": t("lib.search"),
    "data-role": "search",
  });
  const sortSel = h(
    "select",
    { class: "lb-select", "aria-label": t("lib.sort"), "data-role": "sort" },
    ...SORT_KEYS.map((k) => h("option", { value: k }, t(`lib.sort.${k}`))),
  );
  const dirBtn = h("button", { class: "btn", type: "button", "data-action": "sort-dir" });
  const sortLabel = h("label", { class: "lb-sort" }, h("span", {}, t("lib.sort")), sortSel);
  // shown only in the History crate: the set's tracklist to the clipboard, and a fresh start
  const copyBtn = h("button", { class: "btn", type: "button", "data-action": "copy-tracklist", hidden: true }, t("lib.history.copy"));
  const clearHistBtn = h("button", { class: "btn", type: "button", "data-action": "clear-history", hidden: true }, t("lib.history.clear"));
  scope.on(copyBtn, "click", () => app.commands.run("history.copy"));
  scope.on(clearHistBtn, "click", () => app.commands.run("history.clear"));
  scope.on(importBtn, "click", () => {
    picker.value = "";
    picker.click();
  });
  scope.on(folderBtn, "click", () => {
    folderPicker.value = "";
    folderPicker.click();
  });
  scope.on(picker, "change", () => void L.importFiles(Array.from(picker.files ?? [])).then((rows) => rows[0] && (app.selected.value = rows[0].id)));
  scope.on(folderPicker, "change", () => {
    const files = Array.from(folderPicker.files ?? []);
    void L.importFiles(files, folderOfPick(files)).then((rows) => rows[0] && (app.selected.value = rows[0].id));
  });
  scope.on(analyseBtn, "click", () => app.commands.run("library.analyseAll", "down"));
  scope.on(search, "input", () => (query.value = search.value));
  scope.on(search, "keydown", (e: KeyboardEvent) => e.stopPropagation());
  scope.on(sortSel, "change", () => (sortSetting.value = { ...sortSetting.value, key: sortSel.value as SortKey }));
  scope.on(dirBtn, "click", () => (sortSetting.value = { ...sortSetting.value, dir: sortSetting.value.dir === "asc" ? "desc" : "asc" }));

  const tbody = h("tbody");
  const colSpec: { key: SortKey | null; label: string }[] = [
    { key: null, label: "#" },
    { key: "title", label: t("lib.col.song") },
    { key: "artist", label: t("lib.col.artist") },
    { key: "bpm", label: "BPM" },
    { key: "key", label: "KEY" },
    { key: null, label: t("lib.col.tags") },
    { key: null, label: t("lib.col.grid") },
    { key: "length", label: t("lib.col.length") },
    { key: "added", label: t("lib.col.added") },
    { key: null, label: t("lib.col.saved") },
    { key: null, label: t("lib.col.load") },
  ];
  const headCells = colSpec.map((c) => {
    const th = h("th", { scope: "col", "data-sort": c.key ?? undefined });
    if (c.key) {
      const b = h("button", { class: "lb-th", type: "button" }, c.label, h("span", { class: "lb-arrow", "aria-hidden": "true" }));
      const key = c.key;
      b.addEventListener("click", () => {
        const s = sortSetting.value;
        sortSetting.value = s.key === key ? { key, dir: s.dir === "asc" ? "desc" : "asc" } : { key, dir: key === "added" ? "desc" : "asc" };
      });
      th.append(b);
    } else th.append(c.label);
    return th;
  });
  const table = h("table", { class: "lb-table" }, h("thead", {}, h("tr", {}, ...headCells)), tbody);
  const empty = h("p", { class: "lb-empty", hidden: true });
  const middle = h(
    "section",
    { class: "lb-mid" },
    h(
      "div",
      { class: "lb-tools" },
      importBtn,
      folderBtn,
      fromUrl.button,
      picker,
      folderPicker,
      analyseBtn,
      queueText,
      h("span", { class: "spacer" }),
      count,
    ),
    fromUrl.form,
    h("div", { class: "lb-tools" }, h("label", { class: "lb-search-wrap" }, search), sortLabel, dirBtn, copyBtn, clearHistBtn),
    h("div", { class: "lb-table-wrap" }, table, empty),
  );

  const dayText = (ms: number) => {
    const d = Math.floor((Date.now() - ms) / 86_400_000);
    return d <= 0 ? t("lib.today") : d === 1 ? t("lib.yesterday") : t("lib.daysAgo", { n: d });
  };
  const savedMarks = (e: TrackEntry) => {
    const cues = (e.hotcues ?? []).filter((x) => x !== null).length;
    const parts: string[] = [];
    if (cues) parts.push(t("lib.saved.cues", { n: cues }));
    if (e.fix) parts.push(t("lib.saved.grid"));
    return parts.join(" · ");
  };
  /** the tags a row shows: the best few, with the tag the table is filtered by first so a match is never hidden among the rest */
  const rowTags = (e: TrackEntry): ShownTag[] => {
    const all = trackInfo(app, e).tags;
    const sel = all.find((x) => x.id === tagSel.value);
    return (sel ? [sel, ...all.filter((x) => x !== sel)] : all).slice(0, ROW_TAGS);
  };
  /** the chips of a row */
  const tagChips = (e: TrackEntry): Node[] =>
    rowTags(e).map((tag) =>
      h(
        "span",
        { class: "lb-tag", "data-tag": tag.id, title: t("lib.tags.tip", { name: tagName(tag), pct: Math.round(tag.score * 100) }) },
        tagName(tag),
      ),
    );
  /** grid word and status of one row; used on render and on every progress tick */
  const gridCell = (e: TrackEntry) => {
    const s = rowStatus(app, e);
    const info = trackInfo(app, e);
    if (s.kind === "ready" && info.conf) return { text: t(`deck.grid.${info.conf}`), state: info.conf };
    return { text: statusText(s), state: s.kind };
  };
  /** the shown name of a tag id, found on any track (the id itself when no track has it any more) */
  const tagLabel = (id: string) => {
    for (const e of app.library.value) {
      const tag = trackInfo(app, e).tags.find((x) => x.id === id);
      if (tag) return tagName(tag);
    }
    return id;
  };
  function renderTable() {
    played = app.history.playedInSet();
    const rows = visible();
    const s = sortSetting.value;
    for (const th of headCells) {
      const k = th.dataset.sort as SortKey | undefined;
      if (k) th.setAttribute("aria-sort", k === s.key ? (s.dir === "asc" ? "ascending" : "descending") : "none");
      const arrow = th.querySelector(".lb-arrow");
      if (arrow) arrow.textContent = k === s.key ? (s.dir === "asc" ? "▲" : "▼") : "";
    }
    sortSel.value = s.key;
    dirBtn.textContent = s.dir === "asc" ? t("lib.sort.asc") : t("lib.sort.desc");
    dirBtn.setAttribute("aria-label", t("lib.sort.direction"));
    tbody.replaceChildren(
      ...rows.map((e, i) => {
        const info = trackInfo(app, e);
        const g = gridCell(e);
        const onA = app.A.track.value?.id === e.id;
        const onB = app.B.track.value?.id === e.id;
        const tr = h(
          "tr",
          {
            class: "lb-row-track",
            "data-id": e.id,
            "aria-selected": String(app.selected.value === e.id),
            "data-deck": onA ? "A" : onB ? "B" : undefined,
          },
          h("td", { class: "mono muted" }, String(i + 1)),
          h("td", { class: "lb-song" }, playedMark(played.get(e.id)), e.title),
          h("td", { class: "lb-artist" }, e.artist),
          h("td", { class: "mono", "data-col": "bpm" }, info.bpm ? info.bpm.toFixed(2) : "—"),
          h("td", { class: "lb-key", "data-col": "key" }, ...keyCell(app, e.id, info.key)),
          h("td", { class: "lb-tags", "data-col": "tags" }, ...(info.tags.length ? tagChips(e) : [h("span", { class: "muted" }, "—")])),
          h("td", { class: "lb-grid", "data-col": "grid", "data-state": g.state }, g.text),
          h("td", { class: "mono lb-artist" }, e.duration ? fmtTime(e.duration, false) : "—"),
          h("td", { class: "muted" }, dayText(e.added)),
          h("td", { class: "muted", "data-col": "saved" }, savedMarks(e)),
          h("td", { class: "lb-load" }, loadBtn("A", e), loadBtn("B", e)),
        );
        tr.addEventListener("click", () => (app.selected.value = e.id));
        tr.addEventListener("dblclick", () => void app.loadInto([app.A, app.B].find((c) => !c.deck.cells.playing.value) ?? app.A, e));
        trackDraggable(scope, tr, () => e);
        return tr;
      }),
    );
    const total = app.library.value.length;
    count.textContent = t("lib.count", { n: rows.length, total });
    empty.hidden = rows.length > 0;
    empty.textContent =
      total === 0
        ? t("lib.empty")
        : tagSel.value && !query.value.trim()
          ? t("lib.emptyTag", { tag: tagLabel(tagSel.value) })
          : query.value.trim()
            ? t("lib.emptySearch", { q: query.value.trim() })
            : crateSel.value === "history"
              ? t("lib.history.empty")
              : t("lib.emptyCrate");
    const inHistory = crateSel.value === "history";
    copyBtn.hidden = !inHistory;
    // the History crate is always in play order: no sort to offer there
    sortLabel.hidden = inHistory;
    dirBtn.hidden = inHistory;
    clearHistBtn.hidden = !inHistory;
    copyBtn.disabled = clearHistBtn.disabled = rows.length === 0;
  }
  function loadBtn(deck: "A" | "B", e: TrackEntry) {
    const b = h(
      "button",
      { class: "btn lb-load-btn", type: "button", "data-deck": deck, "aria-label": t("lib.loadTo", { deck, title: e.title }) },
      deck,
    );
    b.addEventListener("click", (ev) => {
      ev.stopPropagation();
      void app.loadInto(deck === "A" ? app.A : app.B, e);
    });
    return b;
  }
  /** progress ticks change one cell per row, not the whole table */
  function updateStatus() {
    for (const tr of Array.from(tbody.querySelectorAll<HTMLElement>("tr"))) {
      const e = entryOf(tr.dataset.id ?? null);
      if (!e) continue;
      const g = gridCell(e);
      const cellEl = tr.querySelector<HTMLElement>('[data-col="grid"]')!;
      if (cellEl.textContent !== g.text) cellEl.textContent = g.text;
      if (cellEl.dataset.state !== g.state) cellEl.dataset.state = g.state;
      // the key arrives with the beats (a queue job finishes without a re-render)
      const kd = tr.querySelector<HTMLElement>('[data-col="key"]');
      if (kd) {
        const nodes = keyCell(app, e.id, trackInfo(app, e).key);
        const sig = nodes.map((n) => (n as HTMLElement).outerHTML).join("");
        if (kd.dataset.sig !== sig) {
          kd.replaceChildren(...nodes);
          kd.dataset.sig = sig;
        }
      }
      // so do the tags
      const td = tr.querySelector<HTMLElement>('[data-col="tags"]');
      if (td) {
        const tags = rowTags(e);
        const sig = tags.map((x) => x.id).join(",");
        if (td.dataset.sig !== sig) {
          td.replaceChildren(...(tags.length ? tagChips(e) : [h("span", { class: "muted" }, "—")]));
          td.dataset.sig = sig;
        }
      }
    }
    renderTags();
    renderDetailStatus();
    updateToolbar();
  }
  function updateToolbar() {
    const q = app.queue.value;
    queueText.textContent = q.running
      ? t("lib.queue.running", { title: q.running, waiting: q.waiting })
      : q.waiting
        ? t("lib.queue.waiting", { n: q.waiting })
        : "";
    const todo = app.library.value.filter((e) => !L.analysed(e)).length;
    analyseBtn.textContent = t("lib.analyseAll", { n: todo });
    analyseBtn.hidden = todo === 0;
  }

  // ---------- right: the selected track
  const detail = h("aside", { class: "lb-detail", "aria-label": t("lib.detail") });
  let statusLine: HTMLElement | null = null;
  function renderDetailStatus() {
    const e = entryOf(app.selected.value);
    if (!statusLine || !e) return;
    const s = rowStatus(app, e);
    const info = trackInfo(app, e);
    statusLine.textContent =
      s.kind === "ready" && info.conf
        ? `${info.bpm!.toFixed(2)} BPM · ${t(`deck.grid.${info.conf}`)}`
        : s.kind === "failed"
          ? t("deck.analysisFailed", { reason: s.message })
          : statusText(s);
  }
  function renderDetail() {
    statusLine = null;
    const e = entryOf(app.selected.value);
    if (!e) {
      detail.replaceChildren(h("p", { class: "lb-empty" }, t("lib.detail.none")));
      return;
    }
    const deckId = L.deckOf(e);
    const detailTags = trackInfo(app, e).tags.slice(0, 6);
    const title = h("input", { class: "lb-input", type: "text", value: e.title, "aria-label": t("lib.field.title"), "data-role": "edit-title" });
    const artist = h("input", { class: "lb-input", type: "text", value: e.artist, "aria-label": t("lib.field.artist"), "data-role": "edit-artist" });
    const commit = () => {
      if (title.value.trim() !== e.title || artist.value.trim() !== e.artist) L.edit(e, { title: title.value, artist: artist.value });
    };
    for (const input of [title, artist]) {
      input.addEventListener("change", commit);
      input.addEventListener("keydown", (ev) => {
        ev.stopPropagation();
        if (ev.key === "Enter") input.blur();
      });
    }
    statusLine = h("div", { class: "lb-status", "data-role": "analysis-status" });
    const s0 = rowStatus(app, e);
    const analyseOne = h(
      "button",
      { class: "btn", type: "button", "data-action": "analyse-one" },
      t(s0.kind === "failed" ? "lib.analyse.retry" : "lib.analyse"),
    );
    analyseOne.hidden = s0.kind === "ready" || s0.kind === "queued" || s0.kind === "analyzing";
    analyseOne.addEventListener("click", () => L.enqueue([e]));

    // saved per-track state (what the next load restores)
    const fix = e.fix;
    const fixParts: string[] = [];
    if (fix?.scale && fix.scale !== 1) fixParts.push(fix.scale === 2 ? "×2" : "÷2");
    if (fix?.nudge) fixParts.push(t("lib.fix.nudge", { ms: `${fix.nudge >= 0 ? "+" : ""}${Math.round(fix.nudge * 1000)}` }));
    if (fix && fix.barOffset !== null && fix.barOffset !== undefined) fixParts.push(t("lib.fix.bar"));
    const cues = (e.hotcues ?? []).map((c, i) => (c === null || c === undefined ? null : `${i + 1} · ${fmtTime(c)}`)).filter((x): x is string => !!x);
    const reset = h("button", { class: "btn", type: "button", "data-action": "reset-fixes" }, t("lib.fix.reset"));
    reset.disabled = !!deckId || (!fixParts.length && !cues.length);
    reset.addEventListener("click", () => L.resetFixes(e));

    const crateBoxes = L.crates.value.map((c) => {
      const box = h("input", { type: "checkbox", "data-crate": c.id });
      box.checked = e.crates.includes(c.id);
      box.addEventListener("change", () => L.setCrate(e, c.id, box.checked));
      return h("label", { class: "lb-check" }, box, c.name);
    });

    const loadA = h("button", { class: "btn lb-load-btn", type: "button", "data-deck": "A" }, t("lib.loadShort", { deck: "A" }));
    const loadB = h("button", { class: "btn lb-load-btn", type: "button", "data-deck": "B" }, t("lib.loadShort", { deck: "B" }));
    loadA.addEventListener("click", () => void app.loadInto(app.A, e));
    loadB.addEventListener("click", () => void app.loadInto(app.B, e));

    const kids: (Node | null)[] = [
      h("div", { class: "lb-title" }, t("lib.detail")),
      deckId ? h("p", { class: "lb-deck-note", "data-deck": deckId }, t("lib.onDeck", { deck: deckId })) : null,
      h("label", { class: "lb-field" }, h("span", {}, t("lib.field.title")), title),
      h("label", { class: "lb-field" }, h("span", {}, t("lib.field.artist")), artist),
      h("div", { class: "lb-block" }, h("div", { class: "lb-sub" }, t("lib.analysis")), statusLine, analyseOne),
      h(
        "div",
        { class: "lb-block", "data-role": "tags" },
        h("div", { class: "lb-sub" }, t("lib.tags")),
        h(
          "p",
          { class: "lb-line" },
          detailTags.length
            ? detailTags.map((tag) => `${tagName(tag)} ${Math.round(tag.score * 100)}%`).join(" · ")
            : t(settings.tagAnalysis.value ? "lib.tags.detailNone" : "lib.tags.off"),
        ),
      ),
      h(
        "div",
        { class: "lb-block" },
        h("div", { class: "lb-sub" }, t("lib.saved")),
        h(
          "p",
          { class: "lb-line", "data-role": "saved-grid" },
          `${t("lib.saved.gridLabel")}: ${fixParts.length ? fixParts.join(", ") : t("lib.saved.none")}`,
        ),
        h(
          "p",
          { class: "lb-line", "data-role": "saved-cues" },
          `${t("lib.saved.cuesLabel")}: ${cues.length ? cues.join(" · ") : t("lib.saved.none")}`,
        ),
        h("div", { class: "lb-row" }, reset),
        deckId ? h("p", { class: "lb-note" }, t("lib.fix.onDeck", { deck: deckId })) : null,
      ),
      L.crates.value.length
        ? h("div", { class: "lb-block" }, h("div", { class: "lb-sub" }, t("lib.crates")), ...crateBoxes)
        : h("p", { class: "lb-note" }, t("lib.noCrates")),
      e.credit
        ? h(
            "div",
            { class: "lb-block", "data-role": "credit" },
            h("div", { class: "lb-sub" }, t("lib.credit")),
            h("p", { class: "lb-line" }, e.credit.license),
            e.credit.source.startsWith("http")
              ? h("a", { href: e.credit.source, target: "_blank", rel: "noreferrer noopener" }, e.credit.source)
              : null,
          )
        : null,
      h("div", { class: "lb-row" }, loadA, loadB),
      deleteBlock(e),
    ];
    detail.replaceChildren(...kids.filter((k): k is Node => !!k));
    renderDetailStatus();
  }
  function deleteBlock(e: TrackEntry): Node {
    const c = confirm.value;
    if (c?.kind === "track" && c.plan.entry === e) {
      const p = c.plan;
      const parts: string[] = [];
      if (!p.demo) parts.push(t("lib.delete.file", { size: formatBytes(p.fileBytes) }));
      if (p.analysed) parts.push(t("lib.delete.analysis"));
      if (p.hotCues) parts.push(t("lib.delete.cues", { n: p.hotCues }));
      if (p.gridFix) parts.push(t("lib.delete.fix"));
      if (p.crates) parts.push(t("lib.delete.crates", { n: p.crates }));
      const what = parts.join(t("lib.list.sep"));
      const yes = h("button", { class: "btn danger", type: "button", "data-action": "delete-confirm" }, t("lib.delete.confirm"));
      const no = h("button", { class: "btn", type: "button" }, t("lib.cancel"));
      const box = h(
        "div",
        { class: "lb-confirm", "data-role": "delete-ask" },
        h("p", {}, t(p.demo ? (parts.length ? "lib.delete.askDemo" : "lib.delete.askDemoPlain") : "lib.delete.ask", { title: e.title, what })),
        h("div", { class: "lb-row" }, yes, no),
      );
      yes.addEventListener("click", () =>
        dismiss(box, async () => {
          confirm.value = null;
          await L.deleteTrack(e);
        }),
      );
      no.addEventListener("click", () => dismiss(box, () => (confirm.value = null)));
      return box;
    }
    const del = h("button", { class: "btn danger-outline", type: "button", "data-action": "delete" }, t("lib.delete"));
    del.addEventListener("click", () => {
      const plan = L.plan(e);
      if (plan.onDeck) {
        refusal = t("lib.delete.onDeck", { title: e.title, deck: plan.onDeck });
        app.notifyText(refusal);
        renderDetail();
        return;
      }
      refusal = "";
      confirm.value = { kind: "track", plan };
    });
    const on = L.deckOf(e);
    return h(
      "div",
      { class: "lb-block" },
      h("div", { class: "lb-row" }, del),
      on && refusal ? h("p", { class: "lb-refusal", role: "alert" }, refusal) : null,
    );
  }

  // ---------- wiring
  const all = () => {
    renderCrates();
    renderTags();
    renderCredits();
    renderTable();
    renderDetail();
    updateToolbar();
    void renderStorage();
  };
  root.append(h("div", { class: "lb", "data-route": "library" }, left, middle, detail));
  all();
  scope.sub(app.library, all, false);
  scope.sub(L.crates, all, false);
  scope.sub(app.history.rows, all, false);
  scope.sub(
    crateSel,
    () =>
      swap("crate", () => {
        confirm.value = null;
        crateForm.value = null;
        renderCrates();
        renderTags();
        renderTable();
      }),
    false,
  );
  scope.sub(query, renderTable, false);
  scope.sub(
    tagSel,
    () => {
      renderTags();
      renderTable();
    },
    false,
  );
  scope.sub(settings.tagAnalysis, renderTags, false);
  scope.sub(sortSetting, renderTable, false);
  scope.sub(
    confirm,
    () => {
      refusal = "";
      renderCrates();
      renderDetail();
      void renderStorage();
    },
    false,
  );
  scope.sub(crateForm, renderCrates, false);
  scope.sub(L.status, updateStatus, false);
  scope.sub(settings.tagAnalysis, renderDetail, false);
  scope.sub(app.queue, updateToolbar, false);
  scope.sub(
    app.selected,
    () => {
      refusal = "";
      if (confirm.value?.kind === "track") confirm.value = null;
      tbody.querySelectorAll("tr").forEach((r) => r.setAttribute("aria-selected", String((r as HTMLElement).dataset.id === app.selected.value)));
      renderDetail();
    },
    false,
  );
  for (const c of app.decks) {
    scope.sub(c.track, () => (renderTable(), renderDetail()), false);
    scope.sub(c.effectiveKey, renderTable, false);
    scope.sub(c.analysis, updateStatus, false);
  }
  return () => scope.dispose();
}
