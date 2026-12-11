// The rhythm-game shell: draws, and emits. No audio, no clock, no gameplay input, no judging.
// API reference: ../../SHELL.md
import "./styles.css";
import { createDrum } from "./drum";
import { createHighway } from "./highway";
import { createScreens, type Ctl } from "./screens";
import { clamp, makeState, TEXT, type Renderer } from "./state";
import type { DrumNote, EventName, HighwayNote, Layout, NoteId, Phase, Shell, ShellEvents, Theme } from "./types";

export type * from "./types";

const LS_LAYOUT = "rg-layout",
  LS_THEME = "rg-theme";
const readLS = (k: string) => {
  try {
    return localStorage.getItem(k);
  } catch {
    return null;
  }
};
const writeLS = (k: string, v: string) => {
  try {
    localStorage.setItem(k, v);
  } catch {
    /* storage may be blocked */
  }
};

export function createShell(host: HTMLElement): Shell {
  const S = makeState();
  const l0 = readLS(LS_LAYOUT),
    t0 = readLS(LS_THEME);
  if (l0 === "drum" || l0 === "highway") S.layout = l0;
  if (t0 === "night" || t0 === "paper") S.theme = t0;

  const handlers = new Map<EventName, Set<(p: never) => void>>();
  const emit: Ctl["emit"] = (event, payload) => {
    for (const h of [...(handlers.get(event) ?? [])]) {
      try {
        h(payload as never);
      } catch (e) {
        console.error(`[shell] handler for "${event}" threw`, e);
      }
    }
  };

  let lastNow = 0;
  const rend: Record<Layout, Renderer> = { drum: null as never, highway: null as never };
  const active = () => rend[S.layout];
  const redraw = () => {
    if (!destroyed) active().draw(lastNow);
  };
  let destroyed = false;

  const setPhase = (p: Phase) => {
    S.phase = p;
    screens.render();
    redraw();
  };
  const doReset = () => {
    S.marks.clear();
    S.score = 0;
    S.combo = 0;
    S.progress = 0;
    S.live = null;
    S.countdown = null;
    S.down.clear();
    S.bloom = false;
    S.energy = 0;
    S.flashAt = null;
    S.popAt = S.mileAt = S.tagAt = -9e9;
    rend.drum.reset();
    rend.highway.reset();
  };
  const applyLayout = (l: Layout) => {
    S.layout = l;
    writeLS(LS_LAYOUT, l);
    screens.render();
    redraw();
  };
  const applyTheme = (t: Theme) => {
    S.theme = t;
    writeLS(LS_THEME, t);
    screens.render();
    redraw();
  };

  const ctl: Ctl = {
    emit,
    userStart() {
      doReset();
      setPhase("play");
      emit("start", { layout: S.layout, theme: S.theme });
    },
    userSetLayout(l) {
      if (l === S.layout) return;
      applyLayout(l);
      emit("layout", { layout: l });
    },
    userSetTheme(t) {
      if (t === S.theme) return;
      applyTheme(t);
      emit("theme", { theme: t });
    },
    userPause() {
      if (S.phase !== "play") return;
      setPhase("paused");
      emit("pause", {});
    },
    userResume() {
      if (S.phase !== "paused") return;
      setPhase("play");
      emit("resume", {});
    },
    userRestart() {
      doReset();
      setPhase("play");
      emit("restart", {});
    },
    userMenu() {
      doReset();
      setPhase("start");
      emit("menu", {});
    },
    setPhase,
  };
  const screens = createScreens(host, S, ctl);
  const g = screens.scene.getContext("2d")!;
  rend.drum = createDrum(screens.scene, g, S);
  rend.highway = createHighway(screens.scene, g, S);
  screens.render();

  // The shell's own UI keys only: T toggles the theme, Esc pauses / resumes. Gameplay keys belong to the engine.
  const onKey = (e: KeyboardEvent) => {
    if (e.repeat || e.ctrlKey || e.metaKey || e.altKey) return;
    const tag = (e.target as HTMLElement | null)?.tagName;
    if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
    if (e.code === "KeyT") ctl.userSetTheme(S.theme === "night" ? "paper" : "night");
    else if (e.code === "Escape") {
      if (S.phase === "play") ctl.userPause();
      else if (S.phase === "paused") ctl.userResume();
    }
  };
  addEventListener("keydown", onKey);
  const ro = new ResizeObserver(() => redraw());
  ro.observe(screens.scene);
  // webfonts are used by canvas text, so ask for them (with the glyphs we draw) up front, then repaint
  Promise.all(TEXT.fonts.map(([f, t]) => document.fonts.load(f, t).catch(() => []))).then(redraw, redraw);

  active().draw(0);

  const sortChart = <T extends { time: number }>(a: T[]) => [...a].sort((x, y) => x.time - y.time);

  const shell: Shell = {
    on(event, handler) {
      let set = handlers.get(event);
      if (!set) handlers.set(event, (set = new Set()));
      set.add(handler as (p: never) => void);
      return () => {
        set!.delete(handler as (p: never) => void);
      };
    },
    getState: () => ({ layout: S.layout, theme: S.theme, phase: S.phase, paused: S.phase === "paused" }),
    destroy() {
      destroyed = true;
      removeEventListener("keydown", onKey);
      ro.disconnect();
      screens.destroy();
      handlers.clear();
    },

    setLayout(l) {
      if (l !== S.layout) applyLayout(l);
    },
    setTheme(t) {
      if (t !== S.theme) applyTheme(t);
    },

    setChart(notes, layout) {
      const l = layout ?? S.layout;
      if (l === "drum") S.drum = sortChart(notes as DrumNote[]);
      else S.highway = sortChart(notes as HighwayNote[]);
    },
    setTempo(bpm, first) {
      S.tempo = bpm > 0 ? { bpm, first } : null;
    },
    draw(now) {
      lastNow = now;
      active().draw(now);
    },
    markNote(id, state) {
      S.marks.set(id, { state, at: performance.now() });
    },
    debugNoteScreenPos(id: NoteId, now, layout) {
      return rend[layout ?? S.layout].notePos(id, now);
    },

    showJudgment(j) {
      S.live = { ...j, at: performance.now() };
      active().judgment(j);
    },
    setCombo(n) {
      const prev = S.combo,
        now = performance.now();
      S.combo = Math.max(0, Math.floor(n));
      if (S.combo > prev) {
        S.popAt = now;
        if (prev < 2 && S.combo >= 2) S.tagAt = now;
        if (S.combo % 10 === 0) {
          S.mileAt = now;
          active().milestone();
        }
      }
    },
    setScore(n) {
      S.score = Math.max(0, Math.round(n));
    },
    setProgress(p) {
      S.progress = clamp(p, 0, 1);
    },
    setCountdown(text) {
      S.countdown = text || null;
    },
    hitFx(target, opts) {
      active().hitFx(target, opts ?? {});
    },
    keyDown(id, opts) {
      active().keyDown(id.toUpperCase(), opts ?? {});
    },
    keyUp(id) {
      active().keyUp(id.toUpperCase());
    },
    setEnergy(level, on) {
      S.energyEnabled = true;
      S.energy = clamp(level, 0, 1);
      S.bloom = on;
    },
    reset() {
      doReset();
    },

    showStart() {
      doReset();
      setPhase("start");
    },
    setPaused(p) {
      if (p && S.phase === "play") setPhase("paused");
      else if (!p && S.phase === "paused") setPhase("play");
    },
    showResults(r) {
      screens.setResults(r);
      S.down.clear();
      setPhase("results");
    },

    setCalibrationStatus(text) {
      screens.setStatus(text);
    },
    calibrationTap(i, ms) {
      screens.tap(i, ms);
    },
    calibrationResult(r) {
      screens.calResult(r);
    },
    visualFlashAt(t) {
      S.flashAt = t;
    },

    setReadout(rows) {
      screens.setReadout(rows);
    },
  };
  return shell;
}
export type { ShellEvents };
