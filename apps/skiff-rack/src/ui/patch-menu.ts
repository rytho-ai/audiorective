import type { PatchStore } from "../patch/patch";
import type { PatchFiles } from "../patch/files";
import { FACTORY } from "../patch/factory";
import type { RackView } from "./rack";
import { closePop, openPop } from "./menus";

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
const CARET = `<svg viewBox="0 0 14 14" style="width:10px;height:10px"><path d="M2 4.5h10L7 10.5z"/></svg>`;

const ago = (t: number) => {
  const s = Math.max(0, Math.round((Date.now() - t) / 1000));
  return s < 60
    ? `${s} s ago`
    : s < 3600
      ? `${Math.round(s / 60)} min ago`
      : s < 86400
        ? `${Math.round(s / 3600)} h ago`
        : `${Math.round(s / 86400)} d ago`;
};

/**
 * The patch name, the "edited" tag, Undo and Redo of App.dc.html and the patch menu of AppCables.dc.html (opened from the name), plus the keys:
 * Ctrl Z undo, Ctrl Shift Z (or Ctrl Y) redo, Ctrl S save, Ctrl Shift S save as, Ctrl O open, Ctrl N new.
 * The design shows the menu's first level only; Open, Factory patches and Save as swap the menu's body (same `.pop`, `.mi` and `.field` parts).
 */
export function mountPatchMenu(bar: HTMLElement, store: PatchStore, files: PatchFiles, view: RackView) {
  const btn = bar.querySelector<HTMLElement>("#tb-patch")!;
  const nameEl = bar.querySelector<HTMLElement>("#tb-name")!;
  const edited = bar.querySelector<HTMLElement>("#tb-edited")!;
  const undoBtn = bar.querySelector<HTMLElement>("#tb-undo")!;
  const redoBtn = bar.querySelector<HTMLElement>("#tb-redo")!;
  const h = store.history;

  /* ---------- name, edited, undo, redo ---------- */
  const paint = () => {
    nameEl.textContent = store.patch.name;
    edited.innerHTML = files.edited ? "edited" : "&nbsp;";
    document.title = `${files.edited ? "* " : ""}${store.patch.name} · RACK`;
    for (const [el, can, label, word] of [
      [undoBtn, h.canUndo, h.undoLabel, "Undo"],
      [redoBtn, h.canRedo, h.redoLabel, "Redo"],
    ] as const) {
      el.classList.toggle("mute", !can);
      el.setAttribute("aria-disabled", String(!can));
      el.style.cursor = can ? "pointer" : "default";
      el.title = can ? `${word}: ${label} (${word === "Undo" ? "Ctrl Z" : "Ctrl Shift Z"})` : `Nothing to ${word.toLowerCase()}`;
    }
  };
  files.onChange(paint);
  store.subscribe((cmd) => cmd.type === "setName" && paint());
  paint();

  const undo = () => {
    const what = h.undo();
    if (what) view.say(`Undid: ${what}.`, 2500);
  };
  const redo = () => {
    const what = h.redo();
    if (what) view.say(`Redid: ${what}.`, 2500);
  };
  undoBtn.addEventListener("click", undo);
  redoBtn.addEventListener("click", redo);
  for (const [el, fn] of [
    [undoBtn, undo],
    [redoBtn, redo],
  ] as const)
    el.addEventListener("keydown", (e) => (e.key === " " || e.key === "Enter") && (e.preventDefault(), e.stopPropagation(), fn()));

  /* ---------- the menu ---------- */
  let body: HTMLElement | null = null;
  let tick = 0;
  const close = () => closePop();
  const place = () => {
    const r = btn.getBoundingClientRect();
    return { x: r.left, y: r.bottom + 6 };
  };
  const show = (render: (m: HTMLElement) => void, width = 262) => {
    if (!body) {
      body = document.createElement("div");
      body.id = "patch-menu";
      openPop(body, place(), () => {
        body = null;
        clearInterval(tick);
        btn.setAttribute("aria-expanded", "false");
      });
      btn.setAttribute("aria-expanded", "true");
    }
    body.style.width = `${width}px`;
    body.replaceChildren();
    render(body);
  };
  const row = (label: string, o: { kbd?: string; act: string; mute?: boolean; on?: boolean; id?: string }) =>
    `<div class="mi${o.mute ? " mute" : ""}${o.on ? " on" : ""}" data-act="${o.act}" role="menuitem"${o.mute ? ' aria-disabled="true"' : ""}${o.id ? ` data-id="${o.id}"` : ""} style="cursor: ${o.mute ? "default" : "pointer"};"><span>${label}</span>${o.kbd ? `<span class="kbd">${o.kbd}</span>` : ""}</div>`;

  const main = (m: HTMLElement) => {
    const saved = files.currentId !== null;
    m.innerHTML = [
      row("New patch", { kbd: "Ctrl N", act: "new" }),
      row("Open&hellip;", { kbd: "Ctrl O", act: "open" }),
      row("Save", { kbd: "Ctrl S", act: "save" }),
      row("Save as&hellip;", { kbd: "Ctrl Shift S", act: "saveas" }),
      row("Revert to saved", { act: "revert", mute: !saved || !files.edited }),
      `<div class="rule"></div>`,
      row("Export patch file", { act: "export" }),
      row("Import patch file", { act: "import" }),
      `<div class="rule"></div>`,
      row("Factory patches", { kbd: String(FACTORY.length), act: "factory" }),
      row("Use this patch as the template", { act: "template" }),
      files.hasUserTemplate ? row("Built-in template again", { act: "untemplate" }) : "",
      row("Clear all cables", { act: "clear", mute: !store.patch.cables.length }),
      `<div class="rule"></div>`,
      `<div class="mi" style="font-weight: 500; cursor: default;"><span class="mute" id="pm-auto"></span></div>`,
    ].join("");
    const auto = m.querySelector<HTMLElement>("#pm-auto")!;
    const paintAuto = () =>
      (auto.textContent = files.storageError
        ? "Not stored: the browser refused"
        : files.autosavedAt
          ? `Autosaved ${ago(files.autosavedAt)} in this browser`
          : "Autosave starts with your first change");
    paintAuto();
    clearInterval(tick);
    tick = window.setInterval(paintAuto, 1000);
  };

  const list = (m: HTMLElement, title: string, items: { id: string; name: string; sub: string }[], act: string, empty: string, del = false) => {
    m.innerHTML = `
      <div style="padding: 6px 6px 8px; display: flex; align-items: center; justify-content: space-between;"><span class="cap2">${title}</span><span class="kbd" data-act="back" style="cursor: pointer;">Back</span></div>
      <div class="rule"></div>
      ${
        items.length
          ? items
              .map(
                (it) =>
                  `<div class="mi" data-act="${act}" data-id="${it.id}" role="menuitem" style="cursor: pointer;"><span style="display: flex; flex-direction: column; gap: 1px;"><span>${esc(it.name)}</span><span class="mute" style="font-weight: 500; font-size: 11.5px;">${esc(it.sub)}</span></span>${del ? `<span class="kbd" data-act="delete" data-id="${it.id}" title="Delete this saved patch" style="padding: 2px 4px;">Delete</span>` : ""}</div>`,
              )
              .join("")
          : `<div class="mi" style="font-weight: 500; cursor: default;"><span class="mute">${empty}</span></div>`
      }`;
  };
  const openList = (m: HTMLElement) =>
    list(
      m,
      "Open from this browser",
      files.list().map((e) => ({ id: e.id, name: e.name, sub: `saved ${ago(e.savedAt)}` })),
      "open-id",
      "No patch is saved in this browser yet. Use Save.",
      true,
    );
  const factoryList = (m: HTMLElement) =>
    list(
      m,
      "Factory patches",
      FACTORY.map((f) => ({ id: f.id, name: f.name, sub: f.blurb })),
      "factory-id",
      "",
    );
  const saveAs = (m: HTMLElement) => {
    m.innerHTML = `
      <div style="padding: 6px 6px 8px; display: flex; flex-direction: column; gap: 7px;">
        <span class="cap2">Save as</span>
        <div class="field focus"><input id="pm-name" type="text" autocomplete="off" spellcheck="false" aria-label="Patch name" style="flex: 1; min-width: 0; border: 0; outline: 0; background: transparent; font: inherit; color: inherit;" /></div>
        <span class="mute" style="font-size: 12px; font-weight: 500; line-height: 1.35;">A name in this browser. Enter saves, Esc cancels.</span>
      </div>`;
    const input = m.querySelector<HTMLInputElement>("#pm-name")!;
    input.value = store.patch.name === "Untitled" ? "" : store.patch.name;
    input.focus();
    input.select();
    input.addEventListener("keydown", (e) => {
      e.stopPropagation();
      if (e.key === "Enter") {
        e.preventDefault();
        files.saveAs(input.value);
        close();
      }
    });
  };

  const doSave = () => {
    const r = files.save();
    if (r === "needs-name") show(saveAs, 262);
  };
  const doAction = (act: string, id?: string) => {
    switch (act) {
      case "new":
        files.newPatch();
        return close();
      case "open":
        return show(openList, 290);
      case "save":
        if (files.currentId === null) return show(saveAs, 262);
        files.save();
        return close();
      case "saveas":
        return show(saveAs, 262);
      case "revert":
        if (files.currentId !== null && files.edited) {
          files.revert();
          close();
        }
        return;
      case "export":
        files.exportFile();
        return close();
      case "import":
        close();
        return files.pickFile();
      case "factory":
        return show(factoryList, 330);
      case "template":
        files.saveAsTemplate();
        return close();
      case "untemplate":
        files.resetTemplate();
        return close();
      case "clear":
        if (store.patch.cables.length) {
          const n = store.patch.cables.length;
          store.dispatch({ type: "clearCables" });
          view.say(`All ${n} cables removed.`);
          close();
        }
        return;
      case "open-id":
        if (id && files.open(id)) close();
        return;
      case "factory-id":
        if (id) files.openFactory(id);
        return close();
      case "delete":
        if (id) {
          files.remove(id);
          show(openList, 290);
        }
        return;
      case "back":
        return show(main);
    }
  };

  const toggle = () => {
    if (body) return close();
    show(main);
  };
  btn.addEventListener("click", (e) => {
    e.stopPropagation();
    toggle();
  });
  btn.addEventListener("keydown", (e) => (e.key === " " || e.key === "Enter") && (e.preventDefault(), e.stopPropagation(), toggle()));
  document.addEventListener("click", (e) => {
    if (!body || !body.contains(e.target as Node)) return;
    const el = (e.target as HTMLElement).closest<HTMLElement>("[data-act]");
    if (!el || el.getAttribute("aria-disabled") === "true") return;
    e.stopPropagation();
    doAction(el.dataset.act!, el.dataset.id);
  });

  /* ---------- keys ---------- */
  document.addEventListener("keydown", (e) => {
    const t = e.target as HTMLElement | null;
    if (t?.closest?.("input, textarea, select, [contenteditable]")) return; // a text field keeps its own undo
    const mod = e.ctrlKey || e.metaKey;
    if (!mod || e.altKey) return;
    const k = e.key.toLowerCase();
    if (k === "z") {
      e.preventDefault();
      e.shiftKey ? redo() : undo();
    } else if (k === "y" && !e.shiftKey) {
      e.preventDefault();
      redo();
    } else if (k === "s") {
      e.preventDefault();
      e.shiftKey ? show(saveAs, 262) : doSave();
    } else if (k === "o" && !e.shiftKey) {
      e.preventDefault();
      show(openList, 290);
    } else if (k === "n" && !e.shiftKey) {
      // the browser may keep Ctrl N for a new window; where it lets the page have it, this is New
      e.preventDefault();
      files.newPatch();
    }
  });
  void CARET;
}
