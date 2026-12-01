/** File / history / export / help integration. Inserts its controls into the transport bar and registers the commands. */
import { effect } from "@audiorective/core";
import type { App } from "../app";
import { h, disposer } from "../dom";
import { openExport } from "./export";
import { openShareNotes } from "./share-notes";
import { openBackup } from "./backup";
import { createFileIo, type FileIo } from "./files";
import { openHelp, prettyShortcut } from "./help";
import { mountHistory } from "./history";
import { openPopover } from "./toast";
import { setBlobOpener } from "./blob-opener";
import { settings } from "../settings";
import { locale, onLanguageApplied, t } from "../i18n";
import "./io.css";

export { toast, confirmDialog } from "./toast";

let activeIo: FileIo | null = null;
/** The running file service (for 設定 > 檔案). */
export const currentFileIo = (): FileIo | null => activeIo;

export function mountIo(app: App): { io: FileIo; dispose: () => void } {
  const d = disposer();
  const io = createFileIo(app);
  activeIo = io;
  d.add(() => {
    activeIo = null;
    io.dispose();
  });
  setBlobOpener({ openBlob: (f, n) => io.openBlob(f, n), dirty: () => io.dirty.value });
  d.add(() => setBlobOpener(null));

  const C = app.commands;
  // file.new / file.projects / file.saveAsProject / file.close need the start screen's dialogs: see start/start.ts
  C.register(
    "file.open",
    () => t("cmd.openFile"),
    () => io.openFile(),
  );
  C.register(
    "file.save",
    () => t("cmd.exportDaw"),
    () => io.save(),
  );
  C.register(
    "file.demo",
    () => t("cmd.demo"),
    () => void io.loadDemo(),
  );
  C.register(
    "export.open",
    () => t("cmd.export"),
    () => void openExport(app),
  );
  C.register(
    "share.open",
    () => t("cmd.shareNotes"),
    () => void openShareNotes(app),
  );
  C.register(
    "export.backup",
    () => t("cmd.exportBackup"),
    () => void openBackup(app),
  );
  C.register(
    "history.open",
    () => t("cmd.history"),
    () => history.openHistory(fileBtn),
  );
  C.register(
    "help.toggle",
    () => t("cmd.help"),
    () => openHelp(app),
  );
  C.bind("Mod+KeyS", "file.save");
  C.bind("Mod+Shift+KeyS", "file.saveAsProject");
  C.bind("Mod+KeyE", "export.open");
  C.bind("Shift+Slash", "help.toggle");
  C.bind("Mod+KeyO", "file.projects");
  C.bind("Mod+Shift+KeyO", "file.open");

  const history = mountHistory(app);
  d.add(history.dispose);

  // ---- 檔案 pill + menu
  const dot = h("span", { class: "dot", title: t("file.dotTip") });
  const fileBtn = h(
    "button",
    { class: "pill io-file", "data-role": "file-menu", "data-dirty": "false", onclick: () => openMenu() },
    t("file.menu"),
    dot,
  );
  const titleEl = h("button", { class: "proj-name", "data-role": "project-name", title: t("file.renameTip") }, "") as HTMLButtonElement;
  titleEl.addEventListener("click", () => renameInline());
  const subEl = h("span", { class: "s", "data-role": "autosave-status" }, "");
  const meta = h("div", { class: "io-meta" }, subEl);
  const group = h("div", { class: "io-group", "data-role": "io" }, fileBtn, titleEl, history.group);

  // the controls live inside the shell's transport bar and dock strip; the shell rebuilds those on a language change,
  // so they are put back (and relabelled) afterwards
  const place = () => {
    const bar = document.querySelector(".transport");
    const anchor = bar?.querySelector(".view-switch");
    if (anchor) anchor.after(group);
    else bar?.append(group);
    // the autosave status lives at the right end of the bottom strip, where there is room
    document.querySelector(".dock-tabs")?.append(meta);
    fileBtn.firstChild!.textContent = t("file.menu");
    dot.title = t("file.dotTip");
  };
  place();
  d.add(onLanguageApplied(place));
  d.add(() => group.remove());
  d.add(() => meta.remove());

  const hhmm = (ms: number) => new Date(ms).toLocaleTimeString(locale(), { hour: "2-digit", minute: "2-digit", hour12: false });
  d.add(
    effect(() => {
      const title = app.project.title || t("app.untitled");
      if (!titleEl.dataset.editing) titleEl.textContent = title;
      titleEl.title = t("file.titleTip", { title });
    }),
  );
  d.add(
    effect(() => {
      const at = io.autosavedAt.value;
      subEl.textContent = !io.currentId.value
        ? ""
        : !settings.autosaveOn.value
          ? io.dirty.value
            ? t("file.autosaveOff")
            : ""
          : at
            ? t("file.autosavedAt", { time: hhmm(at) })
            : io.dirty.value
              ? t("file.notAutosaved")
              : "";
      subEl.title = titleEl.textContent ?? "";
      fileBtn.dataset.dirty = String(io.dirty.value);
    }),
  );

  /** Click the project name in the top bar: it becomes an input; Enter / blur renames (one Undo step), Escape cancels. */
  function renameInline() {
    if (titleEl.dataset.editing) return;
    titleEl.dataset.editing = "1";
    const input = h("input", {
      class: "proj-name-input",
      "data-role": "project-name-input",
      value: app.project.title,
      maxlength: "80",
      "aria-label": t("file.projectNameLabel"),
    }) as HTMLInputElement;
    titleEl.replaceChildren(input);
    input.focus();
    input.select();
    let done = false;
    const finish = (commit: boolean) => {
      if (done) return;
      done = true;
      delete titleEl.dataset.editing;
      titleEl.textContent = app.project.title || t("app.untitled");
      if (commit) io.setTitle(input.value);
    };
    input.addEventListener("keydown", (e) => {
      e.stopPropagation(); // typing a name must not trigger shortcuts
      if (e.key === "Enter") finish(true);
      else if (e.key === "Escape") finish(false);
    });
    input.addEventListener("blur", () => finish(true));
    input.addEventListener("click", (e) => e.stopPropagation());
  }

  let closeMenu: (() => void) | null = null;
  function openMenu() {
    if (closeMenu) return closeMenu();
    const item = (label: string, id: string, shortcut?: string) =>
      h(
        "button",
        {
          class: "menu-item",
          "data-cmd": id,
          onclick: () => {
            closeMenu?.();
            C.run(id);
          },
        },
        h("span", {}, label),
        shortcut ? h("span", { class: "kbd" }, prettyShortcut(shortcut)) : null,
      );
    const content = h(
      "div",
      {},
      item(t("file.item.new"), "file.new"),
      item(t("file.item.open"), "file.projects", "Mod+KeyO"),
      item(t("file.item.saveAs"), "file.saveAsProject", "Mod+Shift+KeyS"),
      h("div", { class: "menu-sep" }),
      item(t("file.item.export"), "file.save", "Mod+KeyS"),
      item(t("file.item.openFile"), "file.open", "Mod+Shift+KeyO"),
      h("div", { class: "menu-sep" }),
      item(t("file.item.history"), "history.open"),
      item(t("file.item.bounce"), "export.open", "Mod+KeyE"),
      item(t("file.item.backup"), "export.backup"),
      item(t("file.item.share"), "share.open"),
      item(t("file.item.help"), "help.toggle", "Shift+Slash"),
      h("div", { class: "menu-sep" }),
      item(t("file.item.close"), "file.close"),
      h("div", { class: "menu-note", "data-role": "menu-status" }, ""),
    );
    const note = content.querySelector('[data-role="menu-status"]') as HTMLElement;
    const stop = effect(() => {
      const at = io.autosavedAt.value;
      note.textContent = [
        io.fileName.value ? t("file.note.file", { name: io.fileName.value }) : t("file.note.noFile"),
        at ? t("file.note.autosave", { time: hhmm(at) }) : "",
        io.dirty.value ? t("file.note.dirty") : t("file.note.clean"),
      ]
        .filter(Boolean)
        .join(t("file.note.sep"));
    });
    closeMenu = openPopover(fileBtn, content, () => {
      stop();
      closeMenu = null;
    });
  }
  d.add(() => closeMenu?.());

  return { io, dispose: () => d.run() };
}
