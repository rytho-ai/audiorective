import { settings } from "../../core/settings";
import type { DeckCtl } from "../../state/deckctl";
import { shortName } from "../../engine/key";

export const clock = (t: number) => String(Math.floor(t / 60)).padStart(2, "0") + ":" + String(Math.floor(t % 60)).padStart(2, "0");
const head = -69,
  left = -162,
  right = 162;
const palette = ["#328afb", "#ff9442", "#fffbd0"];

// Each layer uses the mixer's isolator bands. Preserve short transients when zoomed out.
function waves(g: CanvasRenderingContext2D, c: DeckCtl, t: number, s: number, color: string) {
  const bands = settings.waveColour.value === "bands" ? c.bands : null,
    fine = c.peaks?.fine;
  if (!fine) return;
  const source = bands ?? fine,
    rate = source.sampleRate / source.framesPerPeak;
  for (let layer = 0; layer < (bands ? 3 : 1); layer++) {
    const samples = bands?.fine[layer] ?? fine.rms;
    g.fillStyle = bands ? palette[layer] : color;
    const gain = bands ? bands.scale[layer] : 1;
    for (let x = left; x < right; x++) {
      const start = (t + (x - head) / s) * rate;
      const end = Math.min(samples.length, Math.ceil(start + rate / s));
      let value = 0;
      for (let n = Math.max(0, Math.floor(start)); n < end; n++) value = Math.max(value, samples[n]);
      const h = (19 - layer * 4) * Math.sqrt(value * gain);
      if (h > 0) g.fillRect(x, -h, 1, 2 * h);
    }
  }
}

function overview(g: CanvasRenderingContext2D, c: DeckCtl, t: number, color: string) {
  const p = c.peaks?.coarse,
    duration = c.deck.duration;
  if (!p || !duration) return;
  const scale = (right - left) / duration;
  g.fillStyle = "#1a2837";
  g.fillRect(left, 22, 324, 11);
  for (let i = 0; i < 324; i++) {
    const step = p.max.length / 324;
    let peak = 0;
    for (let j = Math.floor(i * step); j < Math.min((i + 1) * step, p.max.length); j++) peak = Math.max(peak, p.max[j] - p.min[j]);
    const h = Math.min(5, peak * 3);
    g.fillStyle = i < t * scale ? "#64768a" : color;
    g.fillRect(left + i, 27 - h, 1, h * 2);
  }
  g.fillStyle = "#fff";
  g.fillRect(left + t * scale, 21, 1.5, 13);
  for (const cue of c.hotcues.value) {
    if (cue === null) continue;
    g.fillStyle = "#ff4376";
    g.fillRect(left + cue * scale, 21, 2, 12);
  }
}

export function drawDeck(g: CanvasRenderingContext2D, c: DeckCtl, i: number, zoom: number, color: string) {
  const t = c.deck.positionAt(),
    s = (324 * zoom) / (6 * c.tempo);
  const key = c.effectiveKey.value,
    percent = (c.tempo - 1) * 100;
  g.save();
  g.translate(0, -257 + i * 77);
  g.fillStyle = "#101823";
  g.fillRect(left, -20, 324, 40);
  const grid = c.grid;
  g.font = "bold 11px Arial";
  g.textBaseline = "middle";
  g.textAlign = "left";
  g.fillStyle = color;
  g.fillText(c.id + "   " + (c.effectiveBpm?.toFixed(1) ?? "—") + " BPM", left + 3, -29);
  g.fillStyle = "#ebf3ff";
  g.fillText(key ? shortName(key) : "—", -62, -29);
  g.fillText((percent >= 0 ? "+" : "") + percent.toFixed(1) + "%", -15, -29);
  g.textAlign = "right";
  g.fillText("−" + clock(Math.max(0, c.deck.duration - t)), right - 3, -29);
  g.save();
  g.beginPath();
  g.rect(left, -20, 324, 40);
  g.clip();
  const pos = (time: number) => head + (time - t) * s;
  const loop = c.deck.cells.loop.value;
  if (loop) {
    g.fillStyle = "#97582899";
    g.fillRect(pos(loop.start), -20, (loop.end - loop.start) * s, 40);
  }
  waves(g, c, t, s, color);
  if (grid && grid.period > 0) {
    g.font = "bold 9px Arial";
    g.textAlign = "left";
    const start = Math.ceil((t + (left - head) / s - grid.t0) / grid.period);
    const end = Math.floor((t + (right - head) / s - grid.t0) / grid.period);
    for (let n = start; n <= end; n++) {
      const at = grid.t0 + n * grid.period;
      if (at < 0 || at > c.deck.duration) continue;
      const bar = (n - grid.barOffset) / grid.beatsPerBar,
        x = pos(at);
      const down = Number.isInteger(bar);
      g.fillStyle = down ? "#f86b65" : "#f4f7ff70";
      g.fillRect(x, -20, 1, down ? 40 : 7);
      if (down && bar >= 0) {
        g.fillStyle = "#030812c9";
        g.fillRect(x + 1, -20, 3 + String(bar + 1).length * 5, 10);
        g.fillStyle = "#fff";
        g.fillText(String(bar + 1), x + 2, -15);
      }
    }
  }
  c.hotcues.value.forEach((time, index) => {
    if (time === null) return;
    const x = pos(time);
    g.fillStyle = "#ff3868";
    g.fillRect(x, -20, 1, 40);
    g.fillRect(x, 8, 11, 12);
    g.fillStyle = "white";
    g.textAlign = "center";
    g.fillText(String(index + 1), x + 5, 14);
  });
  g.fillStyle = "#fff";
  g.fillRect(head, -20, 1.5, 40);
  g.restore();
  overview(g, c, t, color);
  g.restore();
}
