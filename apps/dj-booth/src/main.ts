// main.ts: build the App, merge what the features export, mount the shell. Features are found with import.meta.glob over
// src/features/*/index.ts, so adding a layout, route, Settings section, command or i18n key adds a folder and edits nothing here.
import "./skins/fonts.css";
import "./skins/skins.css";
import "./ui/base.css";
import "./ui/motion.css";
import "./shell/shell.css";
import { App } from "./core/app";
import type { Feature } from "./core/features";
import { registerStrings } from "./core/i18n";
import { enter, installMotion, swap } from "./core/motion";
import { settings } from "./core/settings";
import { strings as shellStrings } from "@audiorective/i18n/dj-booth/shell";
import { mountShell } from "./shell/shell";

const modules = import.meta.glob<{ feature: Feature }>("./features/*/index.ts", { eager: true });
const features = Object.entries(modules)
  .sort(([a], [b]) => a.localeCompare(b))
  .map(([, m]) => m.feature);

registerStrings(shellStrings);
for (const f of features) if (f.strings) registerStrings(f.strings);

const app = new App();
for (const f of features) {
  app.layouts.push(...(f.layouts ?? []));
  app.routes.push(...(f.routes ?? []));
  app.indicators.push(...(f.indicators ?? []));
  app.settingsSections.push(...(f.settings ?? []));
  for (const def of f.commands?.(app) ?? []) app.commands.register(def);
}
for (const f of features) f.install?.(app);

installMotion();
const root = document.getElementById("root")!;
let unmount = mountShell(root, app);
// a language switch rebuilds every label (a crossfade of the page); the engine is not touched
settings.lang.subscribe(
  () => {
    const remount = () => {
      unmount();
      unmount = mountShell(root, app);
    };
    if (!swap("page", remount)) enter(root.querySelector(".view-root"));
  },
  { immediate: false },
);

void app.start();
(window as unknown as { app: App }).app = app;
