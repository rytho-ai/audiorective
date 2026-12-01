/** Export dialog: mix WAV (chunked render with real progress) and per-track stems. */
import { encodeWav, resamplePCM, type PCMData } from "@audiorective/core";
import { renderMixRange, renderStems } from "@audiorective/daw/runtime";
import type { App } from "../app";
import { h } from "../dom";
import { openModal, toast } from "./toast";
import { settings } from "../settings";
import { t } from "../i18n";

const CHUNK_BEATS = 16; // 4 bars of 4/4 per renderMixRange call
// Without an explicit preroll every chunk re-renders back to the first MIDI clip (the default), which makes a long song quadratic.
const PREROLL_SECONDS = 4;

const safe = (s: string) => (s.trim() || t("app.untitled")).replace(/[\\/:*?"<>|]+/g, "_").slice(0, 80);
const db = (v: number) => (Number.isFinite(v) ? `${v.toFixed(1)} dBFS` : "-∞ dBFS");
const lufs = (v: number) => (Number.isFinite(v) ? `${v.toFixed(1)} LUFS` : "-∞ LUFS");

export function download(name: string, blob: Blob) {
  const url = URL.createObjectURL(blob);
  const a = Object.assign(document.createElement("a"), { href: url, download: name });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 15_000);
}

function peakDb(pcm: PCMData): number {
  let m = 0;
  for (const ch of pcm.channels) for (let i = 0; i < ch.length; i++) m = Math.max(m, Math.abs(ch[i]!));
  return m > 0 ? 20 * Math.log10(m) : -Infinity;
}

function concat(parts: PCMData[]): PCMData {
  const channels = parts[0]!.channels.length;
  const total = parts.reduce((n, p) => n + p.channels[0]!.length, 0);
  const out = Array.from({ length: channels }, () => new Float32Array(total));
  let at = 0;
  for (const p of parts) {
    for (let c = 0; c < channels; c++) out[c]!.set(p.channels[c]!, at);
    at += p.channels[0]!.length;
  }
  return { channels: out, sampleRate: parts[0]!.sampleRate };
}

export interface MixResult {
  audio: PCMData;
  durationSeconds: number;
  peakDbFS: number;
  /** Energy-weighted mean of the chunks' integrated loudness (approximation; no gating across chunks). */
  loudnessLUFS: number;
  warnings: string[];
  chunks: number;
}

/** Render a beat range in 4-bar chunks, reporting progress after each chunk, and stitch the PCM. */
export async function renderMixChunked(
  app: Pick<App, "ws" | "project">,
  range: { startBeat: number; endBeat: number },
  opts: { signal?: AbortSignal; onProgress?: (fraction: number) => void; chunkBeats?: number } = {},
): Promise<MixResult | { status: "conflict" }> {
  const chunk = opts.chunkBeats ?? CHUNK_BEATS;
  const version = app.project.cells.version.value;
  const parts: PCMData[] = [];
  const warnings = new Set<string>();
  let peak = -Infinity;
  let energy = 0;
  let frames = 0;
  let n = 0;
  let b = range.startBeat;
  while (b < range.endBeat - 1e-6) {
    let e = Math.min(b + chunk, range.endBeat);
    if (range.endBeat - e < chunk / 4) e = range.endBeat; // fold a short remainder into this chunk
    if (opts.signal?.aborted) throw new DOMException("cancelled", "AbortError");
    const r = await renderMixRange(app.ws, {
      expectedVersion: version,
      range: { startBeat: b, endBeat: e },
      prerollSeconds: PREROLL_SECONDS,
      signal: opts.signal,
    });
    if (r.status !== "rendered") return { status: "conflict" };
    parts.push(r.audio);
    r.warnings?.forEach((w: string) => warnings.add(w));
    peak = Math.max(peak, r.peakDbFS ?? -Infinity);
    const f = r.audio.channels[0]!.length;
    if (r.loudnessLUFS != null && Number.isFinite(r.loudnessLUFS)) energy += f * 10 ** ((r.loudnessLUFS + 0.691) / 10);
    frames += f;
    n++;
    b = e;
    opts.onProgress?.(Math.min(1, (b - range.startBeat) / (range.endBeat - range.startBeat)));
  }
  const audio = concat(parts);
  return {
    audio,
    durationSeconds: audio.channels[0]!.length / audio.sampleRate,
    peakDbFS: peak,
    loudnessLUFS: energy > 0 ? -0.691 + 10 * Math.log10(energy / frames) : -Infinity,
    warnings: [...warnings],
    chunks: n,
  };
}

export function openExport(app: App) {
  let mode: "mix" | "stems" = "mix";
  let rangeMode: "song" | "loop" = "song";
  // 設定 > 匯出 gives the starting values; changing them here only affects this export
  let bitDepth = settings.exportBitDepth.value;
  let outRate = settings.exportSampleRate.value; // 0 = the audio device's rate
  let tail = settings.exportTailSeconds.value;
  const encode = (pcm: PCMData) =>
    encodeWav(outRate > 0 && outRate !== pcm.sampleRate ? resamplePCM(pcm, outRate) : pcm, { bitDepth: bitDepth as 16 | 24 | 32 });
  const rate = () => (outRate > 0 ? outRate : app.ctx.sampleRate);
  const depthLabel = () => (bitDepth === 32 ? "32-bit float" : `${bitDepth}-bit`);
  let abort: AbortController | null = null;

  const modeBtns = (["mix", "stems"] as const).map((m) =>
    h("button", { class: "pill sm", "data-mode": m, onclick: () => setMode(m) }, m === "mix" ? t("export.mix") : t("export.stems")),
  );
  const rangeBtns = (["song", "loop"] as const).map((r) =>
    h("button", { class: "pill sm", "data-range": r, onclick: () => setRange(r) }, r === "song" ? t("export.range.song") : t("export.range.loop")),
  );
  const depthBtns = ([16, 24, 32] as const).map((b) =>
    h("button", { class: "pill sm", "data-depth": String(b), onclick: () => ((bitDepth = b), refresh()) }, b === 32 ? "32 float" : `${b}-bit`),
  );
  const rateOptions: Array<[number, string]> = [
    [0, t("export.rate.device", { khz: app.ctx.sampleRate / 1000 })],
    [44100, "44.1 kHz"],
    [48000, "48 kHz"],
    [96000, "96 kHz"],
  ];
  const rateBtns = rateOptions.map(([r, label]) =>
    h("button", { class: "pill sm", "data-rate": String(r), onclick: () => ((outRate = r), refresh()) }, label),
  );
  const tailInput = h("input", {
    class: "rec-num",
    type: "number",
    min: "0",
    max: "30",
    step: "0.5",
    "data-role": "export-tail",
    "aria-label": t("export.tailLabel"),
  }) as HTMLInputElement;
  tailInput.addEventListener("keydown", (e) => e.stopPropagation());
  tailInput.addEventListener("change", () => {
    tail = Math.min(30, Math.max(0, Number(tailInput.value) || 0));
    refresh();
  });
  const hint = h("div", { class: "form-hint" });
  const bar = h("i");
  const track = h("div", { class: "progress", hidden: "" }, bar);
  const pctEl = h("span", {}, "");
  const subEl = h("span", {}, "");
  const line = h("div", { class: "progress-line", hidden: "" }, pctEl, subEl);
  const result = h("div", { class: "result", hidden: "", "data-role": "export-result" });
  const go = h("button", { class: "pill on", "data-role": "export-go", onclick: () => void start() }, t("export.go"));
  const cancel = h(
    "button",
    { class: "pill", "data-role": "export-cancel", onclick: () => (abort ? abort.abort() : modal.close()) },
    t("export.cancel"),
  );

  const body = h(
    "div",
    {},
    h("div", { class: "form-row" }, h("label", { class: "k" }, t("export.k.content")), h("div", { class: "seg" }, ...modeBtns)),
    h(
      "div",
      { class: "form-row", "data-role": "range-row" },
      h("label", { class: "k" }, t("export.k.range")),
      h("div", { class: "seg" }, ...rangeBtns),
    ),
    h("div", { class: "form-row" }, h("label", { class: "k" }, t("export.k.depth")), h("div", { class: "seg" }, ...depthBtns)),
    h("div", { class: "form-row" }, h("label", { class: "k" }, t("export.k.rate")), h("div", { class: "seg" }, ...rateBtns)),
    h(
      "div",
      { class: "form-row", "data-role": "tail-row" },
      h("label", { class: "k" }, t("export.k.tail")),
      tailInput,
      h("span", { class: "form-hint", style: { margin: "0" } }, t("export.tailHint")),
    ),
    hint,
    track,
    line,
    result,
    h("div", { class: "modal-actions", style: { marginTop: "14px" } }, cancel, go),
  );
  const modal = openModal(t("export.title"), body, { wide: true, onClose: () => abort?.abort() });

  const loopRegion = () => app.ws.loop.cells.region.value;
  function setMode(m: "mix" | "stems") {
    mode = m;
    refresh();
  }
  function setRange(r: "song" | "loop") {
    rangeMode = r;
    refresh();
  }
  function refresh() {
    modeBtns.forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.mode === mode)));
    rangeBtns.forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.range === rangeMode)));
    depthBtns.forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.depth === String(bitDepth))));
    rateBtns.forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.rate === String(outRate))));
    if (document.activeElement !== tailInput) tailInput.value = String(tail);
    (rangeBtns[1] as HTMLButtonElement).disabled = !loopRegion();
    (rangeBtns[1] as HTMLButtonElement).title = loopRegion() ? "" : t("export.needLoop");
    if (!loopRegion() && rangeMode === "loop") rangeMode = "song";
    const region = loopRegion();
    const tm = app.project.tempoMap;
    const dur = rangeMode === "loop" && region ? tm.beatToSeconds(region.endBeat) - tm.beatToSeconds(region.startBeat) : app.ws.duration;
    const what = rangeMode === "loop" && region ? t("export.what.loop") : t("export.what.song");
    hint.textContent =
      mode === "mix"
        ? t("export.hint.mix", {
            depth: depthLabel(),
            khz: rate() / 1000,
            what,
            sec: dur.toFixed(rangeMode === "loop" ? 1 : 0),
            tail: rangeMode === "song" ? t("export.hint.mixTail", { sec: tail }) : "",
          })
        : t("export.hint.stems", { depth: depthLabel(), khz: rate() / 1000, sec: tail });
    (body.querySelector('[data-role="range-row"]') as HTMLElement).style.display = mode === "mix" ? "" : "none";
  }

  const setProgress = (fraction: number | null, sub = "") => {
    track.hidden = false;
    line.hidden = false;
    track.classList.toggle("indet", fraction == null);
    if (fraction != null) bar.style.width = `${Math.round(fraction * 100)}%`;
    pctEl.textContent = fraction == null ? t("export.rendering") : `${Math.round(fraction * 100)}%`;
    subEl.textContent = sub;
  };

  const mixBlobName = () => `${safe(app.project.title)}.wav`;

  async function start() {
    abort = new AbortController();
    const signal = abort.signal;
    go.disabled = true;
    result.hidden = true;
    result.replaceChildren();
    modeBtns.forEach((b) => ((b as HTMLButtonElement).disabled = true));
    const t0 = performance.now();
    try {
      if (mode === "mix") await exportMix(signal, t0);
      else await exportStems(signal, t0);
    } catch (err) {
      if (signal.aborted || (err instanceof DOMException && err.name === "AbortError") || /cancel/i.test(String((err as Error)?.message))) {
        setProgress(0, "");
        pctEl.textContent = t("export.cancelled");
        toast(t("export.cancelledToast"), "warn");
      } else {
        console.error(err);
        track.hidden = true;
        line.hidden = true;
        result.hidden = false;
        result.textContent = t("export.failed", { message: err instanceof Error ? err.message : String(err) });
        toast(t("export.failedToast"), "error");
      }
    } finally {
      go.disabled = false;
      modeBtns.forEach((b) => ((b as HTMLButtonElement).disabled = false));
      abort = null;
    }
  }

  async function exportMix(signal: AbortSignal, t0: number) {
    const tm = app.project.tempoMap;
    let range: { startBeat: number; endBeat: number };
    if (rangeMode === "loop" && loopRegion()) range = { ...loopRegion()! };
    else range = { startBeat: 0, endBeat: tm.secondsToBeat(app.ws.duration + tail) };
    const total = range.endBeat - range.startBeat;
    setProgress(0, t("export.chunk", { n: Math.ceil(total / CHUNK_BEATS) }));
    const r = await renderMixChunked(app, range, {
      signal,
      onProgress: (f) => setProgress(f, t("export.seconds", { sec: Math.round((performance.now() - t0) / 1000) })),
    });
    if ("status" in r) {
      result.hidden = false;
      result.textContent = t("export.changed");
      return;
    }
    setProgress(1, t("export.secondsChunks", { sec: ((performance.now() - t0) / 1000).toFixed(1), n: r.chunks }));
    const blob = encode(r.audio);
    download(mixBlobName(), blob);
    showMixResult(r, blob.size);
  }

  function showMixResult(r: MixResult, size: number) {
    result.hidden = false;
    result.replaceChildren(
      h(
        "div",
        { class: "nums" },
        h("span", {}, h("small", {}, t("export.n.length")), t("export.seconds", { sec: r.durationSeconds.toFixed(2) })),
        h("span", {}, h("small", {}, t("export.n.peak")), db(r.peakDbFS)),
        h("span", {}, h("small", {}, t("export.n.loudness")), lufs(r.loudnessLUFS)),
        h("span", {}, h("small", {}, t("export.n.file")), `${(size / 1048576).toFixed(1)} MB`),
      ),
      h("div", { class: "form-hint", style: { margin: "0" } }, t("export.downloaded", { name: mixBlobName() })),
      ...r.warnings.map((w) => h("div", { class: "form-hint", style: { margin: "4px 0 0" } }, "⚠ " + w)),
    );
    toast(t("export.mixDone"), "ok");
  }

  async function exportStems(signal: AbortSignal, t0: number) {
    setProgress(null, t("export.noProgress"));
    const tick = setInterval(() => (subEl.textContent = t("export.noProgressSec", { sec: Math.round((performance.now() - t0) / 1000) })), 500);
    let r;
    try {
      r = await renderStems(app.ws, { tailSeconds: tail, includeMix: true, expectedVersion: app.project.cells.version.value, signal });
    } finally {
      clearInterval(tick);
    }
    if (r.status !== "rendered") {
      result.hidden = false;
      result.textContent = t("export.changed");
      return;
    }
    setProgress(1, t("export.seconds", { sec: ((performance.now() - t0) / 1000).toFixed(1) }));
    const title = safe(app.project.title);
    const items: Array<{ name: string; audio: PCMData }> = [...(r.mix ? [{ name: t("export.mixName"), audio: r.mix as PCMData }] : []), ...r.stems];
    const files = items.map((s) => ({ file: `${title} - ${safe(s.name)}.wav`, label: s.name, audio: s.audio, peak: peakDb(s.audio) }));
    const list = h("div", { class: "stem-list", "data-role": "stem-list" });
    for (const f of files) {
      list.append(
        h(
          "div",
          { class: "stem-row" },
          h("span", { class: "n" }, f.label),
          h("span", { class: "p" }, f.peak === -Infinity ? t("export.silent") : db(f.peak).replace(" dBFS", "")),
          h("button", { class: "pill sm", onclick: () => download(f.file, encode(f.audio)) }, t("export.download")),
        ),
      );
    }
    const all = h(
      "button",
      {
        class: "pill on sm",
        "data-role": "stems-all",
        onclick: async () => {
          for (const f of files) {
            download(f.file, encode(f.audio));
            await new Promise((res) => setTimeout(res, 300));
          }
        },
      },
      t("export.downloadAll", { n: files.length }),
    );
    result.hidden = false;
    result.replaceChildren(
      h(
        "div",
        { class: "nums" },
        h("span", {}, h("small", {}, t("export.n.length")), t("export.seconds", { sec: r.durationSeconds.toFixed(2) })),
        h("span", {}, h("small", {}, t("export.n.stems")), String(r.stems.length)),
        h("span", {}, h("small", {}, t("export.n.mixPeak")), db(peakDb(items[0]!.audio))),
      ),
      all,
      list,
      ...(r.warnings ?? []).map((w: string) => h("div", { class: "form-hint", style: { margin: "4px 0 0" } }, "⚠ " + w)),
    );
    toast(t("export.stemsDone"), "ok");
  }

  refresh();
  return modal;
}
