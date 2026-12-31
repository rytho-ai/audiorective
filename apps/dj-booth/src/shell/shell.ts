// shell/shell.ts: the frame around every view: top bar (brand, audio status, route tabs, the layout's own chips, notice, MASTER meter,
// clock), the mounted view, and the `?` overlay. The view is rebuilt when the route, the layout setting or the language changes; the
// engine is never touched, so the music keeps playing through every switch.
import type { App } from "../core/app";
import type { Dispose } from "../core/features";
import { t } from "../i18n";
import { enter, swap } from "../core/motion";
import { Scope } from "../core/scope";
import { h, setText } from "../ui/dom";
import { levelBar } from "../ui/widgets";
import { mountSettings } from "./settings";
import { mountShortcuts } from "./shortcuts";

export function mountShell(root: HTMLElement, app: App): Dispose {
  const scope = new Scope();
  root.replaceChildren();

  // ---- top bar
  const dot = h("span", { class: "status-dot" });
  const statusText = h("span");
  const status = h("span", { class: "status", "data-role": "audio-status" }, dot, statusText);
  const tabs = h("div", { class: "route-tabs", role: "tablist" });
  const slot = h("div", { class: "header-slot" });
  const notice = h("span", { class: "notice", role: "status", "aria-live": "polite" });
  const master = levelBar(10);
  const clock = h("span", { class: "clock" });
  // features' top-bar controls (the mix recorder), each in its own box, unmounted with the shell
  const indicators = h("span", { class: "indicators" });
  const indicatorDisposers = [...app.indicators]
    .sort((a, b) => a.order - b.order)
    .map((d) => {
      const box = h("span", { class: "indicator", "data-indicator": d.id });
      indicators.append(box);
      return d.mount(box, app);
    });
  scope.add(() => indicatorDisposers.forEach((d) => d()));
  const bar = h(
    "header",
    { class: "topbar" },
    h("span", { class: "brand" }, t("shell.brand")),
    status,
    tabs,
    slot,
    notice,
    h("span", { class: "spacer" }),
    indicators,
    h("span", { class: "master-label" }, t("shell.master")),
    master.el,
    clock,
  );
  const view = h("main", { class: "view", id: "view" });
  root.append(bar, view);
  app.headerSlot = slot;

  const routeButtons = new Map<string, HTMLButtonElement>();
  const routes = [
    { id: "perform", label: t("shell.route.perform") },
    ...[...app.routes].sort((a, b) => a.order - b.order).map((r) => ({ id: r.id, label: t(r.label) })),
    { id: "settings", label: t("shell.route.settings") },
  ];
  for (const r of routes) {
    const b = h("button", { class: "route-tab", type: "button", role: "tab", "data-route": r.id }, r.label);
    b.addEventListener("click", () => (app.route.value = r.id));
    routeButtons.set(r.id, b);
    tabs.append(b);
  }
  scope.sub(app.route, (id) => routeButtons.forEach((b, k) => b.setAttribute("aria-selected", String(k === id))));

  // ---- the view: rebuilt on route, layout and (the shell is rebuilt by main on) language changes
  let dispose: Dispose | null = null;
  const mount = () => {
    dispose?.();
    dispose = null;
    slot.replaceChildren();
    view.replaceChildren();
    const route = app.route.value;
    view.dataset.route = route;
    const root2 = h("div", { class: "view-root" });
    view.append(root2);
    if (route === "settings") dispose = mountSettings(root2, app);
    else if (route === "perform") {
      const layout = app.layouts.find((l) => l.id === app.settings.layout.value) ?? app.layouts[0];
      view.dataset.layout = layout?.id ?? "";
      dispose = layout ? layout.mount(root2, app) : null;
    } else {
      const r = app.routes.find((x) => x.id === route);
      dispose = r ? r.mount(root2, app) : null;
    }
  };
  // a swap crossfades and slides the view area (a view transition, or a CSS fade where the browser has none); the header stays put
  const show = () => {
    if (!swap("view", mount)) enter(view.firstElementChild);
  };
  scope.sub(app.route, show, false);
  scope.sub(app.settings.layout, () => app.route.value === "perform" && show(), false);
  mount();
  scope.add(() => dispose?.());

  // ---- notice, status, master meter, clock
  scope.sub(app.notice, (n) => {
    notice.textContent = n?.text ?? "";
    notice.title = n?.text ?? ""; // a long notice is cut with an ellipsis in a narrow bar: the whole text on hover
    notice.dataset.kind = n?.kind ?? "";
  });
  const ctx = app.ctx;
  let ms = -1;
  scope.add(
    app.onFrame(() => {
      const running = ctx.state === "running";
      const out = Math.round(((ctx.outputLatency || 0) + (ctx.baseLatency || 0)) * 1000);
      if (!running) setText(statusText, t("shell.audio.suspended"));
      else if (out !== ms) setText(statusText, t("shell.audio.running", { ms: out }));
      ms = running ? out : -2;
      dot.dataset.on = String(running);
      master.set(app.engine.master.cells.level.value);
      const now = new Date();
      setText(clock, `${String(now.getHours()).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")}`);
    }),
  );

  scope.add(mountShortcuts(root, app));
  return () => scope.dispose();
}
