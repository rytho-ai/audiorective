/**
 * Themes: the root element carries `data-theme` and theme.css defines every colour token per theme.
 * `settings.theme` is a theme id or "system" (light -> 畫布, dark -> 午夜). Canvas-drawn pieces cannot follow CSS on their own,
 * so they read their colours with `token()` and track `themeEpoch`, which bumps after every theme switch.
 */
import { cell, effect, untracked } from "@audiorective/core";
import { settings } from "./settings";
import { reduced } from "./motion";

export const THEME_IDS = ["midnight", "slate", "canvas", "orchid", "gold"] as const;
export type ThemeId = (typeof THEME_IDS)[number];

/** Bumps after the root's theme attribute changed: read it inside an effect to redraw canvas art. */
export const themeEpoch = cell(0);

const lightQuery = typeof matchMedia === "function" ? matchMedia("(prefers-color-scheme: light)") : null;
const systemLight = cell(!!lightQuery?.matches);
lightQuery?.addEventListener("change", (e) => (systemLight.value = e.matches));

/** The theme in effect: the saved choice, or the system's light / dark mapped to 畫布 / 午夜. */
export function resolveTheme(choice: string, light: boolean): ThemeId {
  if (choice === "system") return light ? "canvas" : "midnight";
  return (THEME_IDS as readonly string[]).includes(choice) ? (choice as ThemeId) : "midnight";
}

/** The applied skin, including changes from the OS while following the system. */
export function activeTheme(): ThemeId {
  return resolveTheme(settings.theme.value, systemLight.value);
}

/** Current value of a colour token (for canvas drawing), e.g. `token("--clip-ink")`. */
export function token(name: string): string {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim();
}

/** Put the settings' theme on the root and keep it there. Call once at boot; returns a disposer. */
export function installTheme(): () => void {
  const root = document.documentElement;
  let first = true;
  let fadeTimer = 0;
  return effect(() => {
    const id = activeTheme();
    untracked(() => {
      if (root.dataset.theme === id) return;
      if (!first && !reduced()) {
        // a brief cross-fade of colours; the CSS collapses it to nothing under reduced motion
        root.classList.add("theme-fading");
        clearTimeout(fadeTimer);
        fadeTimer = window.setTimeout(() => root.classList.remove("theme-fading"), 260);
      }
      first = false;
      root.dataset.theme = id;
      themeEpoch.value++;
    });
  });
}
