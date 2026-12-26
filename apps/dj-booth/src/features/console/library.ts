// Console library pane: crates and a compact track table with search, drag to a deck and A / B load buttons. The Library route (P1c)
// manages everything; this pane is the part Perform keeps. It reads `app.library`, so it follows whatever the library feature stores.
import type { App } from "../../core/app";
import { trackDraggable } from "../../core/dnd";
import { t } from "../../i18n";
import type { Scope } from "../../core/scope";
import type { TrackEntry } from "../../state/tracks";
import { fmtTime, h } from "../../ui/dom";
import { keyCell } from "../../ui/key";
import { playedMark } from "../../ui/played";
import { lib, rowStatus, tagChip, trackInfo } from "../library/api";
import { folderOfPick } from "../library/folders";
import { urlImportControl } from "../library/url-import";
import { statusText } from "../library/route";
import { ROW_TAGS } from "../../engine/tags";

interface Crate {
  id: string;
  label: string;
  match: (e: TrackEntry) => boolean;
}

/** BPM and grid status of a track the analyser has seen (the library's cache, saved x2 / ÷2 applied), or null */
function known(app: App, e: TrackEntry) {
  const i = trackInfo(app, e);
  return i.bpm && i.conf ? { bpm: i.bpm, conf: i.conf } : null;
}
/** the TAGS cell: the best few tags of a track the analyser has seen, as the Library screen shows them; "—" before that, or when there are none */
function tagsCell(app: App, e: TrackEntry): Node[] {
  const tags = trackInfo(app, e).tags.slice(0, ROW_TAGS);
  return tags.length ? tags.map(tagChip) : [h("span", { class: "muted" }, "—")];
}
/** what the GRID column says: the grid word once analysed, otherwise the queue or analysis state ("analyzing 42%") */
function gridText(app: App, e: TrackEntry) {
  const k = known(app, e);
  return k ? { text: t(`deck.grid.${k.conf}`), state: k.conf as string } : { text: statusText(rowStatus(app, e)), state: rowStatus(app, e).kind };
}

export function mountLibraryPane(scope: Scope, app: App) {
  /** track id -> when it was played in this set; refreshed on every render (History crate, played mark) */
  let played = app.history.playedInSet();
  const crates: Crate[] = [
    { id: "all", label: t("lib.crate.all"), match: () => true },
    { id: "recent", label: t("lib.crate.recent"), match: (e) => Date.now() - e.added < 86_400_000 },
    { id: "history", label: t("lib.crate.history"), match: (e) => played.has(e.id) },
    { id: "album", label: t("lib.crate.album"), match: (e) => e.crates.includes("album") },
    { id: "demo", label: t("lib.crate.demo"), match: (e) => e.crates.includes("demo") },
    { id: "test", label: t("lib.crate.test"), match: (e) => e.crates.includes("test") },
  ];
  /** the user's crates (made in the Library screen) follow the built-in ones */
  const allCrates = (): Crate[] => [
    ...crates,
    ...lib().crates.value.map((c) => ({ id: c.id, label: c.name, match: (e: TrackEntry) => e.crates.includes(c.id) })),
  ];
  let crate = crates[0]!;
  let query = "";
  const crateList = h("nav", { class: "crates", "aria-label": t("lib.crates") });
  const search = h("input", { class: "search", type: "search", placeholder: t("lib.search"), "aria-label": t("lib.search"), "data-role": "search" });
  const picker = h("input", { type: "file", multiple: true, accept: "audio/*", hidden: true });
  const folderPicker = h("input", { type: "file", multiple: true, hidden: true });
  folderPicker.setAttribute("webkitdirectory", "");
  const importBtn = h("button", { class: "btn", type: "button" }, t("lib.import"));
  const folderBtn = h("button", { class: "btn", type: "button" }, t("lib.importFolder"));
  const manageBtn = h("button", { class: "btn", type: "button", "data-action": "open-library" }, t("route.library"));
  const fromUrl = urlImportControl(scope, app);
  const count = h("span", { class: "lib-count" });
  const tbody = h("tbody");
  const foot = h("div", { class: "lib-foot" });
  const table = h(
    "table",
    { class: "tracks" },
    h(
      "thead",
      {},
      h(
        "tr",
        {},
        ...[
          "#",
          t("lib.col.song"),
          t("lib.col.artist"),
          "BPM",
          "KEY",
          t("lib.col.tags"),
          t("lib.col.grid"),
          t("lib.col.length"),
          t("lib.col.added"),
          t("lib.col.load"),
        ].map((c) => h("th", {}, c)),
      ),
    ),
    tbody,
  );
  const empty = h("p", { class: "lib-empty", hidden: true }, t("lib.empty"));
  const tools = h(
    "div",
    { class: "lib-tools" },
    importBtn,
    folderBtn,
    fromUrl.button,
    picker,
    folderPicker,
    count,
    h("span", { class: "spacer" }),
    manageBtn,
    h("label", { class: "search-wrap" }, search),
  );
  const main = h("div", { class: "lib-main" }, tools, fromUrl.form, h("div", { class: "table-wrap" }, table, empty), foot);
  scope.on(importBtn, "click", () => {
    // cleared before opening, not after reading: a File from the input stays readable until the next pick
    picker.value = "";
    picker.click();
  });
  scope.on(folderBtn, "click", () => {
    folderPicker.value = "";
    folderPicker.click();
  });
  scope.on(folderPicker, "change", () => {
    const files = Array.from(folderPicker.files ?? []);
    void lib().importFiles(files, folderOfPick(files));
  });
  scope.on(manageBtn, "click", () => (app.route.value = "library"));
  scope.on(picker, "change", () => {
    void app.addFiles(Array.from(picker.files ?? []), null);
  });
  scope.on(search, "input", () => {
    query = search.value.trim().toLowerCase();
    render();
  });

  const visible = () => {
    const rows = app.library.value.filter((e) => crate.match(e) && (!query || `${e.title} ${e.artist}`.toLowerCase().includes(query)));
    // the History crate lists the set in play order
    return crate.id === "history" ? rows.sort((a, b) => played.get(a.id)! - played.get(b.id)!) : rows;
  };
  app.browseList = visible;
  scope.add(() => (app.browseList = () => app.library.value));

  const day = (ms: number) => {
    const d = Math.floor((Date.now() - ms) / 86_400_000);
    return d <= 0 ? t("lib.today") : d === 1 ? t("lib.yesterday") : t("lib.daysAgo", { n: d });
  };
  const loadBtn = (deck: "A" | "B", e: TrackEntry) => {
    const b = h(
      "button",
      {
        class: "btn load-btn",
        type: "button",
        "data-deck": deck,
        "data-cmd": `library.load.${deck}`,
        "aria-label": t("lib.loadTo", { deck, title: e.title }),
      },
      deck,
    );
    b.addEventListener("click", (ev) => {
      ev.stopPropagation();
      void app.loadInto(deck === "A" ? app.A : app.B, e);
    });
    return b;
  };
  function render() {
    played = app.history.playedInSet();
    crateList.replaceChildren(
      h("div", { class: "crate-actions" }, h("span", { class: "tiny" }, t("lib.crates"))),
      ...allCrates().map((c) => {
        const b = h(
          "button",
          { class: "crate", type: "button", "aria-current": String(c === crate), "data-crate": c.id },
          c.label,
          h("span", { class: "crate-n" }, String(app.library.value.filter(c.match).length)),
        );
        b.addEventListener("click", () => {
          crate = c;
          render();
        });
        return b;
      }),
    );
    const rows = visible();
    tbody.replaceChildren(
      ...rows.map((e, i) => {
        const k = known(app, e);
        const onA = app.A.track.value?.id === e.id;
        const onB = app.B.track.value?.id === e.id;
        const tr = h(
          "tr",
          { class: "track", "data-id": e.id, "aria-selected": String(app.selected.value === e.id), "data-deck": onA ? "A" : onB ? "B" : undefined },
          h("td", { class: "mono muted" }, String(i + 1)),
          h("td", { class: "song" }, playedMark(played.get(e.id)), e.title),
          h("td", { class: "artist" }, e.artist),
          h("td", { class: "mono" }, k ? k.bpm.toFixed(2) : "—"),
          h("td", { class: "key-col", "data-col": "key" }, ...keyCell(app, e.id, trackInfo(app, e).key)),
          h("td", { class: "tags-col", "data-col": "tags" }, ...tagsCell(app, e)),
          h("td", { class: "grid-col", "data-col": "grid", "data-state": gridText(app, e).state }, gridText(app, e).text),
          h("td", { class: "mono artist" }, e.duration ? fmtTime(e.duration, false) : "—"),
          h("td", { class: "muted" }, day(e.added)),
          h("td", { class: "load-cell" }, loadBtn("A", e), loadBtn("B", e)),
        );
        tr.addEventListener("click", () => (app.selected.value = e.id));
        tr.addEventListener("dblclick", () => void app.loadInto([app.A, app.B].find((c) => !c.deck.cells.playing.value) ?? app.A, e));
        trackDraggable(scope, tr, () => e);
        return tr;
      }),
    );
    empty.hidden = rows.length > 0;
    const total = app.library.value.length;
    count.textContent = t("lib.count", { n: rows.length, total });
    foot.textContent = t("lib.foot", { n: total });
  }
  scope.sub(app.library, render);
  scope.sub(app.history.rows, render, false);
  scope.sub(lib().crates, render, false);
  // analysis progress changes one cell per row: do not rebuild the table (a drag in progress would be lost)
  const updateGrid = () => {
    for (const tr of Array.from(tbody.querySelectorAll<HTMLElement>("tr"))) {
      const e = app.library.value.find((x) => x.id === tr.dataset.id);
      const td = tr.querySelector<HTMLElement>('[data-col="grid"]');
      if (!e || !td) continue;
      const g = gridText(app, e);
      if (td.textContent !== g.text) td.textContent = g.text;
      td.dataset.state = g.state;
      // so do the tags
      const tg = tr.querySelector<HTMLElement>('[data-col="tags"]');
      if (tg) {
        const nodes = tagsCell(app, e);
        const sig = nodes.map((n) => (n as HTMLElement).outerHTML).join("");
        if (tg.dataset.sig !== sig) {
          tg.replaceChildren(...nodes);
          tg.dataset.sig = sig;
        }
      }
      // the key arrives with the beats (a queue job finishes without a re-render); the marks follow the decks
      const kd = tr.querySelector<HTMLElement>('[data-col="key"]');
      if (kd) {
        const nodes = keyCell(app, e.id, trackInfo(app, e).key);
        const sig = nodes.map((n) => (n as HTMLElement).outerHTML).join("");
        if (kd.dataset.sig !== sig) {
          kd.replaceChildren(...nodes);
          kd.dataset.sig = sig;
        }
      }
    }
  };
  scope.sub(lib().status, updateGrid, false);
  for (const c of app.decks) scope.sub(c.analysis, updateGrid, false);
  scope.sub(
    app.selected,
    () => tbody.querySelectorAll("tr").forEach((r) => r.setAttribute("aria-selected", String((r as HTMLElement).dataset.id === app.selected.value))),
    false,
  );
  // loaded-deck marks and newly analysed BPMs: refresh when a deck's track or grid changes
  for (const c of app.decks) {
    scope.sub(c.track, render, false);
    scope.sub(c.baseGrid, render, false);
    scope.sub(c.key, render, false);
  }
  return h("section", { class: "library", "aria-label": t("lib.title") }, crateList, main);
}
