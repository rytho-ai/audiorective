// ui/wave.ts: the two waveform views over a deck, both from real audio only.
//   WaveView      the zoom view around the playhead, horizontal or vertical. In "Frequency" colour (the default) the body is three layers,
//                 low / mid / high rms from engine/bands.ts, each against its own peak; in "Deck" colour, or until the bands are rendered,
//                 body = rms from `summarizePeaks`, outline = min/max peaks, in the deck's colour. The played side is dimmed.
//                 Beat lines, bars and 16-bar phrases appear only once the analysis exists; before that it says "analyzing N %".
//   OverviewView  the whole track in about 2400 bins (the same layers), with the playhead, hot cues and loop; click or drag to jump. With Q on
//                 a playing deck waits for the next bar line and lands on the clicked bar (DeckCtl.jumpTo); a dashed line marks the target.
// Colours come from skin tokens through `token()`, so a skin change repaints at the next frame.
import { cueColor, deckColor, token } from "../core/skin";
import { settings } from "../core/settings";
import type { BandTriple } from "../engine/bands";
import { t } from "../core/i18n";
import type { Scope } from "../core/scope";
import { beatAt, timeOfBeat } from "../engine/grid";
import type { DeckCtl } from "../state/deckctl";
import { h } from "./dom";

export type Orientation = "horizontal" | "vertical";

function sizeCanvas(c: HTMLCanvasElement): { w: number; h: number; ctx: CanvasRenderingContext2D } | null {
  const dpr = window.devicePixelRatio || 1;
  const w = c.clientWidth;
  const hh = c.clientHeight;
  if (!w || !hh) return null;
  if (c.width !== Math.round(w * dpr) || c.height !== Math.round(hh * dpr)) {
    c.width = Math.round(w * dpr);
    c.height = Math.round(hh * dpr);
  }
  const ctx = c.getContext("2d")!;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  return { w, h: hh, ctx };
}

/**
 * What a deck is busy with before its beats are known, in sequence: importing, decoding, preparing the waveform, waiting for the
 * analysis queue, finding beats. `fraction` is null when the step has no honest length (the bar then moves without one); null overall
 * when nothing is pending. One reading for every layout: `progressRow` draws it.
 */
export function analysisProgress(ctl: DeckCtl): { label: string; fraction: number | null } | null {
  const l = ctl.loading.value;
  if (l) return { label: t(`deck.progress.${l.stage}`, { title: l.title }), fraction: l.fraction };
  if (!ctl.track.value || ctl.error.value) return null;
  const a = ctl.analysis.value as { kind: string; stage?: string; fraction?: number };
  if (a.kind === "queued") return { label: t("deck.progress.queued"), fraction: null };
  if (a.kind === "running")
    return { label: t(a.stage === "inference" ? "deck.progress.finding" : "deck.progress.reading"), fraction: a.fraction ?? 0 };
  return null;
}

/** The shared progress row (label, bar, percent): `update(analysisProgress(ctl))` every frame. Styles are `.prog-row` in base.css. */
export function progressRow(extraClass = ""): { el: HTMLElement; update(p: { label: string; fraction: number | null } | null): void } {
  const label = h("span", { class: "prog-label" });
  const fill = h("span", { class: "prog-fill" });
  const pctEl = h("span", { class: "prog-pct" });
  const el = h(
    "div",
    { class: `prog-row ${extraClass}`.trim(), role: "progressbar", "aria-valuemin": "0", "aria-valuemax": "100", hidden: "" },
    label,
    h("span", { class: "prog-track" }, fill),
    pctEl,
  );
  let last = "";
  return {
    el,
    update(p) {
      el.hidden = !p;
      if (!p) return;
      const pct = p.fraction === null ? null : Math.round(p.fraction * 100);
      const key = `${p.label}|${pct}`;
      if (key === last) return;
      last = key;
      label.textContent = p.label;
      fill.style.width = pct === null ? "" : `${pct}%`;
      el.dataset.indeterminate = String(pct === null);
      pctEl.textContent = pct === null ? "" : `${pct}%`;
      if (pct === null) el.removeAttribute("aria-valuenow");
      else el.setAttribute("aria-valuenow", String(pct));
      el.setAttribute("aria-label", p.label);
    },
  };
}

/** the text shown over a waveform before its grid exists, or "" */
export function analysisText(ctl: DeckCtl): string {
  if (!ctl.track.value) return "";
  const a = ctl.analysis.value;
  if (ctl.error.value) return ctl.error.value;
  if (a.kind === "running") return t("deck.analyzing", { pct: Math.round(a.fraction * 100) });
  if (a.kind === "queued") return t("deck.queued");
  if (a.kind === "failed") return t("deck.analysisFailed", { reason: a.message });
  return "";
}

export class WaveView {
  readonly el: HTMLCanvasElement;
  /** visible seconds; the wheel zooms between 2 and 40 */
  seconds = 8;
  constructor(
    scope: Scope,
    readonly orientation: Orientation,
    readonly id: "A" | "B",
    /** share of the view before the playhead: 0.5 centres it */
    private head = orientation === "vertical" ? 0.5 : 0.3,
  ) {
    this.el = h("canvas", { class: `wave wave-${orientation}`, "data-deck": id });
    scope.on(
      this.el,
      "wheel",
      (e: WheelEvent) => {
        e.preventDefault();
        this.seconds = Math.min(40, Math.max(2, this.seconds * (e.deltaY > 0 ? 1.15 : 1 / 1.15)));
      },
      { passive: false },
    );
  }

  draw(ctl: DeckCtl, pos: number) {
    const s = sizeCanvas(this.el);
    if (!s) return;
    const { w, h: hh, ctx } = s;
    const vertical = this.orientation === "vertical";
    const len = vertical ? hh : w;
    const cross = vertical ? w : hh;
    ctx.clearRect(0, 0, w, hh);
    const peaks = ctl.peaks;
    const pxPerSec = len / this.seconds;
    const headPx = this.head * len;
    // axis position of source time t: horizontal grows to the right, vertical grows upward (the future arrives from the top)
    const u = (tm: number) => (vertical ? len - (headPx + (tm - pos) * pxPerSec) : headPx + (tm - pos) * pxPerSec);
    const line = (a: number, b0: number, b1: number) => (vertical ? [b0, a, b1, a] : [a, b0, a, b1]) as [number, number, number, number];
    const seg = (a: number, b0: number, b1: number) => {
      const [x0, y0, x1, y1] = line(a, b0, b1);
      ctx.moveTo(x0, y0);
      ctx.lineTo(x1, y1);
    };
    if (!peaks) return;
    const color = deckColor(ctl.id);
    const g = ctl.grid;
    // grid under the waveform
    if (g) {
      const k0 = Math.floor(beatAt(g, pos - headPx / pxPerSec)) - 1;
      const k1 = Math.ceil(beatAt(g, pos + (len - headPx) / pxPerSec)) + 1;
      const ink = token("--text");
      const beats = new Path2D();
      const bars = new Path2D();
      const phrases = new Path2D();
      const addTo = (p: Path2D, a: number) => {
        if (vertical) {
          p.moveTo(0, a);
          p.lineTo(w, a);
        } else {
          p.moveTo(a, 0);
          p.lineTo(a, hh);
        }
      };
      for (let k = k0; k <= k1; k++) {
        const a = u(timeOfBeat(g, k));
        const inBar = (((k - g.barOffset) % g.beatsPerBar) + g.beatsPerBar) % g.beatsPerBar;
        if (inBar !== 0) addTo(beats, a);
        else if (Math.round((k - g.barOffset) / g.beatsPerBar) % 16 === 0) addTo(phrases, a);
        else addTo(bars, a);
      }
      ctx.strokeStyle = ink;
      ctx.lineWidth = 1;
      ctx.globalAlpha = 0.1;
      ctx.stroke(beats);
      ctx.globalAlpha = 0.35;
      ctx.stroke(bars);
      ctx.globalAlpha = 0.7;
      ctx.lineWidth = 2;
      ctx.stroke(phrases);
      ctx.globalAlpha = 1;
    }
    // loop region and cue markers under the waveform body
    const loop = ctl.deck.cells.loop.value;
    if (loop) {
      ctx.fillStyle = token("--playing");
      ctx.globalAlpha = 0.16;
      const a = u(loop.start);
      const b = u(loop.end);
      if (vertical) ctx.fillRect(0, Math.min(a, b), w, Math.abs(a - b));
      else ctx.fillRect(Math.min(a, b), 0, Math.abs(a - b), hh);
      ctx.globalAlpha = 1;
    }
    const half = cross / 2;
    const step = 2;
    const stroke = (path: Path2D, a: number, r: number) => {
      if (vertical) {
        path.moveTo(half - r, a);
        path.lineTo(half + r, a);
      } else {
        path.moveTo(a, half - r);
        path.lineTo(a, half + r);
      }
    };
    const bands = settings.waveColour.value === "bands" ? ctl.bands : null;
    if (bands) {
      // three layers, back to front: the band's mean rms over the pixel, against its own loudest moment, nested by weight
      const binPerSec = bands.sampleRate / bands.framesPerPeak;
      const paths = [new Path2D(), new Path2D(), new Path2D()];
      for (let p = 0; p < len; p += step) {
        const t0 = pos + ((vertical ? len - p : p) - headPx) / pxPerSec;
        const t1 = pos + ((vertical ? len - (p + step) : p + step) - headPx) / pxPerSec;
        const lo = Math.max(0, Math.floor(Math.min(t0, t1) * binPerSec));
        const hi = Math.min(bands.fine[0].length - 1, Math.max(lo, Math.floor(Math.max(t0, t1) * binPerSec)));
        if (lo > hi) continue;
        for (let b = 0; b < 3; b++) {
          const a = bandMean(bands.fine, b, lo, hi) * bands.scale[b]! * half * 0.94 * BAND_WEIGHT[b]!;
          if (a > 0.25) stroke(paths[b]!, p + step / 2, a);
        }
      }
      ctx.lineWidth = step;
      paths.forEach((path, b) => {
        ctx.strokeStyle = token(BAND_TOKEN[b]!);
        ctx.stroke(path);
      });
    }
    // mono waveform: peak outline (faint) and rms body, one pass over the pixels
    const { fine, scale } = peaks;
    const binPerSec = fine.sampleRate / fine.framesPerPeak;
    const amp = half * 0.94 * scale;
    const outline = new Path2D();
    const body = new Path2D();
    for (let p = 0; !bands && p < len; p += step) {
      const t0 = pos + ((vertical ? len - p : p) - headPx) / pxPerSec;
      const t1 = pos + ((vertical ? len - (p + step) : p + step) - headPx) / pxPerSec;
      const lo = Math.max(0, Math.floor(Math.min(t0, t1) * binPerSec));
      const hi = Math.min(fine.max.length - 1, Math.max(lo, Math.floor(Math.max(t0, t1) * binPerSec)));
      if (lo > hi) continue;
      let pk = 0;
      let rms = 0;
      for (let i = lo; i <= hi; i++) {
        pk = Math.max(pk, fine.max[i]!, -fine.min[i]!);
        rms += fine.rms[i]!;
      }
      stroke(outline, p + step / 2, pk * amp);
      stroke(body, p + step / 2, (rms / (hi - lo + 1)) * amp);
    }
    ctx.strokeStyle = color;
    ctx.lineWidth = step;
    ctx.globalAlpha = 0.38;
    ctx.stroke(outline);
    ctx.globalAlpha = 1;
    ctx.stroke(body);
    // the played side recedes: a wash of the well colour from the playhead into the past
    ctx.fillStyle = token("--well");
    ctx.globalAlpha = 0.5;
    if (vertical) ctx.fillRect(0, len - headPx, w, headPx);
    else ctx.fillRect(0, 0, headPx, hh);
    ctx.globalAlpha = 1;
    // cue point, hot cues
    const mark = (tm: number, col: string, wd: number) => {
      const a = u(tm);
      if (a < -2 || a > len + 2) return;
      ctx.strokeStyle = col;
      ctx.lineWidth = wd;
      ctx.beginPath();
      seg(a, 0, cross);
      ctx.stroke();
    };
    mark(ctl.cuePoint.value, token("--cue"), 1.5);
    ctl.hotcues.value.forEach((c, i) => c !== null && mark(c, cueColor(i), 2));
    // a pending overview jump: the bar line where it will happen
    const jump = ctl.pendingJump.value;
    if (jump) {
      ctx.setLineDash([4, 3]);
      mark(jump.at, token("--text"), 2);
      ctx.setLineDash([]);
    }
    // playhead
    ctx.strokeStyle = token("--text");
    ctx.lineWidth = 2;
    ctx.beginPath();
    seg(headPx, 0, cross);
    ctx.stroke();
    // bar number
    const bn = barNumberAt(ctl, pos);
    if (bn !== null) {
      ctx.fillStyle = color;
      ctx.font = `600 10px ${token("--font-mono")}`;
      ctx.textAlign = vertical ? (ctl.id === "A" ? "left" : "right") : "left";
      ctx.textBaseline = "bottom";
      ctx.fillText(t("deck.bar", { n: bn }), vertical ? (ctl.id === "A" ? 6 : w - 6) : 6, hh - 5);
    }
    // progress has its own bar in each layout's header; only a failure is written over the waveform
    const msg = ctl.analysis.value.kind === "failed" || ctl.error.value ? analysisText(ctl) : "";
    if (msg) {
      ctx.fillStyle = token("--muted");
      ctx.font = `500 11px ${token("--font")}`;
      ctx.textAlign = "center";
      ctx.textBaseline = "top";
      ctx.fillText(msg, w / 2, 6);
    }
  }
}

const BAND_TOKEN = ["--band-low", "--band-mid", "--band-high"] as const;
/** layers nest: the bass is drawn tallest at the back, the highs shortest in front, so all three stay visible where all three play */
const BAND_WEIGHT = [1, 0.72, 0.42] as const;
function bandMean(bands: BandTriple, b: number, lo: number, hi: number): number {
  const a = bands[b]!;
  let s = 0;
  for (let i = lo; i <= hi; i++) s += a[i]!;
  return s / (hi - lo + 1);
}
/** draw the three band layers of a whole track into `g` as vertical bars, one every `step` px, centred on `mid` */
export function drawBandBars(
  g: CanvasRenderingContext2D,
  coarse: BandTriple,
  scale: readonly number[],
  w: number,
  mid: number,
  reach: number,
  step: number,
  x0 = 0,
) {
  const n = coarse[0].length;
  const paths = [new Path2D(), new Path2D(), new Path2D()];
  for (let x = x0; x < w; x += step) {
    const lo = Math.max(0, Math.floor(((x - step / 2) / w) * n));
    const hi = Math.min(n - 1, Math.max(lo, Math.floor(((x + step / 2) / w) * n) - 1));
    for (let b = 0; b < 3; b++) {
      const a = bandMean(coarse, b, lo, hi) * scale[b]! * reach * BAND_WEIGHT[b]!;
      if (a < 0.25) continue;
      paths[b]!.moveTo(x, mid - a);
      paths[b]!.lineTo(x, mid + a);
    }
  }
  paths.forEach((path, b) => {
    g.strokeStyle = token(BAND_TOKEN[b]!);
    g.stroke(path);
  });
}

/** 1-based bar number at source time `tm` (counted from the first downbeat), or null before the grid exists */
export function barNumberAt(ctl: DeckCtl, tm: number): number | null {
  const g = ctl.grid;
  if (!g) return null;
  const bar = Math.floor((Math.floor(beatAt(g, tm)) - g.barOffset) / g.beatsPerBar);
  const first = (ctl.firstDownbeat - g.barOffset) / g.beatsPerBar;
  return Math.max(1, bar - first + 1);
}

export class OverviewView {
  readonly el: HTMLCanvasElement;
  private cache: { key: string; canvas: HTMLCanvasElement } | null = null;
  constructor(
    scope: Scope,
    private readonly ctl: DeckCtl,
    private readonly onSeek: (t: number) => void,
  ) {
    this.el = h("canvas", { class: "overview", "data-deck": ctl.id, role: "slider", "aria-label": t("deck.overview", { deck: ctl.id }) });
    let down = false;
    const seek = (e: PointerEvent) => {
      const d = this.ctl.deck.duration;
      if (!d) return;
      const r = this.el.getBoundingClientRect();
      this.onSeek(Math.min(d, Math.max(0, ((e.clientX - r.left) / r.width) * d)));
    };
    scope.on(this.el, "pointerdown", (e: PointerEvent) => {
      if (e.button !== 0) return;
      down = true;
      this.el.setPointerCapture(e.pointerId);
      seek(e);
    });
    scope.on(this.el, "pointermove", (e: PointerEvent) => down && seek(e));
    scope.on(this.el, "pointerup", () => (down = false));
    scope.on(this.el, "pointercancel", () => (down = false));
  }

  draw(pos: number) {
    const s = sizeCanvas(this.el);
    if (!s) return;
    const { w, h: hh, ctx } = s;
    ctx.clearRect(0, 0, w, hh);
    const ctl = this.ctl;
    const peaks = ctl.peaks;
    const dur = ctl.deck.duration;
    if (!peaks || !dur) return;
    const key = `${ctl.revision.value}|${w}|${hh}|${document.documentElement.dataset.skin}|${ctl.id}|${settings.waveColour.value}`;
    if (this.cache?.key !== key) {
      const c = document.createElement("canvas");
      const dpr = window.devicePixelRatio || 1;
      c.width = Math.round(w * dpr);
      c.height = Math.round(hh * dpr);
      const g = c.getContext("2d")!;
      g.setTransform(dpr, 0, 0, dpr, 0, 0);
      const { coarse, scale } = peaks;
      g.strokeStyle = deckColor(ctl.id);
      g.lineWidth = 1;
      const path = new Path2D();
      const bands = settings.waveColour.value === "bands" ? ctl.bands : null;
      if (bands) drawBandBars(g, bands.coarse, bands.scale, w, hh / 2, (hh / 2) * 0.95, 1, 0.5);
      for (let x = 0; !bands && x < w; x++) {
        const lo = Math.floor((x / w) * coarse.max.length);
        const hi = Math.max(lo, Math.floor(((x + 1) / w) * coarse.max.length) - 1);
        let pk = 0;
        for (let i = lo; i <= hi && i < coarse.max.length; i++) pk = Math.max(pk, coarse.max[i]!, -coarse.min[i]!);
        const a = Math.max(0.5, pk * scale * (hh / 2) * 0.95);
        path.moveTo(x + 0.5, hh / 2 - a);
        path.lineTo(x + 0.5, hh / 2 + a);
      }
      g.stroke(path);
      const grid = ctl.grid;
      if (grid) {
        // a tick at the start of every 16-bar phrase
        g.strokeStyle = token("--text");
        g.globalAlpha = 0.45;
        const ticks = new Path2D();
        const phrase = grid.period * grid.beatsPerBar * 16;
        const first = timeOfBeat(grid, ctl.firstDownbeat);
        for (let tm = first; tm < dur; tm += phrase) {
          const x = Math.round((tm / dur) * w) + 0.5;
          ticks.moveTo(x, 0);
          ticks.lineTo(x, 4);
          ticks.moveTo(x, hh - 4);
          ticks.lineTo(x, hh);
        }
        g.stroke(ticks);
      }
      this.cache = { key, canvas: c };
    }
    ctx.drawImage(this.cache.canvas, 0, 0, w, hh);
    const px = Math.round((pos / dur) * w);
    ctx.fillStyle = token("--well");
    ctx.globalAlpha = 0.5;
    ctx.fillRect(0, 0, px, hh);
    ctx.globalAlpha = 1;
    const loop = ctl.deck.cells.loop.value;
    if (loop) {
      ctx.fillStyle = token("--playing");
      ctx.globalAlpha = 0.25;
      ctx.fillRect((loop.start / dur) * w, 0, Math.max(2, ((loop.end - loop.start) / dur) * w), hh);
      ctx.globalAlpha = 1;
    }
    ctl.hotcues.value.forEach((c, i) => {
      if (c === null) return;
      ctx.fillStyle = cueColor(i);
      ctx.fillRect(Math.round((c / dur) * w) - 1, hh - 5, 3, 5);
    });
    const jump = ctl.pendingJump.value;
    if (jump) {
      ctx.strokeStyle = token("--text");
      ctx.lineWidth = 2;
      ctx.setLineDash([3, 3]);
      ctx.beginPath();
      ctx.moveTo(Math.round((jump.to / dur) * w), 0);
      ctx.lineTo(Math.round((jump.to / dur) * w), hh);
      ctx.stroke();
      ctx.setLineDash([]);
    }
    ctx.fillStyle = token("--text");
    ctx.fillRect(px - 1, 0, 2, hh);
  }
}
