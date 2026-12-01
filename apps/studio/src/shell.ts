import { mountWave } from "./views/wave/wave";
import { languageApplied, t } from "./i18n";
import { settings } from "./settings";
import { cell, effect, untracked } from "@audiorective/core";
import type { App } from "./app";
import { h, disposer } from "./dom";
import { attachSlider, crossfade, installPopupMotion, reduced } from "./motion";
import "./theme.css";
import "./shell.css";
import { mountTransport } from "./views/transport/transport";
import { mountArrangement } from "./views/arrange/arrangement";
import { mountPianoRoll } from "./views/editors/piano-roll";
import { mountStepGrid } from "./views/editors/step-grid";
import { mountPads } from "./views/editors/pads";
import { mountSession } from "./views/session/session";
import { mountMixer } from "./views/mixer/mixer";
import { mountDevices } from "./views/devices/devices";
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
const DOCK_HEIGHT: Record<Exclude<DockKey, "none">, number> = { piano: 390, steps: 300, pads: 360, devices: 300, wave: 340 };

export function mountShell(root: HTMLElement, app: App): () => void {
  const d = disposer();
  installPopupMotion();
  const transport = h("div", { class: "transport-host" });
  const main = h("div", { class: "shell-main" });
  const dockTabs = h("div", { class: "dock-tabs" });
  const dockContent = h("div", { class: "dock-content" });
  const dock = h("div", { class: "dock", "data-open": "false" }, dockTabs, dockContent);
  const sideInner = h("div", { class: "side-inner" });
  const side = h("div", { class: "side", "data-open": "false" }, sideInner);
  const shell = h("div", { class: "shell" }, transport, h("div", { class: "shell-body" }, h("div", { class: "shell-center" }, main, dock), side));
  root.append(shell);

  let stopTransport = mountTransport(transport, app);
  d.add(() => stopTransport());
  // session-wide: the other writers' pointers (any view, any side panel) and the arrangement's edit commands
  d.add(mountWriterPointers(app));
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
          dock.style.setProperty("--dock-h", `${DOCK_HEIGHT[cur]}px`);
          dockShown.value = cur;
        } else if (reduced()) dockShown.value = "none";
        else closeTimer = window.setTimeout(() => (dockShown.value = "none"), 240);
      });
    }),
  );
  d.add(() => clearTimeout(closeTimer));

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
