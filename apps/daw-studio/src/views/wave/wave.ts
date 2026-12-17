import { cell, effect, readonlyCell, untracked, type Cell } from "@audiorective/core";
import type { AutomationPoint } from "@audiorective/core/automation";
import { mountWaveform, type WaveformHandle } from "@audiorective/widgets/waveform";
import { createAutomationOverlay, createWarpMarkers, mountClipEnvelopeEditor } from "@audiorective/widgets";
import { audioClipTimeMap, unityClipEnvelope, type AudioClip, type ClipStretchAnchor } from "@audiorective/daw/project";
import { selectionFor } from "@audiorective/daw/selection";
import type { App } from "../../app";
import { h, disposer } from "../../dom";
import { listenControls } from "../editors/listen";
import { audioAuditionSeconds, watchAudition } from "../editors/audition-cursor";
import { trackColor } from "../../colors";
import { findClip } from "../arrange/edit";
import { setEnvelope } from "../arrange/clip-audio";
import { stretchEngine } from "./stretch-engine";
import { buildBeats } from "./beats";
import { buildWarp } from "./warp";
import { tabMap } from "./tab-map";
import { audioSeconds } from "../../clip-units";
import { clipSpanBeats } from "../../layout";
import { buildChords } from "./chords";
import { buildOnsets } from "./onsets";
import "./wave.css";
import { t as t_ } from "../../i18n";

/** The active overlay tool survives the rebuild a stretch or trim causes (the tab is rebuilt for the new clip). */
let lastTool: "gain" | "warp" | null = null;
const noPoints: readonly AutomationPoint[] = Object.freeze([]);

/** Zoom / scroll / height of each clip's editor, kept for the session so reopening a clip lands where it was left. */
const viewStates = new Map<string, { zoom: number; scroll: number; amp: number }>();

interface Open {
  clip: AudioClip;
  trackId: string;
}

/** The audio clip the tab edits: the single selected audio clip, else the one last opened. */
function target(app: App): Open | null {
  const { clipIds, openClipId } = selectionFor(app.project).state.value;
  const id = clipIds.length === 1 ? clipIds[0]! : clipIds.length === 0 ? openClipId : null;
  const found = id ? findClip(app.project, id) : null;
  return found?.clip.kind === "audio" ? { clip: found.clip, trackId: found.trackId } : null;
}

export function mountWave(root: HTMLElement, app: App): () => void {
  const d = disposer();
  const host = h("div", { class: "wv" });
  root.append(host);
  d.add(() => host.remove());

  let dispose: (() => void) | null = null;
  let key = "";
  d.add(
    effect(() => {
      const project = app.project; // tracked: New / Open
      project.cells.revision.value; // tracked: trims, stretches, envelope edits
      const found = target(app);
      const c = found?.clip;
      const sig = c
        ? [
            c.id,
            c.time,
            c.duration,
            c.sampleRate,
            c.media ? `${c.startFrame}:${c.frameCount}` : (c.channels?.[0]?.length ?? 0),
            c.stretch?.ratio,
            JSON.stringify(c.stretch?.anchors ?? []),
            c.warp ? `${c.warp.mode}:${c.warp.markers.map((m) => `${m.source},${m.beat}`).join(";")}` : "",
            JSON.stringify(c.loop ?? null),
          ].join("|")
        : "none";
      if (sig === key) return;
      key = sig;
      untracked(() => {
        dispose?.();
        host.replaceChildren();
        try {
          dispose = found ? build(host, app, found) : empty(host, app);
        } catch (e) {
          console.error("wave tab failed", e);
          host.replaceChildren(
            h(
              "div",
              { class: "ed-empty" },
              h("div", { class: "ed-empty-body" }, h("strong", {}, t_("wave.failed")), h("span", {}, String(e instanceof Error ? e.message : e))),
            ),
          );
          dispose = null;
        }
      });
    }),
  );
  d.add(() => dispose?.());
  return () => d.run();
}

function empty(host: HTMLElement, app: App): () => void {
  const sel = selectionFor(app.project);
  const links = app.project.tracks
    .filter((t) => t.kind === "audio")
    .map((t) => ({ t, clip: [...t.clips].filter((c) => c.kind === "audio").sort((a, b) => a.time - b.time)[0] }))
    .filter((x) => x.clip)
    .map(({ t, clip }) =>
      h(
        "button",
        {
          class: "pill sm",
          title: t_("wave.open.first", { name: t.name }),
          onclick: () => {
            app.ui.selectedTrackId.value = t.id;
            sel.selectTrack(t.id);
            sel.selectClips([clip!.id]);
            sel.openClip(clip!.id);
          },
        },
        h("span", { class: "wv-dot", style: { background: trackColor(app.project, t.id) } }),
        t.name,
      ),
    );
  const el = h(
    "div",
    { class: "ed-empty" },
    h(
      "div",
      { class: "ed-empty-body" },
      h("strong", {}, t_("wave.title")),
      h("span", {}, t_("wave.empty.hint")),
      links.length ? h("div", { class: "ed-links" }, h("span", { class: "section-label" }, t_("wave.open.or")), ...links.slice(0, 6)) : null,
    ),
  );
  host.append(el);
  return () => el.remove();
}

function build(host: HTMLElement, app: App, { clip, trackId }: Open): () => void {
  const d = disposer();
  const project = app.project;
  const ws = app.ws;
  const fresh = (): AudioClip => {
    project.cells.revision.value;
    const f = findClip(project, clip.id);
    return f?.clip.kind === "audio" ? f.clip : clip;
  };
  const fail = (e: unknown) => console.warn("wave:", e);

  const wrap = h("div", { class: "wv-body" });
  wrap.style.setProperty("--wv-track", trackColor(project, trackId));
  host.append(wrap);
  d.add(() => wrap.remove());

  // ---------- waveform ----------
  const mount = h("div", { class: "wv-wave" });
  let wave: WaveformHandle;
  if (clip.media) {
    wave = mountWaveform(mount, {
      data: { min: new Float32Array(1), max: new Float32Array(1), duration: audioSeconds(clip) },
      label: t_("wave.clip.label"),
    });
    const media = clip.media;
    void media
      .peaks(clip.startFrame, clip.frameCount)
      .then((peaks) => {
        if (disposed) return;
        wave.setData(peaks);
        restoreView();
      })
      .catch(fail);
  } else {
    const buffer = app.ctx.createBuffer(clip.channels.length, clip.channels[0]!.length, clip.sampleRate);
    clip.channels.forEach((samples, i) => buffer.copyToChannel(new Float32Array(samples), i));
    wave = mountWaveform(mount, { data: buffer, label: t_("wave.clip.label") });
  }
  let disposed = false;
  const saved = viewStates.get(clip.id);
  function restoreView() {
    if (!saved) return;
    wave.setZoom(Math.min(128, saved.zoom));
    wave.scrollTo(saved.scroll);
    wave.setAmplitudeZoom(saved.amp);
    syncAmp();
  }
  d.add(() => {
    disposed = true;
    const v = wave.getViewport();
    if (v.width > 0 && v.pixelsPerSecond > 0 && audioSeconds(clip) > 0)
      viewStates.set(clip.id, {
        zoom: (v.pixelsPerSecond * audioSeconds(clip)) / v.width,
        scroll: v.scrollLeft / v.pixelsPerSecond,
        amp: wave.getAmplitudeZoom(),
      });
    wave.dispose();
  });

  // ---------- header ----------
  const name = h("strong", {}, project.clipName(clip.id) || t_("wave.clip.fallback"));
  const span = h(
    "span",
    { class: "wv-meta" },
    `${project.clipTimeSeconds(clip).toFixed(2)}–${project.clipTimeSeconds(clip, clip.duration).toFixed(2)} s`,
  );
  const toolbar = mount.querySelector<HTMLElement>(".ar-toolbar");
  const zoomGroup = h("div", { class: "wv-group" }, h("small", {}, t_("wave.time")));
  if (toolbar) {
    for (const b of Array.from(toolbar.querySelectorAll<HTMLButtonElement>("button"))) {
      const zin = b.dataset.testid === "zoom-in";
      b.className = "icon-btn sm";
      b.title = b.ariaLabel = zin ? t_("wave.zoom.in") : t_("wave.zoom.out");
      zoomGroup.append(b);
    }
    toolbar.remove();
  }
  const amp = h("span", { class: "wv-readout", "aria-live": "polite" });
  const ampOut = h("button", {
    class: "icon-btn sm",
    title: t_("wave.amp.out.title"),
    "aria-label": t_("wave.amp.out.aria"),
    text: "−",
    "data-role": "amp-out",
  });
  const ampIn = h("button", {
    class: "icon-btn sm",
    title: t_("wave.amp.in.title"),
    "aria-label": t_("wave.amp.in.aria"),
    text: "+",
    "data-role": "amp-in",
  });
  function syncAmp() {
    const v = wave.getAmplitudeZoom();
    amp.textContent = `${v}×`;
    ampOut.disabled = v <= 1;
    ampIn.disabled = v >= 32;
  }
  ampOut.onclick = () => (wave.setAmplitudeZoom(Math.max(1, wave.getAmplitudeZoom() / 4)), syncAmp());
  ampIn.onclick = () => (wave.setAmplitudeZoom(Math.min(32, wave.getAmplitudeZoom() * 4)), syncAmp());
  syncAmp();
  if (!clip.media) restoreView();
  const ampGroup = h("div", { class: "wv-group" }, h("small", {}, t_("wave.amp")), ampOut, ampIn, amp);

  // ---------- clip gain automation ----------
  const tool = cell<"gain" | "warp" | null>(clip.warp && lastTool === "warp" ? null : lastTool);
  d.add(effect(() => void (lastTool = tool.value)));
  const points = readonlyCell(() => fresh().gainAutomation?.points ?? noPoints);
  const map = tabMap(clip);
  const start = () => fresh().gainAutomation?.sourceStart ?? 0;
  const autoBtn = h("button", {
    class: "pill sm",
    "data-role": "gain-auto",
    text: t_("wave.auto"),
    title: t_("wave.auto.title"),
    onclick: () => (tool.value = tool.value === "gain" ? null : "gain"),
  });
  let gainAttach: ReturnType<WaveformHandle["attach"]> | undefined;
  d.add(
    effect(() => {
      const on = tool.value === "gain";
      untracked(() => {
        autoBtn.setAttribute("aria-pressed", String(on));
        if (on && !gainAttach) {
          gainAttach = wave.attach(
            createAutomationOverlay({
              points,
              fromView: (t) => start() + map.outputToSource(t),
              toView: (t) => map.sourceToOutput(t - start()),
              viewBreakpoints: clip.stretch?.anchors?.map(({ outputFrame }) => outputFrame / clip.sampleRate),
              defaultValue: 1,
              maxValue: points.value.reduce((m, p) => Math.max(m, p.value), 2),
              label: t_("wave.auto.points"),
              snap: (t) => Math.round(t * 100) / 100,
              onCommit: (next) => {
                project.edit(t_("wave.auto.edit"), () => project.setAudioClipGainAutomation(clip.id, next), { author: app.author });
                void ws.flush().catch(fail);
              },
            }),
          );
        } else if (!on && gainAttach) {
          gainAttach.dispose();
          gainAttach = undefined;
        }
      });
    }),
  );

  // ---------- audition ----------
  const auditionBtn = h("button", {
    class: "pill sm",
    "data-role": "audition-clip",
    title: t_("wave.audition.title"),
    onclick: async () => {
      try {
        if (ws.cells.auditioningClip.value === clip.id) ws.stopClipAudition();
        else await ws.auditionAudioClip(clip.id);
      } catch (e) {
        fail(e);
      }
    },
  });
  d.add(
    effect(() => {
      const on = ws.cells.auditioningClip.value === clip.id;
      auditionBtn.textContent = on ? t_("wave.audition.stop") : t_("wave.audition.start");
      auditionBtn.setAttribute("aria-pressed", String(on));
    }),
  );
  d.add(() => {
    if (ws.cells.auditioningClip.value === clip.id) ws.stopClipAudition();
  });

  // the waveform's own playhead is free (the arrangement playhead is not drawn here): it follows a running clip or range audition
  d.add(watchAudition(app, audioAuditionSeconds(app, clip, trackId), (seconds) => wave.setPlayhead(seconds)));

  const listen = listenControls(app, () => {
    const f = findClip(project, clip.id);
    if (!f || f.clip.kind !== "audio") return null;
    const { start, end } = clipSpanBeats(project, f.clip);
    return { clipId: clip.id, trackId: f.trackId, startBeat: start, endBeat: end };
  });
  d.add(listen.dispose);
  wrap.append(
    h(
      "div",
      { class: "wv-header" },
      h("div", { class: "wv-title" }, h("span", { class: "wv-dot" }), name),
      span,
      h("span", { class: "wv-sep" }),
      zoomGroup,
      ampGroup,
      h("span", { class: "spacer" }),
      autoBtn,
      listen.el,
      auditionBtn,
    ),
  );

  // ---------- envelope + stretch row ----------
  const row = h("div", { class: "wv-row" });
  const warpRow = h("div", { class: "wv-warprow", "data-role": "warp-row" });
  const warpStrip = h("div", { class: "wv-warpstrip", "data-role": "warp-strip", role: "group", hidden: true });
  const beatRow = h("div", { class: "wv-beatrow", "data-role": "beat-row" });
  const ruler = h("div", { class: "wv-ruler", "data-role": "beat-ruler", role: "img", hidden: true });
  const onsetRow = h("div", { class: "wv-onsetrow", "data-role": "onset-row" });
  const onsetStrip = h("div", { class: "wv-onset-strip", "data-role": "onset-strip", role: "group", tabindex: "0", hidden: true });
  const chordRow = h("div", { class: "wv-chordrow", "data-role": "chord-row" });
  const chordStrip = h("div", { class: "wv-chord-strip", "data-role": "chord-strip", role: "group", hidden: true });
  // the two suggestion layers (transients, chords) share one line when it is wide enough, so the waveform keeps its height
  wrap.append(warpRow, warpStrip, row, beatRow, h("div", { class: "wv-pairrow" }, onsetRow, chordRow), ruler, onsetStrip, chordStrip, mount);
  const envHost = h("div", { class: "wv-env" });
  row.append(envHost);
  const env = mountClipEnvelopeEditor(envHost, {
    duration: () => audioSeconds(fresh()),
    envelope: readonlyCell(() => fresh().envelope ?? unityClipEnvelope),
    labels: { gain: t_("wave.env.gain"), fadeIn: t_("wave.env.fadeIn"), fadeOut: t_("wave.env.fadeOut") },
    onChange: (e) => {
      setEnvelope(app, [clip.id], e, t_("wave.env.edit"));
      void ws.flush().catch(fail);
    },
  });
  d.add(() => env.dispose());
  d.add(buildWarp({ app, clip, trackId, row: warpRow, strip: warpStrip, fail }));
  // The offline stretch (a fixed render at a ratio or through anchors) is for a clip that stays in seconds; a warped clip follows the tempo in real time instead.
  if (!clip.warp) {
    const stretch = buildStretch(row, app, clip, wave, tool, mount, fail);
    d.add(stretch.dispose);
  }
  d.add(buildBeats({ app, clip, trackId, wave, ruler, row: beatRow, fail }));

  d.add(buildOnsets({ app, clip, wave, strip: onsetStrip, row: onsetRow, fail }));
  d.add(buildChords({ app, clip, wave, strip: chordStrip, row: chordRow, fail }));

  d.add(() => gainAttach?.dispose());
  return () => d.run();
}

function buildStretch(
  row: HTMLElement,
  app: App,
  clip: AudioClip,
  wave: WaveformHandle,
  tool: ReturnType<typeof cell<"gain" | "warp" | null>>,
  waveRoot: HTMLElement,
  fail: (e: unknown) => void,
): { dispose: () => void; render: (value: number, points?: readonly ClipStretchAnchor[], label?: string) => Promise<void>; busy: Cell<boolean> } {
  const d = disposer();
  const { project, ws } = app;
  const map = audioClipTimeMap(clip);
  const anchors = clip.stretch?.anchors ?? [];

  const fileInput = h("input", { type: "file", accept: ".wasm,application/wasm", hidden: true });
  const engineBtn = h("button", { class: "pill sm", "data-role": "engine", onclick: () => fileInput.click() });
  fileInput.addEventListener("change", () => {
    const f = fileInput.files?.[0];
    fileInput.value = "";
    if (!f) return;
    mode.textContent = t_("wave.engine.loading");
    stretchEngine.loadRubberBand(f).then(update, (e) => {
      fail(e);
      update();
      mode.textContent = t_("wave.engine.failed", { message: String(e instanceof Error ? e.message : e) });
      mode.dataset.engine = "error";
    });
  });
  const defaultBtn = h("button", {
    class: "pill sm",
    "data-role": "engine-default",
    text: t_("wave.engine.default"),
    title: t_("wave.engine.default.title"),
    onclick: () => void stretchEngine.useDefault().then(update, fail),
  });
  const mode = h("span", { class: "wv-mode", "data-role": "stretch-mode" });
  const ratio = h("input", {
    type: "number",
    step: "0.01",
    min: "0.01",
    value: String(clip.stretch?.ratio ?? 1),
    "aria-label": t_("wave.ratio.aria"),
  }) as HTMLInputElement;
  const apply = h("button", { class: "pill sm", "data-role": "apply-ratio", text: t_("wave.ratio.apply") });
  const restore = h("button", { class: "pill sm", "data-role": "restore", text: t_("wave.restore"), hidden: !clip.stretch });
  const cancel = h("button", { class: "pill sm", text: t_("wave.cancel"), hidden: true });
  const warp = h("button", {
    class: "pill sm",
    "data-role": "warp",
    text: t_("wave.warp"),
    onclick: () => (tool.value = tool.value === "warp" ? null : "warp"),
  });
  const progress = h("span", { class: "wv-progress", hidden: true });
  // Headroom: the stretcher does not limit its float output (can overshoot ~+2.5 dB); the app adds no gain stage, so say so when it happens
  const peak = h("span", { class: "wv-mode", "data-role": "stretch-peak", "data-engine": "error", hidden: true });
  if (clip.stretch && clip.channels) {
    let max = 0;
    for (const ch of clip.channels) for (let i = 0; i < ch.length; i++) max = Math.max(max, Math.abs(ch[i]));
    if (max > 1) {
      peak.hidden = false;
      peak.textContent = t_("wave.peak.over", { db: `+${(20 * Math.log10(max)).toFixed(1)}` });
    }
  }
  row.append(
    h("span", { class: "wv-sep" }),
    h("label", { class: "wv-field" }, t_("wave.ratio"), ratio),
    apply,
    restore,
    warp,
    engineBtn,
    defaultBtn,
    fileInput,
    mode,
    peak,
    progress,
    cancel,
  );

  let job: AbortController | undefined;
  let disposed = false;
  const busy = cell(false);

  const update = () => {
    const eng = stretchEngine.active.value;
    const err = stretchEngine.error.value;
    const rb = eng?.kind === "rubberband";
    engineBtn.textContent = rb ? t_("wave.engine.change") : t_("wave.engine.load");
    engineBtn.title = rb ? eng.name : t_("wave.engine.pick");
    defaultBtn.hidden = !rb;
    mode.textContent = err
      ? t_("wave.engine.error", { message: err })
      : !eng
        ? t_("wave.engine.loading")
        : rb
          ? t_("wave.engine.mode.rb", { name: eng.name })
          : t_("wave.engine.mode.signalsmith");
    mode.dataset.engine = err ? "error" : String(!!eng);
    const v = ratio.valueAsNumber;
    apply.disabled = !!job || !Number.isFinite(v) || v <= 0 || v === (clip.stretch?.ratio ?? 1);
    restore.disabled = !!job;
    warp.disabled = !!job || clip.duration <= 0 || !eng;
    warp.title = eng ? t_("wave.warp.title.on") : err ? t_("wave.warp.title.off") : t_("wave.engine.loading");
    ratio.disabled = !!job;
    cancel.hidden = !job;
  };

  async function render(value: number, points: readonly ClipStretchAnchor[] = [], label?: string): Promise<void> {
    if (job) return;
    const focused = document.activeElement;
    const marker =
      focused instanceof HTMLButtonElement && focused.classList.contains("ar-warp-marker") && waveRoot.contains(focused)
        ? focused.dataset.sourceFrame
        : undefined;
    const ctl = new AbortController();
    job = ctl;
    busy.value = true;
    progress.hidden = false;
    progress.textContent = t_("wave.processing"); // the engine reports no progress: say so rather than fake a percentage
    update();
    try {
      const eng = await stretchEngine.ready();
      const prepared = await ws.prepareAudioClipStretch(clip.id, value, eng.processor, { signal: ctl.signal, anchors: points });
      if (!disposed && !ctl.signal.aborted) {
        project.edit(label ?? (value === 1 && !points.length ? t_("wave.stretch.restore") : t_("wave.stretch.edit")), () => void prepared.apply(), {
          author: app.author,
        });
        void ws.flush().catch(fail);
        // the tab rebuilds for the new clip; hand focus back to the marker the person was on
        if (marker !== undefined)
          requestAnimationFrame(() =>
            document.querySelector<HTMLButtonElement>(`.ar-warp-marker[data-source-frame="${CSS.escape(marker)}"]`)?.focus({ preventScroll: true }),
          );
      }
    } catch (e) {
      if (!disposed && !ctl.signal.aborted) {
        fail(e);
        mode.textContent = t_("wave.stretch.failed", { message: String(e instanceof Error ? e.message : e) });
        mode.dataset.engine = "error";
      }
    } finally {
      job = undefined;
      busy.value = false;
      progress.hidden = true;
      if (!disposed) {
        const msg = mode.dataset.engine === "error" ? mode.textContent : null;
        update();
        if (msg) ((mode.textContent = msg), (mode.dataset.engine = "error"));
      }
    }
  }

  ratio.addEventListener("input", update);
  apply.addEventListener("click", () => {
    const v = ratio.valueAsNumber;
    const outFrames = Math.round(map.sourceDuration * clip.sampleRate * v);
    const scale = outFrames / Math.round(clip.duration * clip.sampleRate);
    void render(
      v,
      anchors.map((p) => ({ ...p, outputFrame: Math.round(p.outputFrame * scale) })),
    );
  });
  restore.addEventListener("click", () => void render(1));
  cancel.addEventListener("click", () => job?.abort());
  d.add(effect(update));
  void stretchEngine.ready().catch(() => undefined); // start loading Signalsmith now: Warp and Apply are ready by the time they are used

  let attach: ReturnType<WaveformHandle["attach"]> | undefined;
  d.add(
    effect(() => {
      const on = tool.value === "warp";
      untracked(() => {
        warp.setAttribute("aria-pressed", String(on));
        if (on && !attach && clip.duration > 0) {
          attach = wave.attach(
            createWarpMarkers({
              sampleRate: clip.sampleRate,
              sourceFrames: Math.round(map.sourceDuration * clip.sampleRate),
              anchors: readonlyCell(() => anchors),
              sourceFrameAt: (t) => map.outputToSource(t) * clip.sampleRate,
              disabled: readonlyCell(() => busy.value || !stretchEngine.active.value),
              label: t_("wave.warp.label"),
              onCommit: (pts) => void render(clip.duration / map.sourceDuration, pts),
            }),
          );
        } else if (!on && attach) {
          attach.dispose();
          attach = undefined;
        }
      });
    }),
  );
  return {
    dispose: () => {
      disposed = true;
      job?.abort();
      attach?.dispose();
      d.run();
    },
    render,
    busy,
  };
}
