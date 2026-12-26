import { firstPlay } from "../../../first-play";
/**
 * The start screen: one grid of tiles. The first starts a blank project, then recipes (real projects with a ▶ preview) and the
 * stored projects (open / rename / duplicate / delete) are mixed, with chips to filter. Covers are drawn from the songs themselves.
 * It covers the whole window; the shell stays mounted underneath, holding an empty placeholder song until a project is chosen.
 * "browse" mode is the same screen opened from 檔案 > 開啟 over an open project.
 */
import { effect, untracked } from "@audiorective/core";
import type { App } from "../app";
import { h, disposer } from "../dom";
import type { FileIo } from "../io/files";
import { listProjects, type ProjectMeta } from "../io/storage";
import { coverEl } from "./cover";
import { createPreview } from "./preview";
import { RECIPES, recipeById, recipeCover, recipeSeconds, type RecipeId, type RecipeSpec } from "./recipes";
import { confirmDialog, openModal, toast } from "../io/toast";
import { animate, DUR } from "../motion";
import { language, onLanguageApplied, t } from "../i18n";
import "./start.css";

export type StartMode = "launch" | "browse";

export interface StartScreen {
  show(mode: StartMode): Promise<void>;
  hide(): void;
  isOpen(): boolean;
  /** `?project=` boot flag: demo | new | last | <project id>. Returns false when it did nothing (the start screen stays). */
  openFromFlag(flag: string): Promise<boolean>;
  dispose(): void;
}

const tr = t;
const trackCount = (n: number | null) => (n == null ? t("start.tracksUnknown") : t("start.tracks", { n }));
const pad2 = (n: number) => String(n).padStart(2, "0");
const hhmm = (t: number) => {
  const d = new Date(t);
  return `${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
};

/** Today 14:32 / Yesterday 14:32 / Nov 30, 2026 14:32 (zh: 今天 / 昨天 / 2026/11/30) */
export function formatModified(t: number, now = Date.now()): string {
  const day = (x: number) => {
    const d = new Date(x);
    return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  };
  const diff = Math.round((day(now) - day(t)) / 86_400_000);
  if (diff === 0) return tr("start.today", { time: hhmm(t) });
  if (diff === 1) return tr("start.yesterday", { time: hhmm(t) });
  const d = new Date(t);
  const date =
    language() === "en"
      ? d.toLocaleDateString("en-US", { year: "numeric", month: "short", day: "numeric" })
      : `${d.getFullYear()}/${d.getMonth() + 1}/${d.getDate()}`;
  return `${date} ${hhmm(t)}`;
}

export function formatLength(seconds: number | null): string {
  if (seconds == null) return "—";
  const s = Math.round(seconds);
  return `${Math.floor(s / 60)}:${pad2(s % 60)}`;
}

/** A small name dialog (new project, save as). Resolves with the entered name, or null on cancel. */
export function promptProject(opts: { title: string; value: string; okLabel: string }): Promise<{ name: string } | null> {
  return new Promise((resolve) => {
    let settled = false;
    const input = h("input", {
      class: "start-input",
      "data-role": "name-input",
      value: opts.value,
      maxlength: "80",
      "aria-label": t("start.projectName"),
    }) as HTMLInputElement;
    const finish = (ok: boolean) => {
      if (settled) return;
      settled = true;
      const name = input.value.trim() || opts.value;
      modal.close();
      resolve(ok ? { name } : null);
    };
    input.addEventListener("keydown", (e) => {
      e.stopPropagation();
      if (e.key === "Enter") finish(true);
    });
    const body = h(
      "div",
      { class: "start-prompt" },
      h("label", {}, t("start.projectName")),
      input,
      h(
        "div",
        { class: "modal-actions" },
        h("button", { class: "pill", "data-role": "prompt-cancel", text: t("start.cancel"), onclick: () => finish(false) }),
        h("button", { class: "pill on", "data-role": "prompt-ok", text: opts.okLabel, onclick: () => finish(true) }),
      ),
    );
    const modal = openModal(opts.title, body, { onClose: () => finish(false) });
    input.focus();
    input.select();
  });
}

type Filter = "all" | "recipe" | "recent";
const recipeName = (r: RecipeSpec) => (r.nameKey ? t(r.nameKey) : r.name);
const ICON_PLAY = '<svg viewBox="0 0 14 14" aria-hidden="true"><path d="M3 1.5v11l9-5.5z"/></svg>';
const ICON_STOP = '<svg viewBox="0 0 14 14" aria-hidden="true"><rect x="2.5" y="2.5" width="9" height="9" rx="1"/></svg>';
const mono = (text: string) => h("span", { class: "mono" }, text);
const sep = () => h("span", { class: "sep", "aria-hidden": "true" }, "·");

export function mountStart(app: App, io: FileIo): StartScreen {
  const d = disposer();
  let open = false;
  let mode: StartMode = "launch";
  let rows: ProjectMeta[] = [];
  let filter: Filter = "all";
  let menuId: string | null = null;
  let renamingId: string | null = null;
  let renameFocus = false;
  const preview = createPreview(app);
  d.add(() => preview.dispose());

  const root = h("div", { class: "start", "data-role": "start-screen", "data-mode": "launch", hidden: "" });
  document.body.append(root);
  d.add(() => root.remove());

  const play = '[data-role="play"]';
  const mute = '.arr-head [data-role="mute"]';
  const playing = () => document.querySelector(play)?.getAttribute("data-playing") === "true";
  const muted = () => document.querySelector(mute)?.classList.contains("on");
  const guide = firstPlay(
    "studio",
    "var(--guide-cue)",
    [
      { target: play, title: "Hear the mix", hint: "Press Play to start the demo. Listen for the drums.", done: playing },
      { target: mute, title: "Take out the drums", hint: "Press M on the first track to mute it. Listen to what’s left.", done: () => !!muted() },
      { target: mute, title: "Bring the beat back", hint: "Press M again to hear the drums return to the mix.", done: () => !muted() },
      {
        target: '[data-role="stop"]',
        title: "End the session",
        hint: "Press Stop. Try the same comparison with a different track.",
        done: () => !playing(),
      },
    ],
    true,
  );
  d.add(guide.dispose);

  const C = app.commands;
  const askNewProject = async () => {
    const r = await promptProject({ title: t("start.new.title"), value: t("app.untitled"), okLabel: t("start.new.ok") });
    if (r) preview.stop();
    if (r && (await io.newProject(r.name, "empty"))) hide();
  };
  C.register(
    "file.new",
    () => t("start.new.title"),
    async () => {
      await askNewProject();
    },
  );
  C.register(
    "file.projects",
    () => t("start.projects"),
    () => show("browse"),
  );
  C.register(
    "file.saveAsProject",
    () => t("start.saveAs.title"),
    async () => {
      const r = await promptProject({
        title: t("start.saveAs.title"),
        value: t("app.copySuffix", { name: app.project.title || t("app.untitled") }),
        okLabel: t("start.saveAs.ok"),
      });
      if (r) await io.saveAsProject(r.name);
    },
  );
  C.register(
    "file.close",
    () => t("start.close"),
    async () => {
      if (await io.closeProject()) await show("launch");
    },
  );

  async function refresh() {
    rows = await listProjects();
    if (open) render();
  }

  // ---- tiles
  function coverBox(...c: Array<Node | null>) {
    return h("div", { class: "cover-box" }, ...c);
  }

  function newTile() {
    return h(
      "article",
      { class: "card newtile", "data-role": "new-tile" },
      coverBox(coverEl({ len: 0, bar: 0, tracks: [] }, { plus: true })),
      h(
        "div",
        { class: "body" },
        h(
          "div",
          { class: "top" },
          h("button", { class: "name open", "data-role": "start-new", onclick: () => void askNewProject() }, h("b", {}, t("start.action.new"))),
        ),
        h("div", { class: "meta" }, t("start.action.new.sub")),
      ),
    );
  }

  function recipeTile(r: RecipeSpec) {
    const name = recipeName(r);
    const playable = r.bars > 0;
    const seconds = recipeSeconds(r);
    return h(
      "article",
      { class: "card recipe", "data-role": "recipe-tile", "data-id": r.id },
      coverBox(coverEl(recipeCover(r), { playhead: playable })),
      h(
        "div",
        { class: "body" },
        h(
          "div",
          { class: "top" },
          h("button", {
            class: "name open",
            "data-role": "recipe-open",
            title: t("start.recipe.open", { name }),
            onclick: () => void createFromRecipe(r.id),
            text: name,
          }),
          playable
            ? h("button", {
                class: "iconbtn",
                "data-role": "recipe-play",
                onclick: () => preview.toggle(r.id),
              })
            : null,
        ),
        h(
          "div",
          { class: "meta", "data-role": "recipe-meta" },
          h("span", { class: "tag" }, t("start.tag.recipe")),
          mono(trackCount(r.tracks.length)),
          playable ? sep() : null,
          playable ? mono(t("start.recipe.bars", { n: r.bars })) : null,
          playable ? sep() : null,
          playable ? mono(formatLength(seconds)) : null,
        ),
        h("div", { class: "meta status", "data-role": "preview-status", hidden: "" }),
      ),
    );
  }

  function recentTile(m: ProjectMeta) {
    const isCurrent = m.id === io.currentId.value;
    const renaming = renamingId === m.id;
    const menuOpen = menuId === m.id;
    const nameEl = renaming
      ? renameInput(m)
      : h("button", {
          class: "name open",
          "data-role": "row-open",
          title: t("start.open.title", { name: m.name }),
          onclick: () => void openById(m.id),
          text: m.name,
        });
    const item = (role: string, label: string, run: () => void, cls = "") =>
      h("button", {
        role: "menuitem",
        class: cls,
        "data-role": role,
        text: label,
        onclick: (e: Event) => (e.stopPropagation(), (menuId = null), run()),
      });
    const menu = menuOpen
      ? h(
          "div",
          { class: "tile-menu", role: "menu", "data-role": "row-menu" },
          item("row-rename", t("start.rename"), () => ((renamingId = m.id), (renameFocus = true), render())),
          item("row-duplicate", t("start.duplicate"), () => void duplicateRow(m)),
          isCurrent ? null : item("row-delete", t("start.delete") + "…", () => void deleteRow(m), "del"),
        )
      : null;
    return h(
      "article",
      {
        class: `card recent${menuOpen ? " menu-open" : ""}`,
        "data-role": "project-row",
        "data-id": m.id,
        "data-name": m.name,
        "data-current": String(isCurrent),
      },
      coverBox(coverEl(m.cover)),
      h(
        "div",
        { class: "body" },
        h(
          "div",
          { class: "top" },
          nameEl,
          h(
            "div",
            { class: "mwrap" },
            h("button", {
              class: "iconbtn ghost",
              "data-role": "row-menu-button",
              "aria-haspopup": "menu",
              "aria-expanded": String(menuOpen),
              "aria-label": t("start.menu", { name: m.name }),
              text: "⋯",
              onclick: (e: Event) => (e.stopPropagation(), (menuId = menuOpen ? null : m.id), render()),
            }),
            menu,
          ),
        ),
        h(
          "div",
          { class: "meta" },
          h("span", { class: "tag" }, isCurrent ? t("start.current") : t("start.tag.recent")),
          h("span", {}, formatModified(m.modifiedAt)),
        ),
        h(
          "div",
          { class: "meta" },
          mono(formatLength(m.seconds)),
          sep(),
          mono(trackCount(m.tracks)),
          m.bpm != null ? sep() : null,
          m.bpm != null ? mono(`${Math.round(m.bpm * 100) / 100} BPM`) : null,
        ),
      ),
    );
  }

  function renameInput(m: ProjectMeta) {
    let done = false;
    const input = h("input", {
      class: "rename",
      "data-role": "rename-input",
      value: m.name,
      maxlength: "80",
      "aria-label": t("start.projectName"),
    }) as HTMLInputElement;
    const finish = (commit: boolean) => {
      if (done) return;
      done = true;
      renamingId = null;
      const name = input.value.trim();
      if (commit && name && name !== m.name) void io.renameProject(m.id, name).then(refresh);
      else render();
    };
    input.addEventListener("keydown", (e) => {
      e.stopPropagation();
      if (e.key === "Enter") finish(true);
      else if (e.key === "Escape") finish(false);
    });
    input.addEventListener("blur", () => finish(true));
    return input;
  }

  // ---- drawing
  function render() {
    root.dataset.mode = mode;
    const inner = h("div", { class: "start-inner" });
    const recipes = RECIPES;
    const counts: Record<Filter, number> = { all: recipes.length + rows.length, recipe: recipes.length, recent: rows.length };
    inner.append(
      h(
        "header",
        { class: "start-head" },
        h("div", {}, h("h1", {}, t("start.title")), h("p", {}, mode === "browse" ? t("start.listTitle") : t("start.subtitle"))),
        h(
          "div",
          { class: "acts" },
          mode === "browse" && io.currentId.value
            ? h("button", { class: "pill", "data-role": "start-back", text: t("start.back"), onclick: () => hide() })
            : null,
          h("button", { class: "pill", "data-role": "start-open-file", text: t("start.action.file"), onclick: () => void io.openFile() }),
          h("button", { class: "pill", "data-role": "start-demo", text: t("start.action.demo"), onclick: () => void loadDemo() }),
          h("button", { class: "pill", "data-role": "start-guided", text: t("start.action.guided"), onclick: () => void loadDemo(true) }),
        ),
      ),
    );
    const chip = (k: Filter, label: string) =>
      h(
        "button",
        {
          class: "start-chip",
          "data-role": "chip",
          "data-filter": k,
          "aria-pressed": String(filter === k),
          onclick: () => ((filter = k), (menuId = null), render()),
        },
        label,
        mono(String(counts[k])),
      );
    inner.append(
      h(
        "div",
        { class: "start-chips", role: "group", "aria-label": t("start.filter") },
        chip("all", t("start.filter.all")),
        chip("recipe", t("start.filter.recipe")),
        chip("recent", t("start.filter.recent")),
        h("span", { class: "chip-note" }, t("start.recipe.note")),
      ),
    );
    const tiles: HTMLElement[] = [];
    if (filter === "all") {
      const a = recipes.map(recipeTile);
      const b = rows.map(recentTile);
      for (let i = 0; i < Math.max(a.length, b.length); i++) {
        if (a[i]) tiles.push(a[i]!);
        if (b[i]) tiles.push(b[i]!);
      }
    } else if (filter === "recipe") tiles.push(...recipes.map(recipeTile));
    else tiles.push(...rows.map(recentTile));
    inner.append(h("div", { class: "start-grid", "data-role": "project-list" }, newTile(), ...tiles));
    if (!rows.length && filter !== "recipe") {
      inner.append(
        h("div", { class: "start-empty", "data-role": "empty" }, h("b", {}, t("start.empty.title")), h("span", {}, t("start.empty.body"))),
      );
    }
    root.replaceChildren(inner);
    const input = root.querySelector<HTMLInputElement>('[data-role="rename-input"]');
    if (input && renameFocus) {
      renameFocus = false;
      input.focus();
      input.select();
    }
    syncPreview();
  }

  /** Updates the recipe tiles in place for the preview state (no redraw: the playhead follows the audio clock every frame). */
  function syncPreview() {
    for (const tile of Array.from(root.querySelectorAll<HTMLElement>('[data-role="recipe-tile"]'))) {
      const id = tile.dataset.id as RecipeId;
      const btn = tile.querySelector<HTMLButtonElement>('[data-role="recipe-play"]');
      if (!btn) continue;
      const name = recipeName(recipeById(id)!);
      const st = preview.status(id);
      const on = st.state === "playing";
      const busy = st.state === "pending";
      tile.classList.toggle("playing", on);
      tile.dataset.preview = st.state;
      btn.classList.toggle("on", on || busy);
      btn.setAttribute("aria-pressed", String(on || busy));
      btn.setAttribute("aria-label", on || busy ? t("start.preview.stop", { name }) : t("start.preview", { name }));
      const icon = on || busy ? ICON_STOP : ICON_PLAY;
      if (btn.dataset.icon !== icon) {
        btn.dataset.icon = icon;
        btn.innerHTML = icon;
      }
      const status = tile.querySelector<HTMLElement>('[data-role="preview-status"]')!;
      const meta = tile.querySelector<HTMLElement>('[data-role="recipe-meta"]')!;
      const text = busy
        ? t("start.preview.pending", { pct: Math.round(st.progress * 100) })
        : st.state === "failed"
          ? t("start.preview.failed", { message: st.message ?? "" })
          : "";
      status.hidden = !text;
      status.textContent = text;
      status.classList.toggle("error", st.state === "failed");
      status.setAttribute("role", st.state === "failed" ? "alert" : "status");
      meta.hidden = !!text;
      tile.dataset.progress = busy ? st.progress.toFixed(2) : "";
      const ph = tile.querySelector<HTMLElement>('[data-role="playhead"]');
      if (ph) {
        ph.style.display = on ? "block" : "none";
        if (on) ph.style.left = `${(st.position * 100).toFixed(3)}%`; // audio-clock driven: never eased
      }
    }
  }
  d.add(preview.onChange(syncPreview));

  // ---- actions
  async function createFromRecipe(id: RecipeId) {
    preview.stop();
    const r = recipeById(id)!;
    if (await io.newProject(recipeName(r), id)) hide();
  }
  async function loadDemo(guided = false) {
    preview.stop();
    if (await io.loadDemo()) {
      hide();
      if (guided) guide.start();
    }
  }
  async function openById(id: string) {
    preview.stop();
    if (await io.openProject(id)) hide();
  }
  async function duplicateRow(m: ProjectMeta) {
    try {
      await io.duplicateProject(m.id);
      toast(t("start.duplicated", { name: m.name }), "ok");
    } catch (err) {
      toast(t("start.duplicateFailed", { message: err instanceof Error ? err.message : String(err) }), "error", 6000);
    }
    await refresh();
  }
  async function deleteRow(m: ProjectMeta) {
    const ok = await confirmDialog({
      title: t("start.delete.title", { name: m.name }),
      body: t("start.delete.body"),
      okLabel: t("start.delete"),
      danger: true,
    });
    if (!ok) return render();
    await io.removeProject(m.id);
    toast(t("start.deleted", { name: m.name }), "ok");
    await refresh();
  }

  // ---- show / hide
  async function show(next: StartMode) {
    guide.close();
    mode = next;
    if (open) return refresh();
    app.ws.pause();
    await io.flush(); // the list must show the open project as it is now
    open = true;
    document.body.dataset.start = "open";
    menuId = null;
    renamingId = null;
    await refresh();
    root.getAnimations().forEach((a) => a.cancel()); // a fade-out that has not settled must not keep the screen transparent
    root.hidden = false;
    animate(root, [{ opacity: 0 }, { opacity: 1 }], DUR.view);
  }
  function hide() {
    if (!open) return;
    open = false;
    preview.stop(); // leaving the start screen ends the preview
    delete document.body.dataset.start;
    const done = () => {
      if (open) return;
      root.hidden = true;
      root.getAnimations().forEach((x) => x.cancel()); // the held end state (fill: forwards) is not needed once hidden
    };
    const a = animate(root, [{ opacity: 1 }, { opacity: 0 }], DUR.view, { fill: "forwards" });
    if (a) a.onfinish = done;
    else done();
  }

  // a project became the open one (from any path, e.g. the hidden file picker): the screen goes away
  let seen = untracked(() => io.currentId.value);
  d.add(
    effect(() => {
      const id = io.currentId.value;
      untracked(() => {
        if (id !== seen) guide.close();
        if (id && id !== seen && open) hide();
        seen = id;
      });
    }),
  );
  // the list changed underneath (rename / delete / autosave of the open one)
  d.add(
    effect(() => {
      io.listRevision.value;
      untracked(() => void (open && !renamingId && refresh()));
    }),
  );
  d.add(onLanguageApplied(() => void (open && render()))); // the shell was rebuilt for a new language: redraw the screen
  const onKey = (e: KeyboardEvent) => {
    if (!open || e.key !== "Escape" || document.querySelector(".modal-backdrop")) return;
    if (menuId) {
      menuId = null;
      return render();
    }
    if (mode === "browse" && io.currentId.value) hide();
  };
  window.addEventListener("keydown", onKey);
  d.add(() => window.removeEventListener("keydown", onKey));
  const onDown = (e: PointerEvent) => {
    if (menuId && !(e.target as HTMLElement).closest(".mwrap")) {
      menuId = null;
      render();
    }
  };
  document.addEventListener("pointerdown", onDown, true);
  d.add(() => document.removeEventListener("pointerdown", onDown, true));

  return {
    show,
    hide,
    isOpen: () => open,
    async openFromFlag(flag) {
      if (flag === "demo") return io.loadDemo();
      if (flag === "new") return io.newProject(t("app.untitled"), "empty");
      if (recipeById(flag)) return io.newProject(recipeName(recipeById(flag)!), flag as RecipeId);
      if (flag === "last") {
        const l = await io.lastProject();
        return l ? io.openProject(l.id) : false;
      }
      return io.openProject(flag);
    },
    dispose: () => d.run(),
  };
}
