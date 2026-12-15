// DOM screens: control cluster, start / pause / calibration / results cards, timing readout.
// Pure presentation. Every decision is forwarded to the engine as an event (see index.ts).
import type { State } from "./state";
import type { CalibrationResult, EventName, Layout, Phase, ReadoutRow, Results, ShellEvents, Theme } from "./types";

export interface Ctl {
  emit<E extends EventName>(event: E, payload: ShellEvents[E]): void;
  userStart(): void;
  userSetLayout(l: Layout): void;
  userSetTheme(t: Theme): void;
  userPause(): void;
  userResume(): void;
  userRestart(): void;
  userMenu(): void;
  setPhase(p: Phase): void;
}

export const THEME_NAME: Record<Theme, string> = { night: "Night Road", paper: "Papercraft" };
export const LAYOUT_NAME: Record<Layout, string> = { drum: "Drum line", highway: "Highway" };
const LAYOUT_BLURB: Record<Layout, string> = { drum: "Notes roll in from the right", highway: "Five-lane road · hold notes" };
const THEME_BLURB: Record<Theme, string> = { night: "Orange streetlights · road studs", paper: "Layered paper hills · paper notes" };
const SENTENCE: Record<Layout, string> = {
  drum: "Press when a note reaches the drum: center with F / J, rim with D / K, and both keys for a big note.",
  highway:
    "Notes drive toward you down the road. Press the matching key the instant a note hits the bottom line, and hold long notes until they end.",
};
const KEYS: Record<Layout, string[]> = { drum: ["D", "F", "J", "K"], highway: ["D", "F", "J", "K", "L"] };
const DOT = ["#e5735c", "#3f8f86", "#e3b23c", "#3f8f86", "#e5735c"];
const LABELS: Record<Layout, { perfect: string; good: string; miss: string }> = {
  drum: { perfect: "Perfect", good: "Good", miss: "Miss" },
  highway: { perfect: "Perfect", good: "Good", miss: "Miss" },
};
const END_TITLE: Record<Theme, string> = { night: "Journey complete", paper: "Performance complete" };
const sgn = (v: number, d = 0) => (v >= 0 ? "+" : "−") + Math.abs(v).toFixed(d);
const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

type CalMode = "audio" | "visual";
interface Cal {
  mode: CalMode;
  state: "idle" | "running" | "result";
  taps: (number | null)[];
  status: string;
  result: CalibrationResult | null;
  applied: Partial<Record<CalMode, CalibrationResult>>;
}

export interface Screens {
  root: HTMLElement;
  scene: HTMLCanvasElement;
  render(): void;
  syncControls(): void;
  setReadout(rows: ReadoutRow[]): void;
  setResults(r: Results): void;
  setStatus(text: string): void;
  tap(index: number, offsetMs: number): void;
  calResult(r: CalibrationResult): void;
  destroy(): void;
}

export function createScreens(host: HTMLElement, S: State, ctl: Ctl): Screens {
  const root = host;
  root.classList.add("rg");
  root.innerHTML = `<canvas class="rg-scene"></canvas>
    <div class="rg-ctl"><button type="button" data-act="theme"></button><button type="button" data-act="layout"></button><button type="button" data-act="pause" hidden><b>Pause</b><kbd>Esc</kbd></button></div>
    <details class="rg-readout" hidden><summary>Timing readout</summary><dl></dl></details>
    <div class="rg-veil" hidden><div class="rg-card"></div></div>`;
  const scene = root.querySelector<HTMLCanvasElement>(".rg-scene")!;
  const veil = root.querySelector<HTMLElement>(".rg-veil")!;
  const card = root.querySelector<HTMLElement>(".rg-card")!;
  const readout = root.querySelector<HTMLDetailsElement>(".rg-readout")!;
  const cal: Cal = { mode: "audio", state: "idle", taps: Array(8).fill(null), status: "", result: null, applied: {} };
  let results: Results | null = null,
    shownPhase: Phase | null = null;

  const btn = (act: string, text: string, alt = false, extra = "") =>
    `<button type="button" class="btn${alt ? " alt" : ""}" data-act="${act}"${extra}>${text}</button>`;

  function startCard() {
    const L = S.layout,
      T = S.theme;
    const lp = (["drum", "highway"] as Layout[])
      .map(
        (k) =>
          `<button type="button" class="tp ${k === L ? "on" : ""}" data-pick-layout="${k}"><i class="sw sw-${k}"></i><b>${LAYOUT_NAME[k]}</b><small>${LAYOUT_BLURB[k]}</small></button>`,
      )
      .join("");
    const tp = (["night", "paper"] as Theme[])
      .map(
        (k) =>
          `<button type="button" class="tp ${k === T ? "on" : ""}" data-pick-theme="${k}"><i class="sw sw-${k}"></i><b>${THEME_NAME[k]}</b><small>${THEME_BLURB[k]}</small></button>`,
      )
      .join("");
    const keys = KEYS[L].map((l, i) => `<i style="--c:${DOT[L === "drum" ? [0, 1, 2, 3][i]! : i]}"><u></u>${l}</i>`).join("");
    const energy = S.energyEnabled ? `Once the energy bar is past half, press Space for a bonus (score ×2). ` : "";
    return `<h1>Downbeat</h1><div class="sub2">ETUDE NO.1 · 120 BPM</div>
      <div class="lab">Layout</div><div class="picker" role="group" aria-label="Layout">${lp}</div>
      <div class="lab">Theme</div><div class="picker" role="group" aria-label="Theme">${tp}</div>
      <p>${SENTENCE[L]}</p><div class="keys">${keys}</div>
      <div class="hintl">${energy}Press T any time to switch theme.</div>
      <div class="btns">${btn("start", "Start")}${btn("calibrate", "Calibrate latency", true)}</div>`;
  }
  function pauseCard() {
    return `<h3>Paused</h3><p>The music and chart are stopped where they were. Press Resume to carry on from here.</p><div class="btns">${btn("resume", "Resume")}${btn("restart", "Restart", true)}${btn("menu", "Main menu", true)}</div>`;
  }
  function calCard() {
    const running = cal.state === "running",
      a = cal.mode === "audio";
    const tabs = `<div class="tabs"><button type="button" class="tab ${a ? "on" : ""}" data-mode="audio" ${running ? "disabled" : ""}>Audio calibration</button><button type="button" class="tab ${!a ? "on" : ""}" data-mode="visual" ${running ? "disabled" : ""}>Visual calibration (optional)</button></div>`;
    const intro = a
      ? "Tap Space along with the clicks, 8 times. The result adjusts judging: whether you tend to be early or late, plus your device latency, is taken into account."
      : "The disc at the top of the screen will flash. Tap Space when you see it, 8 times. This only changes where notes are drawn, not how they are judged.";
    const taps = cal.taps
      .map((v, i) => `<div class="tap ${v != null ? "on" : ""}"><small>${i + 1}</small><b>${v != null ? sgn(v) : "·"}</b></div>`)
      .join("");
    const unstable = cal.state === "result" && cal.result?.stable === false;
    const res =
      cal.state === "result" && cal.result
        ? `<div class="calres"><div><span>Median</span><b>${sgn(cal.result.medianMs, 1)} ms</b></div><div><span>Spread</span><b>±${cal.result.spreadMs.toFixed(1)} ms</b></div></div>${
            unstable
              ? `<div class="warn" role="alert"><b>The platform clock was unstable, so this result is unreliable. Please retry.</b><span>${esc(cal.result.reason ?? "")}</span></div>`
              : `<p class="hint sub">A positive value means you tapped later than you heard / saw the cue.</p>`
          }`
        : "";
    const done = cal.applied[cal.mode];
    const applied =
      cal.state === "idle" && done
        ? `<div class="applied">Applied: median ${sgn(done.medianMs, 1)} ms${done.stable === false ? " (unstable, forced)" : ""}</div>`
        : "";
    const buttons =
      cal.state === "idle"
        ? btn(a ? "cal-start" : "vcal-start", a ? "Start calibration" : "Start visual calibration") + btn("cal-back", "Back", true)
        : running
          ? btn("cal-cancel", "Cancel", true)
          : unstable
            ? btn("cal-retry", "Retry") + btn("cal-force", "Apply anyway", true)
            : btn("cal-apply", "Apply") + btn("cal-retry", "Retry", true);
    return `<h3>Calibration</h3>${tabs}<p>${intro}</p>${cal.state === "idle" ? "" : `<div class="taps">${taps}</div>`}<div class="status">${esc(cal.status)}</div>${res}${applied}<div class="btns">${buttons}</div>`;
  }
  function resultsCard() {
    const r = results;
    if (!r) return "";
    const lab = LABELS[S.layout],
      o = r.offsetsMs,
      mean = o.length ? o.reduce((a, b) => a + b, 0) / o.length : 0;
    const sd = o.length ? Math.sqrt(o.reduce((a, b) => a + (b - mean) ** 2, 0) / o.length) : 0;
    return `<h3>${END_TITLE[S.theme]}</h3>
      <div class="stats"><div class="p"><b>${r.perfect}</b><span>${lab.perfect}</span></div><div class="g"><b>${r.good}</b><span>${lab.good}</span></div><div class="m"><b>${r.miss}</b><span>${lab.miss}</span></div><div class="c"><b>${r.maxCombo}</b><span>Max combo</span></div></div>
      ${r.score != null ? `<div class="final">Score<b>${r.score}</b></div>` : ""}
      <canvas class="hist"></canvas>
      <div class="sub">Hit offsets (left early ← → right late), 10 ms per bin, dashed lines at ±40 ms. ${o.length ? `Mean ${sgn(mean, 1)} ms, σ ${sd.toFixed(1)} ms.` : "No hits."}</div>
      <div class="btns">${btn("restart", "Play again")}${btn("menu", "Main menu", true)}</div>`;
  }

  function drawHist(c: HTMLCanvasElement, offs: number[]) {
    const d = devicePixelRatio,
      wid = c.clientWidth,
      hei = c.clientHeight;
    c.width = wid * d;
    c.height = hei * d;
    const x = c.getContext("2d")!;
    x.scale(d, d);
    const Nt = S.theme === "night",
      FN = Nt ? '"Barlow Condensed","Noto Sans TC",sans-serif' : 'Fredoka,"LXGW WenKai TC",sans-serif';
    const col = Nt
      ? { a: "#f2efe6", b: "#ffb347", o1: "#ff6a5e", o2: "#d8312a", t: "#f2efe6", dim: "#f2efe6aa" }
      : { a: "#3f8f86", b: "#7fb8ad", o1: "#e5735c", o2: "#c4563f", t: "#3b2a22", dim: "#6b5243" };
    const bins = new Array<number>(20).fill(0);
    offs.forEach((o) => {
      bins[Math.max(0, Math.min(19, Math.floor((o + 100) / 10)))]!++;
    });
    const mx = Math.max(1, ...bins),
      bw = wid / 20;
    x.font = `600 12px ${FN}`;
    bins.forEach((n, i) => {
      const h = ((hei - 34) * n) / mx,
        inP = i >= 6 && i < 14,
        gr = x.createLinearGradient(0, hei - 16 - h, 0, hei - 16);
      gr.addColorStop(0, inP ? col.a : col.o1);
      gr.addColorStop(1, inP ? col.b : col.o2);
      x.fillStyle = gr;
      x.beginPath();
      x.roundRect(i * bw + 2, hei - 16 - h, bw - 4, Math.max(h, 0), Nt ? 2 : 5);
      x.fill();
      if (n) {
        x.fillStyle = col.t;
        x.textAlign = "center";
        x.fillText(String(n), i * bw + bw / 2, hei - 20 - h);
      }
    });
    x.strokeStyle = col.dim;
    x.setLineDash([3, 3]);
    [-40, 40].forEach((v) => {
      const px = ((v + 100) / 200) * wid;
      x.beginPath();
      x.moveTo(px, 0);
      x.lineTo(px, hei - 16);
      x.stroke();
    });
    x.setLineDash([]);
    x.fillStyle = col.dim;
    (
      [
        [-100, "−100 early"],
        [0, "0"],
        [100, "late +100"],
      ] as const
    ).forEach(([v, t]) => {
      x.textAlign = v < 0 ? "left" : v > 0 ? "right" : "center";
      x.fillText(t, ((v + 100) / 200) * wid, hei - 3);
    });
  }

  function render() {
    const p = S.phase,
      vis = p === "calibrate" && cal.mode === "visual" && cal.state !== "idle";
    S.visualPad = p === "calibrate" && cal.mode === "visual";
    veil.classList.toggle("visual", vis);
    if (p === "play") {
      veil.hidden = true;
      shownPhase = p;
      syncControls();
      return;
    }
    veil.hidden = false;
    card.innerHTML = p === "start" ? startCard() : p === "paused" ? pauseCard() : p === "calibrate" ? calCard() : resultsCard();
    if (p !== shownPhase) {
      card.classList.remove("pop");
      void card.offsetWidth;
      card.classList.add("pop");
    }
    shownPhase = p;
    if (p === "results" && results) drawHist(card.querySelector<HTMLCanvasElement>(".hist")!, results.offsetsMs);
    syncControls();
  }
  function syncControls() {
    const o = (t: Theme) => (t === "night" ? "paper" : "night") as Theme;
    root.dataset.theme = S.theme;
    root.dataset.layout = S.layout;
    root.querySelector<HTMLElement>('[data-act="theme"]')!.innerHTML =
      `<span>Theme</span><b>${THEME_NAME[S.theme]}</b><span>→ ${THEME_NAME[o(S.theme)]}</span><kbd>T</kbd>`;
    root.querySelector<HTMLElement>('[data-act="layout"]')!.innerHTML =
      `<span>Layout</span><b>${LAYOUT_NAME[S.layout]}</b><span>→ ${LAYOUT_NAME[S.layout === "drum" ? "highway" : "drum"]}</span>`;
    root.querySelector<HTMLElement>('[data-act="pause"]')!.hidden = S.phase !== "play";
  }

  const finishCal = (result: CalibrationResult | null) => {
    cal.result = result;
  };
  function click(e: Event) {
    const t = e.target as HTMLElement;
    const lay = t.closest<HTMLElement>("[data-pick-layout]");
    if (lay) {
      ctl.userSetLayout(lay.dataset.pickLayout as Layout);
      return;
    }
    const th = t.closest<HTMLElement>("[data-pick-theme]");
    if (th) {
      ctl.userSetTheme(th.dataset.pickTheme as Theme);
      return;
    }
    const mode = t.closest<HTMLElement>("[data-mode]");
    if (mode) {
      cal.mode = mode.dataset.mode as CalMode;
      cal.state = "idle";
      cal.status = "";
      cal.taps.fill(null);
      finishCal(null);
      render();
      return;
    }
    const b = t.closest<HTMLElement>("[data-act]");
    if (!b) return;
    (b as HTMLButtonElement).blur?.();
    const pre = cal.mode === "audio" ? "calibrate" : "visual-calibrate";
    switch (b.dataset.act) {
      case "theme":
        ctl.userSetTheme(S.theme === "night" ? "paper" : "night");
        break;
      case "layout":
        ctl.userSetLayout(S.layout === "drum" ? "highway" : "drum");
        break;
      case "pause":
        ctl.userPause();
        break;
      case "resume":
        ctl.userResume();
        break;
      case "restart":
        ctl.userRestart();
        break;
      case "menu":
        ctl.userMenu();
        break;
      case "start":
        ctl.userStart();
        break;
      case "calibrate":
        cal.state = "idle";
        cal.status = "";
        cal.taps.fill(null);
        finishCal(null);
        ctl.setPhase("calibrate");
        break;
      case "cal-start":
      case "vcal-start":
        cal.state = "running";
        cal.taps.fill(null);
        cal.status = "Getting ready…";
        finishCal(null);
        render();
        ctl.emit(`${pre}:start` as EventName, {} as never);
        break;
      case "cal-cancel":
        cal.state = "idle";
        cal.status = "";
        render();
        ctl.emit(`${pre}:cancel` as EventName, {} as never);
        break;
      case "cal-retry":
        cal.state = "running";
        cal.taps.fill(null);
        cal.status = "One more time…";
        finishCal(null);
        render();
        ctl.emit(`${pre}:retry` as EventName, {} as never);
        break;
      case "cal-apply":
      case "cal-force":
        // an unstable result is applied only through Apply anyway (cal-force); the card does not offer Apply for it
        if (cal.result && (b.dataset.act === "cal-force" || cal.result.stable !== false)) {
          cal.applied[cal.mode] = cal.result;
          const r = cal.result;
          cal.state = "idle";
          cal.status = "";
          render();
          ctl.emit(`${pre}:apply` as EventName, { ...r, ...(r.stable === false ? { forced: true } : {}) } as never);
        }
        break;
      case "cal-back":
        cal.state = "idle";
        ctl.setPhase("start");
        break;
    }
  }
  root.addEventListener("click", click);

  return {
    root,
    scene,
    render,
    syncControls,
    setReadout(rows) {
      readout.hidden = rows.length === 0;
      const dl = readout.querySelector("dl")!;
      dl.textContent = "";
      for (const r of rows) {
        const dt = document.createElement("dt"),
          dd = document.createElement("dd");
        dt.textContent = r.label;
        dd.textContent = r.value;
        dl.append(dt, dd);
      }
    },
    setResults(r) {
      results = r;
    },
    setStatus(text) {
      cal.status = text;
      if (S.phase === "calibrate") {
        const el = card.querySelector(".status");
        if (el) el.textContent = text;
      }
    },
    tap(index, offsetMs) {
      if (index < 0 || index >= 8) return;
      cal.taps[index] = offsetMs;
      if (cal.state === "idle") cal.state = "running";
      if (S.phase === "calibrate") {
        const cells = card.querySelectorAll<HTMLElement>(".tap");
        const c = cells[index];
        if (c) {
          c.classList.add("on");
          c.querySelector("b")!.textContent = sgn(offsetMs);
        } else render();
      }
    },
    calResult(r) {
      cal.result = r;
      cal.state = "result";
      cal.status = r.stable === false ? "Unstable, retry recommended" : "Done";
      if (S.phase === "calibrate") render();
    },
    destroy() {
      root.removeEventListener("click", click);
      root.classList.remove("rg");
      root.textContent = "";
    },
  };
}
