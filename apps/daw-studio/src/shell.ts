import { mountWave } from "./views/wave/wave";
import { languageApplied, t } from "./i18n";
import { settings } from "./settings";
import { cell, effect, untracked } from "@audiorective/core";
import type { App } from "./app";
import { h, disposer } from "./dom";
import { attachSlider, crossfade, installPopupMotion, reduced } from "./motion";
import { activeTheme, THEME_IDS, type ThemeId } from "./theme";
import "./theme.css";
import "./shell.css";
import { mcpStatus } from "./views/mcp/bridge";
import { mountTransport } from "./views/transport/transport";
import { mountArrangement } from "./views/arrange/arrangement";
import { mountPianoRoll } from "./views/editors/piano-roll";
import { mountStepGrid } from "./views/editors/step-grid";
import { mountPads } from "./views/editors/pads";
import { mountActivity } from "./views/activity/activity";
import { mountSession } from "./views/session/session";
import { mountMixer } from "./views/mixer/mixer";
import { mountDevices } from "./views/devices/devices";
import { mountPatchEditor } from "./views/devices/patch-editor";
import { mountPluginWindows } from "./views/devices/plugin-window";
import { openPatch } from "./views/devices/patch-state";
import { mountBrowser } from "./views/devices/browser";
import { mountAssistant } from "./views/assistant/assistant";
import { mountSettings } from "./views/settings/settings";
import { mountWriterPointers } from "./views/assistant/pointer-overlay";
import { registerEditCommands } from "./views/arrange/edit";

type Mount = (root: HTMLElement, app: App) => () => void;

/**
 * Mounts factories[key] into root whenever source() changes; disposes the previous one.
 * With `order`, the swap cross-fades and slides in the direction of travel through that order.
 */
function mountSwitch<K extends string>(
  root: HTMLElement,
  app: App,
  source: () => K,
  factories: Partial<Record<K, Mount>>,
  order?: readonly K[],
): () => void {
  let current: (() => void) | null = null;
  let key: K | null = null;
  let lang = settings.language.value;
  const stop = effect(() => {
    const next = source(); // tracked reads: the source and the language
    const nextLang = settings.language.value;
    const relocalize = nextLang !== lang; // a language change rebuilds the same view in place, no transition
    lang = nextLang;
    if (next === key && !relocalize) return;
    const prev = relocalize ? null : key;
    key = next;
    const swap = () => {
      current?.();
      current = null;
      root.replaceChildren();
      const factory = factories[next];
      // mount untracked: a view's own reads must not subscribe this effect
      if (factory) current = untrackedMount(factory, root, app);
    };
    if (prev === null || !order) return swap();
    const dir = Math.sign(order.indexOf(next) - order.indexOf(prev));
    crossfade(root, dir, swap);
  });
  return () => {
    stop();
    current?.();
  };
}

const untrackedMount = (factory: Mount, root: HTMLElement, app: App) => untracked(() => factory(root, app));

type DockKey = "none" | "piano" | "steps" | "pads" | "devices" | "wave";
type SideKey = "none" | "assistant" | "browser" | "settings";
/** Height of the dock body per tab (px): the piano roll needs room for its pitch rows and velocity lane. */
const DOCK_HEIGHT: Record<Exclude<DockKey, "none">, number> = { piano: 390, steps: 300, pads: 440, devices: 436, wave: 340 };
/** Limits of the drag-resizable dock body (px); the arrangement above always keeps MIN_MAIN_H. */
const MIN_DOCK_H = 160;
const MIN_MAIN_H = 160;
const DOCK_TABS_H = 36;
const DOCK_STEP = 24;

// One fixed icon per skin. The settings panel owns the same preference.
const skinIcons: Record<ThemeId, string> = {
  midnight: "M1 8h2m2-3v6m3-9v12m3-10v8m3-7v6m3-9v12m3-9v6m3-3h1",
  canvas: "M1 8l3-2 2-4 3 4 4-2 3 2 3-3 3 4 2 1-4 2-2 3-4-3-4 2-4-1Z",
  slate: "M2 7v2M6 3v10M10 5v6M14 6v4M18 2v12M22 5v6",
  orchid: "M1 13l3-6 2 2 3-7 3 6 2-1 3 3 3-6 4 9Z",
  gold: "M8 2h9v4a4.5 4.5 0 0 1-9 0ZM8 4H4.5c0 3 1.7 4 4 4M17 4h3.5c0 3-1.7 4-4 4M12.5 10.5V14M9 14h7",
};

/** The way to Settings > External agent: it offers to connect one, and once an agent is here it says so with a dot in the agent colour. */
function agentChip(d: ReturnType<typeof disposer>, app: App): HTMLElement {
  const icon = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  icon.setAttribute("viewBox", "0 0 16 16");
  icon.setAttribute("aria-hidden", "true");
  icon.innerHTML = '<path d="M6 1.5v3.5M10 1.5v3.5M3.8 5.2h8.4v2.3a4.2 4.2 0 0 1-8.4 0zM8 11.7v2.8"/>';
  const label = h("span");
  const chip = h(
    "button",
    {
      class: "pill sm mcp-chip",
      "data-role": "mcp-chip",
      onclick: () => {
        app.ui.settingsSection.value = { id: "mcp" };
        app.ui.side.value = "settings";
      },
    },
    icon,
    h("span", { class: "mcp-dot" }),
    label,
  );
  d.add(
    effect(() => {
      const on = mcpStatus.value.state === "connected";
      chip.dataset.connected = String(on);
      label.textContent = t(on ? "mcp.chip" : "mcp.chip.connect");
      chip.title = t(on ? "mcp.chip.tip" : "mcp.chip.connect.tip");
    }),
  );
  return chip;
}

function skinBar(d: ReturnType<typeof disposer>, app: App): HTMLElement {
  const skins = h("div", { class: "skins", role: "group" });
  for (const id of THEME_IDS) {
    const icon = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    icon.setAttribute("viewBox", "0 0 25 16");
    icon.setAttribute("aria-hidden", "true");
    icon.innerHTML = `<path d="${skinIcons[id]}"/>`;
    const name = h("span");
    const button = h("button", { class: "pill sm", "data-skin": id, onclick: () => (settings.theme.value = id) }, icon, name);
    skins.append(button);
    d.add(
      effect(() => {
        name.textContent = t(`settings.theme.${id}`);
        button.setAttribute("aria-pressed", String(activeTheme() === id));
      }),
    );
  }
  d.add(effect(() => skins.setAttribute("aria-label", t("settings.theme"))));
  return h("div", { class: "skin-bar" }, h("strong", {}, "Audiorective ", h("span", {}, "Studio")), skins, agentChip(d, app));
}

export function mountShell(root: HTMLElement, app: App): () => void {
  const d = disposer();
  installPopupMotion();
  const transport = h("div", { class: "transport-host" });
  const main = h("div", { class: "shell-main" });
  // an open patch's editor replaces the arrangement (the dock stays): it covers `main`, which is hidden while it is open
  const editorHost = h("div", { class: "shell-editor", hidden: "" });
  const mainArea = h("div", { class: "shell-area" }, main, editorHost);
  const dockTabs = h("div", { class: "dock-tabs" });
  const dockContent = h("div", { class: "dock-content" });
  const resize = h("div", {
    class: "dock-resize",
    role: "separator",
    "aria-orientation": "horizontal",
    tabindex: "0",
    "data-role": "dock-resize",
  });
  const dock = h("div", { class: "dock", "data-open": "false" }, resize, dockTabs, dockContent);
  const center = h("div", { class: "shell-center" }, mainArea, dock);
  const sideInner = h("div", { class: "side-inner" });
  const side = h("div", { class: "side", "data-open": "false" }, sideInner);
  const shell = h("div", { class: "shell" }, skinBar(d, app), transport, h("div", { class: "shell-body" }, center, side));
  root.append(shell);

  let stopTransport = mountTransport(transport, app);
  d.add(() => stopTransport());
  // session-wide: the other writers' pointers (any view, any side panel) and the arrangement's edit commands
  d.add(mountWriterPointers(app));
  d.add(mountPluginWindows(app, center));
  registerEditCommands(app);

  d.add(
    mountSwitch(
      main,
      app,
      () => app.ui.view.value,
      {
        arrange: mountArrangement,
        session: mountSession,
        mixer: mountMixer,
      },
      ["arrange", "session", "mixer"],
    ),
  );

  let stopEditor: (() => void) | null = null;
  d.add(() => stopEditor?.());
  d.add(
    effect(() => {
      const target = openPatch.value;
      untracked(() => {
        stopEditor?.();
        stopEditor = null;
        editorHost.replaceChildren();
        editorHost.hidden = !target;
        main.hidden = !!target;
        if (!target) return;
        stopEditor = mountPatchEditor(editorHost, app, target, () => {
          openPatch.value = null;
          queueMicrotask(() => document.querySelector<HTMLElement>('[data-role="patch-open"]')?.focus());
        });
      });
    }),
  );
  // the editor closes when its patch goes (removed insert or instrument, another song)
  d.add(
    effect(() => {
      const target = openPatch.value;
      if (!target) return;
      const track = app.project.tracks.find((x) => x.id === target.trackId);
      const exists =
        !!track && (target.slotId === undefined ? !!track.patch : track.effects.some((e) => e.id === target.slotId && e.type === "rack"));
      if (!exists) untracked(() => (openPatch.value = null));
    }),
  );

  // dock: the tab strip is always visible; the body grows from 0 when a tab opens and collapses when it closes
  const tabs: Array<{ key: Exclude<DockKey, "none">; label: () => string }> = [
    { key: "piano", label: () => t("shell.dock.piano") },
    { key: "steps", label: () => t("shell.dock.steps") },
    { key: "pads", label: () => t("shell.dock.pads") },
    { key: "devices", label: () => t("shell.dock.devices") },
    { key: "wave", label: () => t("shell.dock.wave") },
  ];
  const tabButtons = tabs.map((tab) =>
    h("button", {
      class: "pill sm",
      "data-dock-tab": tab.key,
      onclick: () => (app.ui.dock.value = app.ui.dock.value === tab.key ? "none" : tab.key),
    }),
  );
  d.add(
    effect(() => {
      tabs.forEach((tab, i) => (tabButtons[i]!.textContent = tab.label()));
    }),
  );
  const tabGroup = h("div", { class: "dock-seg" }, ...tabButtons);
  dockTabs.append(tabGroup, h("span", { class: "spacer" }));
  d.add(attachSlider(tabGroup));
  d.add(mountActivity(dockTabs, app)); // status line + activity log at the right end of the strip
  // what is mounted lags a closing dock: the content stays until the body has finished collapsing
  const dockShown = cell<DockKey>("none");
  let closeTimer = 0;
  d.add(
    effect(() => {
      const cur = app.ui.dock.value;
      dock.dataset.open = String(cur !== "none");
      tabs.forEach((tab, i) => tabButtons[i]!.setAttribute("aria-pressed", String(cur === tab.key)));
      untracked(() => {
        clearTimeout(closeTimer);
        if (cur !== "none") {
          dockShown.value = cur;
        } else if (reduced()) dockShown.value = "none";
        else closeTimer = window.setTimeout(() => (dockShown.value = "none"), 240);
      });
    }),
  );
  d.add(() => clearTimeout(closeTimer));

  // dock height: the tab's own default, or the height the person dragged the handle to (kept in the settings store)
  const maxDockH = () => Math.max(MIN_DOCK_H, Math.floor(dock.parentElement!.getBoundingClientRect().height - DOCK_TABS_H - MIN_MAIN_H));
  const clampDockH = (px: number) => Math.round(Math.min(maxDockH(), Math.max(MIN_DOCK_H, px)));
  const applyDockHeight = () => {
    const cur = untracked(() => app.ui.dock.value);
    if (cur === "none") return;
    const px = clampDockH(untracked(() => settings.dockHeight.value) || DOCK_HEIGHT[cur]);
    dock.style.setProperty("--dock-h", `${px}px`);
    resize.setAttribute("aria-valuemin", String(MIN_DOCK_H));
    resize.setAttribute("aria-valuemax", String(maxDockH()));
    resize.setAttribute("aria-valuenow", String(px));
    resize.setAttribute("aria-valuetext", t("dock.resize.value", { px }));
  };
  d.add(
    effect(() => {
      app.ui.dock.value;
      settings.dockHeight.value;
      settings.language.value;
      resize.setAttribute("aria-label", t("dock.resize"));
      resize.title = t("dock.resize.tip");
      untracked(applyDockHeight);
    }),
  );
  const onWindowResize = () => applyDockHeight();
  window.addEventListener("resize", onWindowResize);
  d.add(() => window.removeEventListener("resize", onWindowResize));
  const currentDockH = () => Number(resize.getAttribute("aria-valuenow")) || MIN_DOCK_H;
  let drag: { id: number; y: number; h: number } | null = null;
  resize.addEventListener("pointerdown", (e) => {
    if (e.button !== 0 || app.ui.dock.value === "none") return;
    resize.setPointerCapture(e.pointerId);
    drag = { id: e.pointerId, y: e.clientY, h: currentDockH() };
    dock.dataset.resizing = "true"; // no height transition while the handle drags the panel
    e.preventDefault();
  });
  resize.addEventListener("pointermove", (e) => {
    if (drag?.id === e.pointerId) settings.dockHeight.value = clampDockH(drag.h + drag.y - e.clientY);
  });
  const endDrag = (e: PointerEvent) => {
    if (drag?.id !== e.pointerId) return;
    drag = null;
    delete dock.dataset.resizing;
    if (resize.hasPointerCapture(e.pointerId)) resize.releasePointerCapture(e.pointerId);
  };
  resize.addEventListener("pointerup", endDrag);
  resize.addEventListener("pointercancel", endDrag);
  resize.addEventListener("dblclick", () => (settings.dockHeight.value = 0));
  resize.addEventListener("keydown", (e) => {
    const cur = currentDockH();
    let next: number | null = null;
    if (e.key === "ArrowUp") next = cur + DOCK_STEP;
    else if (e.key === "ArrowDown") next = cur - DOCK_STEP;
    else if (e.key === "End") next = maxDockH();
    else if (e.key === "Home") next = 0; // back to the tab's own height
    if (next === null) return;
    e.preventDefault();
    dock.dataset.resizing = "true"; // a key step is a plain size change, not an animation
    settings.dockHeight.value = next === 0 ? 0 : clampDockH(next);
    requestAnimationFrame(() => delete dock.dataset.resizing);
  });
  d.add(
    mountSwitch(
      dockContent,
      app,
      () => dockShown.value,
      { piano: mountPianoRoll, steps: mountStepGrid, pads: mountPads, devices: mountDevices, wave: mountWave },
      ["piano", "steps", "pads", "devices", "wave"],
    ),
  );

  // side panels: slide in from the right edge and push the workspace; closing slides back out
  const sideShown = cell<SideKey>("none");
  let sideTimer = 0;
  d.add(
    effect(() => {
      const cur = app.ui.side.value;
      side.dataset.open = String(cur !== "none");
      if (cur !== "none") side.dataset.kind = cur; // the settings panel is wider (see shell.css)
      untracked(() => {
        clearTimeout(sideTimer);
        if (cur !== "none") sideShown.value = cur;
        else if (reduced()) sideShown.value = "none";
        else sideTimer = window.setTimeout(() => (sideShown.value = "none"), 240);
      });
    }),
  );
  d.add(() => clearTimeout(sideTimer));
  d.add(
    mountSwitch(sideInner, app, () => sideShown.value, { assistant: mountAssistant, browser: mountBrowser, settings: mountSettings }, [
      "assistant",
      "browser",
      "settings",
    ]),
  );

  // a language change: the transport is rebuilt here (views, dock and side panel rebuild themselves in mountSwitch), then
  // the parts that live outside the shell (file menu, start screen) get their turn
  let shellLang = settings.language.value;
  d.add(
    effect(() => {
      const lang = settings.language.value;
      if (lang === shellLang) return;
      shellLang = lang;
      untracked(() => {
        stopTransport();
        transport.replaceChildren();
        stopTransport = mountTransport(transport, app);
        languageApplied(); // effects run in creation order: the mountSwitch effects above have already rebuilt
      });
    }),
  );

  return () => {
    d.run();
    shell.remove();
  };
}
