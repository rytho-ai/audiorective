import { audiblePosition, latencyParts } from "../../audible-position";
import { mcpStatus } from "../mcp/bridge";
import { effect } from "@audiorective/core";
import type { App } from "../../app";
import { h, disposer } from "../../dom";
import { toast } from "../../io/toast";
import { SNAP_STEPS, barStartBeat } from "../../layout";
import { t } from "../../i18n";
import { barCounter, setSignature, setTempoAtBeat, timeCounter } from "../../music";
import { createRecording } from "../record/recording";
import { mountRecordSettings } from "../record/panel";
import { recordPhase } from "../record/state";
import { setLoopRegion } from "../arrange/loop-region";
import { mountMetronome } from "./metronome";
import { attachSlider } from "../../motion";
import "./transport.css";

const svg = (path: string) => {
  const wrap = document.createElement("span");
  wrap.innerHTML = `<svg viewBox="0 0 16 16" aria-hidden="true">${path}</svg>`;
  return wrap.firstElementChild!;
};
const ICON = {
  home: '<path d="M3 2h2v12H3zM13 2v12L6 8z"/>',
  play: '<path d="M4 2l10 6-10 6z"/>',
  pause: '<path d="M3 2h4v12H3zM9 2h4v12H9z"/>',
  stop: '<path d="M3 3h10v10H3z"/>',
  rec: '<circle cx="8" cy="8" r="5"/>',
  gear: '<path d="M8 5.6a2.4 2.4 0 1 0 0 4.8 2.4 2.4 0 0 0 0-4.8zM7 1h2l.4 1.9 1.2.5 1.6-1.1 1.4 1.4-1.1 1.6.5 1.2L15 7v2l-1.9.4-.5 1.2 1.1 1.6-1.4 1.4-1.6-1.1-1.2.5L9 15H7l-.4-1.9-1.2-.5-1.6 1.1-1.4-1.4 1.1-1.6-.5-1.2L1 9V7l1.9-.4.5-1.2-1.1-1.6 1.4-1.4 1.6 1.1 1.2-.5z" fill-rule="evenodd"/>',
  metro:
    '<path d="M6 1.5h4l2.5 13h-9zM8 12 11 4" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round" stroke-linecap="round"/>',
  fit: '<path d="M2 6V2h4M14 6V2h-4M2 10v4h4M14 10v4h-4" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/>',
};

export function mountTransport(root: HTMLElement, app: App): () => void {
  const d = disposer();
  const ws = app.ws;
  const recording = createRecording(app);

  // ---- commands (phase 0: transport + undo/redo)
  const isPlaying = () => ws.transport.state.value === "playing";
  app.commands.register(
    "transport.toggle",
    () => t("transport.cmd.toggle"),
    async () => {
      if (recordPhase.value === "recording")
        await recording.toggle(); // Space ends a take rather than pausing under it
      else if (isPlaying()) ws.pause();
      else {
        await app.ctx.resume();
        await ws.play();
      }
    },
  );
  app.commands.register(
    "transport.stop",
    () => t("transport.cmd.stop"),
    async () => {
      // close the take first so the stop is one gesture; a take also closes correctly when the clock stops under it
      if (recordPhase.value === "recording") await recording.toggle();
      ws.stop();
    },
  );
  app.commands.register(
    "transport.home",
    () => t("transport.cmd.home"),
    () => ws.seek(0),
  );
  app.commands.register(
    "transport.loop",
    () => t("transport.cmd.loop"),
    () => toggleLoop(),
  );
  // edit.undo / edit.redo are registered once, in io/history.ts (Cmd+Z undoes the newest step of anyone)
  app.commands.register(
    "record.toggle",
    () => t("transport.cmd.record"),
    () => recording.toggle(),
  );
  app.commands.register(
    "settings.toggle",
    () => t("transport.cmd.settings"),
    () => {
      app.ui.side.value = app.ui.side.value === "settings" ? "none" : "settings";
    },
  );
  app.commands.bind("Mod+Comma", "settings.toggle");

  function toggleLoop() {
    if (!ws.loop.cells.region.value) {
      setLoopRegion(app, { startBeat: barStartBeat(app.project, 17), endBeat: barStartBeat(app.project, 25) }, t("transport.edit.setLoop"));
    }
    ws.loop.setEnabled(!ws.loop.cells.enabled.value);
  }

  // ---- buttons
  const iconBtn = (cls: string, icon: string, title: string, onclick: () => void) =>
    h("button", { class: `icon-btn ${cls}`, title, "aria-label": title, onclick }, svg(icon));
  const homeBtn = iconBtn("", ICON.home, t("transport.home"), () => app.commands.run("transport.home"));
  const playBtn = iconBtn("primary", ICON.play, t("transport.play"), () => app.commands.run("transport.toggle"));
  const stopBtn = iconBtn("", ICON.stop, t("transport.stop"), () => app.commands.run("transport.stop"));
  const recBtn = iconBtn("rec", ICON.rec, t("transport.record"), () => app.commands.run("record.toggle"));
  recBtn.style.color = "var(--danger)";
  playBtn.dataset.role = "play";
  homeBtn.dataset.role = "home";
  stopBtn.dataset.role = "stop";
  recBtn.dataset.role = "record";

  // record settings popover (input source, count-in, loop takes) + record button state
  const recSettings = mountRecordSettings(app);
  recSettings.button.classList.add("icon-btn");
  recSettings.button.classList.remove("pill", "sm");
  recSettings.button.setAttribute("aria-label", t("transport.recordSettings"));
  recSettings.button.replaceChildren(svg(ICON.gear));
  d.add(recSettings.dispose);
  d.add(
    effect(() => {
      const phase = recordPhase.value;
      recBtn.classList.toggle("on", phase !== "idle");
      recBtn.classList.toggle("counting", phase === "count-in");
    }),
  );

  // ---- readouts
  const barEl = h("span", { class: "counter", "data-counter": "bar" }, "1.1.1");
  const timeEl = h("span", { class: "counter", "data-counter": "time" }, "0:00.0");
  const latencyEl = h("span", { class: "latency-readout", "data-role": "latency" }, t("transport.latency", { ms: "--" }));
  const bpmEl = h("button", { class: "counter", "data-counter": "bpm", title: t("transport.bpmTitle") }, "120");
  const sigEl = h("button", { class: "counter", "data-counter": "sig", title: t("transport.sigTitle") }, "4/4");
  const cell = (label: string, el: HTMLElement) => h("div", { class: "cell" }, h("span", { class: "label-sm" }, label), el);

  function editInline(el: HTMLElement, initial: string, onCommit: (value: string) => void) {
    const input = h("input", { class: "counter", value: initial, size: 6 }) as HTMLInputElement;
    el.replaceWith(input);
    input.focus();
    input.select();
    let done = false;
    const finish = (commit: boolean) => {
      if (done) return;
      done = true;
      input.replaceWith(el);
      if (commit) onCommit(input.value.trim());
    };
    input.addEventListener("keydown", (e) => {
      e.stopPropagation();
      if (e.key === "Enter") finish(true);
      else if (e.key === "Escape") finish(false);
    });
    input.addEventListener("blur", () => finish(true));
  }

  const beatNow = () => app.project.tempoMap.secondsToBeat(ws.position);
  bpmEl.addEventListener("click", () =>
    editInline(bpmEl, bpmEl.textContent ?? "120", (v) => {
      const bpm = Number(v);
      if (!v || !Number.isFinite(bpm) || bpm < 20 || bpm > 400) {
        toast(t("transport.bpmRange"), "warn");
        return;
      }
      // keep the playhead on the same beat: the new tempo moves that beat to different seconds
      const beat = beatNow();
      const wasPlaying = isPlaying();
      app.project.edit(t("transport.edit.bpm"), () => setTempoAtBeat(app.project, beat, bpm), { author: app.author });
      if (wasPlaying || ws.position > 0) ws.seek(app.project.tempoMap.beatToSeconds(beat));
    }),
  );
  sigEl.addEventListener("click", () =>
    editInline(sigEl, sigEl.textContent ?? "4/4", (v) => {
      const m = /^(\d{1,2})\s*\/\s*(\d{1,2})$/.exec(v);
      if (!m) return;
      const num = Number(m[1]);
      const den = Number(m[2]);
      if (num < 1 || ![1, 2, 4, 8, 16, 32].includes(den)) return;
      app.project.edit(t("transport.edit.signature"), () => setSignature(app.project, num, den), { author: app.author });
    }),
  );

  // ---- pills
  const loopBtn = h("button", { class: "pill", "data-role": "loop", title: t("transport.loopTitle"), onclick: toggleLoop }, t("transport.loop"));
  const snapSmall = h("small", {}, "1/4");
  const snapBtn = h(
    "button",
    {
      class: "pill",
      "data-role": "snap",
      title: t("transport.snapTitle"),
      onclick: () => {
        const i = SNAP_STEPS.findIndex((s) => s.beats === app.ui.snap.value);
        app.ui.snap.value = SNAP_STEPS[(i + 1) % SNAP_STEPS.length]!.beats;
      },
    },
    h("span", {}, t("transport.snap")),
    snapSmall,
  );
  const metroBtn = h(
    "button",
    {
      class: "icon-btn metro-btn",
      "data-role": "metronome",
      title: t("transport.metronome"),
      "aria-label": t("transport.metronome"),
      onclick: () => (app.ui.metronome.value = !app.ui.metronome.value),
    },
    svg(ICON.metro),
  );

  const views: Array<["arrange" | "session" | "mixer", string]> = [
    ["arrange", t("transport.view.arrange")],
    ["session", t("transport.view.session")],
    ["mixer", t("transport.view.mixer")],
  ];
  const viewBtns = views.map(([key, label]) =>
    h("button", { class: "pill sm", "data-view": key, text: label, onclick: () => (app.ui.view.value = key) }),
  );
  const statusEl = h("span", { class: "status", "data-role": "status" }, "");
  const zoom = (factor: number) => () => (app.ui.pxPerBeat.value = Math.min(80, Math.max(1.5, app.ui.pxPerBeat.value * factor)));
  const zoomOut = h("button", { class: "icon-btn zoom-btn", title: t("transport.zoomOut"), onclick: zoom(1 / 1.35) }, "−");
  const zoomIn = h("button", { class: "icon-btn zoom-btn", title: t("transport.zoomIn"), onclick: zoom(1.35) }, "+");
  const zoomAll = h(
    "button",
    {
      class: "icon-btn zoom-btn",
      "data-role": "zoom-all",
      title: t("transport.zoomAll"),
      "aria-label": t("transport.zoomAll"),
      onclick: () => app.commands.run("view.zoomAll"),
    },
    svg(ICON.fit),
  );
  const assistantBtn = h(
    "button",
    { class: "pill sm", "data-side": "assistant", onclick: () => (app.ui.side.value = app.ui.side.value === "assistant" ? "none" : "assistant") },
    t("transport.assistant"),
  );
  const browserBtn = h(
    "button",
    { class: "pill sm", "data-side": "browser", onclick: () => (app.ui.side.value = app.ui.side.value === "browser" ? "none" : "browser") },
    t("transport.browser"),
  );

  const settingsBtn = h(
    "button",
    {
      class: "pill sm settings-btn",
      "data-side": "settings",
      title: t("transport.settingsTitle"),
      "aria-label": t("transport.settings"),
      onclick: () => app.commands.run("settings.toggle"),
    },
    svg(ICON.gear),
    t("transport.settings"),
  );
  // an external agent is connected (設定 > 外部 agent): a quiet chip in the agent colour that opens the settings
  const mcpChip = h(
    "button",
    { class: "pill sm mcp-chip", "data-role": "mcp-chip", hidden: "", onclick: () => (app.ui.side.value = "settings") },
    h("span", { class: "mcp-dot" }),
    h("span", { class: "mcp-chip-label" }),
  );
  d.add(
    effect(() => {
      const on = mcpStatus.value.state === "connected";
      mcpChip.hidden = !on;
      mcpChip.querySelector(".mcp-chip-label")!.textContent = t("mcp.chip");
      mcpChip.title = t("mcp.chip.tip");
    }),
  );
  const viewSwitch = h("div", { class: "view-switch" }, ...viewBtns);
  d.add(attachSlider(viewSwitch));
  root.append(
    h(
      "div",
      { class: "transport" },
      h("div", { class: "group" }, homeBtn, playBtn, stopBtn, recBtn, recSettings.button),
      h(
        "div",
        { class: "readout" },
        cell(t("transport.bar"), barEl),
        cell(t("transport.time"), timeEl),
        cell("BPM", bpmEl),
        cell(t("transport.signature"), sigEl),
      ),
      h("div", { class: "group" }, loopBtn, snapBtn, metroBtn),
      viewSwitch,
      h("span", { class: "spacer" }),
      latencyEl,
      statusEl,
      h("div", { class: "group" }, zoomOut, zoomIn, zoomAll),
      h("div", { class: "group" }, mcpChip, assistantBtn, browserBtn, settingsBtn),
    ),
  );

  // ---- reactive state -> DOM
  d.add(
    effect(() => {
      const playing = ws.transport.state.value === "playing";
      playBtn.firstElementChild!.innerHTML = playing ? ICON.pause : ICON.play;
      playBtn.dataset.playing = String(playing);
      playBtn.title = playing ? t("transport.pause") : t("transport.play");
      playBtn.setAttribute("aria-label", playBtn.title);
    }),
  );
  d.add(
    effect(() => {
      loopBtn.setAttribute("aria-pressed", String(ws.loop.cells.enabled.value));
    }),
  );
  d.add(
    effect(() => {
      const beats = app.ui.snap.value;
      snapSmall.textContent = SNAP_STEPS.find((s) => s.beats === beats)?.label ?? `${beats}`;
    }),
  );
  d.add(
    effect(() => {
      metroBtn.setAttribute("aria-pressed", String(app.ui.metronome.value));
    }),
  );
  d.add(
    effect(() => {
      const v = app.ui.view.value;
      viewBtns.forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.view === v)));
    }),
  );
  d.add(
    effect(() => {
      const s = app.ui.side.value;
      assistantBtn.setAttribute("aria-pressed", String(s === "assistant"));
      browserBtn.setAttribute("aria-pressed", String(s === "browser"));
      settingsBtn.setAttribute("aria-pressed", String(s === "settings"));
    }),
  );
  d.add(
    effect(() => {
      const p = app.project;
      const tracks = p.tracks.filter((t) => t.kind !== "bus").length;
      const bars = p.meterMap.beatToBar(Math.max(0, p.tempoMap.secondsToBeat(ws.duration) - 1e-6)).bar;
      statusEl.textContent = t("transport.status", { tracks, bars: Math.max(1, bars) });
    }),
  );
  d.add(
    effect(() => {
      const [n, dn] = app.project.signature;
      if (sigEl.isConnected) sigEl.textContent = `${n}/${dn}`;
    }),
  );

  // ---- per-frame counters
  let raf = 0;
  const frame = () => {
    const p = app.project;
    const sec = audiblePosition(app);
    const bar = barCounter(p, sec);
    if (barEl.textContent !== bar) barEl.textContent = bar;
    const lat = latencyParts(app);
    const latText = t("transport.latency", { ms: Math.round(lat.total * 1000) });
    if (latencyEl.textContent !== latText) {
      latencyEl.textContent = latText;
      const ms = (v: number) => Math.round(v * 10) / 10;
      latencyEl.title = t("transport.latencyTitle", {
        total: ms(lat.total * 1000),
        buffer: ms(lat.base * 1000),
        out: ms(lat.out * 1000),
        comp: ms(lat.graph * 1000),
      });
    }
    const clock = timeCounter(sec);
    if (timeEl.textContent !== clock) timeEl.textContent = clock;
    if (bpmEl.isConnected) {
      const bpm = String(Math.round(p.tempoMap.bpmAtBeat(p.tempoMap.secondsToBeat(sec)) * 100) / 100);
      if (bpmEl.textContent !== bpm) bpmEl.textContent = bpm;
    }
    raf = requestAnimationFrame(frame);
  };
  raf = requestAnimationFrame(frame);
  d.add(() => cancelAnimationFrame(raf));

  d.add(mountMetronome(app));
  return () => d.run();
}
