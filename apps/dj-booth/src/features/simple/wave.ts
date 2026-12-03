// features/simple/wave.ts: the 112 px whole-track waveform of a Simple deck card. Real audio only: bars from the rms of `summarizePeaks`
// (in "Frequency" colour, the low / mid / high layers of engine/bands.ts once they are rendered),
// bar lines from the beat grid once it exists. The played part is dimmed, the playhead is a 3 px line. Colours come from skin tokens.
import { deckColor, token } from "../../core/skin";
import { settings } from "../../core/settings";
import { drawBandBars } from "../../ui/wave";
import { timeOfBeat } from "../../engine/grid";
import type { DeckCtl } from "../../state/deckctl";
import { h } from "../../ui/dom";

export class SimpleWave {
  readonly el: HTMLCanvasElement;
  private cache: { key: string; canvas: HTMLCanvasElement } | null = null;

  constructor(readonly ctl: DeckCtl) {
    this.el = h("canvas", { class: "sx-wave", "data-deck": ctl.id, "aria-hidden": "true" });
  }

  /** fraction 0..1 of the playhead, or null when nothing is loaded */
  draw(pos: number): number | null {
    const c = this.el;
    const dpr = window.devicePixelRatio || 1;
    const w = c.clientWidth;
    const hh = c.clientHeight;
    const dur = this.ctl.deck.duration;
    if (!w || !hh) return null;
    if (c.width !== Math.round(w * dpr) || c.height !== Math.round(hh * dpr)) {
      c.width = Math.round(w * dpr);
      c.height = Math.round(hh * dpr);
    }
    const ctx = c.getContext("2d")!;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, hh);
    const peaks = this.ctl.peaks;
    if (!peaks || !dur || !this.ctl.track.value) return null;
    const key = `${this.ctl.revision.value}|${this.ctl.track.value.id}|${w}|${hh}|${dpr}|${document.documentElement.dataset.skin}|${settings.waveColour.value}`;
    if (this.cache?.key !== key) this.cache = { key, canvas: this.bake(w, hh, dpr, dur) };
    ctx.drawImage(this.cache.canvas, 0, 0, w, hh);
    const x = Math.min(1, Math.max(0, pos / dur)) * w;
    ctx.globalAlpha = 0.6;
    ctx.fillStyle = token("--panel");
    ctx.fillRect(0, 0, x, hh);
    ctx.globalAlpha = 1;
    const loop = this.ctl.deck.cells.loop.value;
    if (loop) {
      ctx.globalAlpha = 0.22;
      ctx.fillStyle = token("--playing");
      ctx.fillRect((loop.start / dur) * w, 0, Math.max(2, ((loop.end - loop.start) / dur) * w), hh);
      ctx.globalAlpha = 1;
    }
    ctx.fillStyle = token("--text");
    ctx.fillRect(Math.min(w - 3, Math.max(0, x - 1.5)), 0, 3, hh);
    return x / w;
  }

  private bake(w: number, hh: number, dpr: number, dur: number): HTMLCanvasElement {
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(hh * dpr);
    const g = canvas.getContext("2d")!;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    const ctl = this.ctl;
    const grid = ctl.grid;
    if (grid) {
      // a faint line at the start of every 4th bar
      const lines = new Path2D();
      const every = grid.period * grid.beatsPerBar * 4;
      for (let t = timeOfBeat(grid, ctl.firstDownbeat); t < dur; t += every) {
        const x = Math.round((t / dur) * w) + 0.5;
        lines.moveTo(x, 0);
        lines.lineTo(x, hh);
      }
      g.strokeStyle = token("--text");
      g.globalAlpha = 0.14;
      g.lineWidth = 1;
      g.stroke(lines);
      g.globalAlpha = 1;
    }
    const bands = settings.waveColour.value === "bands" ? ctl.bands : null;
    if (bands) {
      g.lineWidth = 3;
      g.lineCap = "round";
      drawBandBars(g, bands.coarse, bands.scale, w - 2, hh / 2, (hh / 2) * 0.96, 5, 4);
      return canvas;
    }
    const { coarse, scale } = ctl.peaks!;
    const bars = new Path2D();
    const step = 5;
    for (let x = 4; x < w - 2; x += step) {
      const lo = Math.floor(((x - step / 2) / w) * coarse.rms.length);
      const hi = Math.max(lo, Math.floor(((x + step / 2) / w) * coarse.rms.length) - 1);
      let r = 0;
      let n = 0;
      for (let i = Math.max(0, lo); i <= hi && i < coarse.rms.length; i++, n++) r += coarse.rms[i]!;
      const a = Math.max(1.5, (n ? r / n : 0) * scale * (hh / 2) * 0.96);
      bars.moveTo(x, hh / 2 - a);
      bars.lineTo(x, hh / 2 + a);
    }
    g.strokeStyle = deckColor(ctl.id);
    g.lineWidth = 3;
    g.lineCap = "round";
    g.stroke(bars);
    return canvas;
  }
}
