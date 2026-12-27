// Floating windows for the plug-ins' own editors: one per device, at the size the plug-in asks for, above every view.
import { cell, effect, untracked } from "@audiorective/core";
import type { App } from "../../app";
import { trackColor } from "../../colors";
import { disposer, h } from "../../dom";
import { t } from "../../i18n";
import { toast } from "../../io/toast";
import { leave, spawn } from "../../motion";
import "./plugin-window.css";

/** Open windows as device IDs, back to front (page state, not saved). */
const open = cell<readonly string[]>([]);

export const isPluginWindowOpen = (deviceId: string): boolean => open.value.includes(deviceId);
/** Opens the device's window, or brings it to the front. */
export function openPluginWindow(deviceId: string): void {
  const now = untracked(() => open.value);
  if (now.at(-1) !== deviceId) open.value = [...now.filter((id) => id !== deviceId), deviceId];
}
export function closePluginWindow(deviceId: string): void {
  open.value = untracked(() => open.value).filter((id) => id !== deviceId);
}

const EDGE = 8; // px kept free around a window
const BASE_Z = 31; // above every view, below the menus, dialogs and toasts (60 and up)
/** Used until the plug-in has named its size. */
const FIRST_SIZE = { width: 480, height: 320 };

type PluginWindow = { el: HTMLElement; close: () => void };
type Host = NonNullable<ReturnType<App["ws"]["host"]>>;

/**
 * Mounted once with the shell. Windows close with their device: a removed plug-in or track, or another song.
 * They open over `area`, the part of the page between the transport and the side panel.
 */
export function mountPluginWindows(app: App, area: HTMLElement): () => void {
  const windows = new Map<string, PluginWindow>();
  const deviceIds = () => new Set(app.project.tracks.flatMap((track) => track.devices.map((device) => device.id)));

  const stop = effect(() => {
    const asked = open.value;
    void app.project.cells.revision.value;
    untracked(() => {
      const existing = deviceIds();
      const ids = asked.filter((id) => existing.has(id));
      if (ids.length < asked.length) open.value = ids; // does not run this effect again
      for (const [id, win] of windows) {
        if (ids.includes(id)) continue;
        windows.delete(id);
        win.close();
      }
      ids.forEach((id, i) => {
        let win = windows.get(id);
        if (!win) windows.set(id, (win = createWindow(app, area, id, windows.size)));
        win.el.style.zIndex = String(BASE_Z + Math.min(i, 8));
      });
    });
  });
  return () => {
    stop();
    for (const win of windows.values()) win.close();
    windows.clear();
    open.value = [];
  };
}

function createWindow(app: App, area: HTMLElement, deviceId: string, order: number): PluginWindow {
  const d = disposer();
  const dot = h("span", { class: "pw-dot" });
  const name = h("strong");
  const trackName = h("span", { class: "pw-track" });
  const zoom = h("span", { class: "pw-zoom" });
  const close = h("button", { class: "icon-btn sm", text: "×", "data-role": "plugin-window-close", onclick: () => closePluginWindow(deviceId) });
  const bar = h("header", { class: "pw-bar", "data-role": "plugin-window-bar" }, dot, name, trackName, h("span", { class: "spacer" }), zoom, close);
  const frame = h("iframe", { class: "pw-frame", "data-role": "plugin-editor" });
  const note = h("div", { class: "pw-note", role: "status" });
  const body = h("div", { class: "pw-body" }, frame, note);
  const el = h("section", { class: "pw", role: "region", tabindex: "-1", "data-role": "plugin-window", "data-device": deviceId }, bar, body);
  el.style.visibility = "hidden";
  document.body.append(el);

  // ---- place and size: the plug-in's own size, made smaller only when the page has no room for it
  let size = FIRST_SIZE;
  let at = { x: 0, y: 0 };
  let placed = false; // in the middle of the area until it is shown; after that only the person moves it
  const layout = () => {
    const room = { width: innerWidth - 2 * EDGE, height: innerHeight - 2 * EDGE - bar.offsetHeight };
    const scale = Math.min(1, room.width / size.width, room.height / size.height);
    const width = Math.round(size.width * scale);
    const height = Math.round(size.height * scale);
    frame.style.width = `${size.width}px`;
    frame.style.height = `${size.height}px`;
    frame.style.transform = scale < 1 ? `scale(${scale})` : "";
    body.style.width = `${width}px`;
    body.style.height = `${height}px`;
    zoom.textContent = scale < 1 ? `${Math.floor(scale * 100)}%` : "";
    const outer = { width: el.offsetWidth, height: el.offsetHeight };
    if (!placed) {
      // a window too big for the area starts at its corner, so it covers the side panel before the transport's buttons
      const free = area.getBoundingClientRect();
      at = {
        x: free.left + Math.max(EDGE, (free.width - outer.width) / 2) + order * 28,
        y: free.top + Math.max(EDGE, (free.height - outer.height) / 2) + order * 28,
      };
    }
    at = {
      x: Math.max(EDGE, Math.min(at.x, innerWidth - outer.width - EDGE)),
      y: Math.max(EDGE, Math.min(at.y, innerHeight - outer.height - EDGE)),
    };
    el.style.left = `${Math.round(at.x)}px`;
    el.style.top = `${Math.round(at.y)}px`;
  };
  window.addEventListener("resize", layout);
  d.add(() => window.removeEventListener("resize", layout));

  // ---- drag by the title bar
  bar.addEventListener("pointerdown", (event) => {
    if (event.button !== 0 || (event.target as HTMLElement).closest("button")) return;
    const from = { x: event.clientX - at.x, y: event.clientY - at.y };
    bar.setPointerCapture(event.pointerId);
    el.classList.add("moving"); // the editor must not swallow the pointer meanwhile
    const move = (e: PointerEvent) => {
      at = { x: e.clientX - from.x, y: e.clientY - from.y };
      layout();
    };
    const end = () => {
      el.classList.remove("moving");
      bar.removeEventListener("pointermove", move);
      bar.removeEventListener("pointerup", end);
      bar.removeEventListener("pointercancel", end);
    };
    bar.addEventListener("pointermove", move);
    bar.addEventListener("pointerup", end);
    bar.addEventListener("pointercancel", end);
  });
  el.addEventListener("pointerdown", () => openPluginWindow(deviceId));
  el.addEventListener("keydown", (event) => {
    if (event.key === "Escape") closePluginWindow(deviceId);
  });

  // ---- names, in the current language
  d.add(
    effect(() => {
      void app.project.cells.revision.value;
      const track = app.project.tracks.find((x) => x.devices.some((device) => device.id === deviceId));
      const device = track?.devices.find((x) => x.id === deviceId);
      if (!track || !device) return;
      dot.style.background = trackColor(app.project, track.id);
      name.textContent = device.name;
      trackName.textContent = track.name;
      const title = t("devices.plugin.editorTitle", { name: device.name });
      el.setAttribute("aria-label", title);
      frame.title = title;
      close.title = t("devices.plugin.closeWindow");
      close.setAttribute("aria-label", t("devices.plugin.closeWindowAria", { name: device.name }));
      zoom.title = t("devices.plugin.zoomed");
    }),
  );

  // ---- the editor. Undo, Redo and a reload give the device a new host, and the window then shows that one.
  let shown: Host | undefined;
  let unmount: (() => void) | undefined;
  let stopSize: (() => void) | undefined;
  let closed = false;
  const detach = () => {
    stopSize?.();
    unmount?.();
    stopSize = unmount = undefined;
  };
  // Shown once the plug-in has named its size, so the window does not open small and jump.
  const show = () => {
    if (placed || closed) return;
    layout();
    placed = true;
    el.style.visibility = "";
    spawn(el);
    el.focus({ preventScroll: true });
  };
  const attach = async () => {
    await app.ws.flush();
    const host = app.ws.host(deviceId);
    if (closed || host === shown) return;
    detach();
    shown = host;
    note.textContent = host ? "" : t("devices.plugin.notLoaded");
    if (!host) return show();
    try {
      const mounted = await host.mountEditor(frame);
      if (closed || shown !== host) return mounted();
      unmount = mounted;
      stopSize = effect(() => {
        const next = host.cells.editorSize.value;
        if (!next) return;
        size = next;
        untracked(layout);
      });
      show();
    } catch (error) {
      if (closed) return;
      toast(t("devices.plugin.editorFailed", { error: error instanceof Error ? error.message : String(error) }), "error");
      closePluginWindow(deviceId);
    }
  };
  d.add(
    effect(() => {
      void app.project.cells.revision.value;
      untracked(() => void attach());
    }),
  );
  // A press inside the editor brings its window to the front, and a key the plug-in leaves alone still reaches the studio (Space plays).
  frame.addEventListener("load", () => {
    const inner = frame.contentWindow;
    try {
      inner?.addEventListener("pointerdown", () => openPluginWindow(deviceId), true);
      inner?.addEventListener("keydown", (event) => {
        const target = event.target as HTMLElement | null;
        if (event.defaultPrevented || target?.closest?.("input, textarea, select, [contenteditable]")) return;
        const { key, code, ctrlKey, metaKey, shiftKey, altKey, repeat } = event;
        const again = new KeyboardEvent("keydown", { key, code, ctrlKey, metaKey, shiftKey, altKey, repeat, bubbles: true, cancelable: true });
        if (!document.body.dispatchEvent(again)) event.preventDefault();
      });
    } catch {
      /* an editor from another origin keeps its own events */
    }
  });

  return {
    el,
    close: () => {
      closed = true;
      d.run();
      detach();
      leave(el);
    },
  };
}
