import { Application, Graphics, Text } from "pixi.js";
import { engine, VOICE_COUNT } from "./audio/engine";
import { SCALE, cutoffAt, noteCenter, noteIndexAt } from "./scale";

const { voices, analyser } = engine;

declare global {
  interface Window {
    __engine?: typeof engine;
  }
}
if (typeof window !== "undefined") window.__engine = engine;

const BG = 0x151616;
const RAISED = 0x303333;
const ACCENT = 0xf4af53;
const ACCENT_2 = 0x8dbda8;
const LINE = 0x424742;
const BAR_GAP = 1;
const TRAIL_MAX = 28;
const MONO = "ui-monospace, SFMono-Regular, Menlo, monospace";

interface Touch {
  voice: number;
  x: number;
  y: number;
  trail: Array<{ x: number; y: number }>;
  born: number;
}
interface Ripple {
  x: number;
  y: number;
  age: number;
}

export async function mountPixi(container: HTMLElement): Promise<() => void> {
  const app = new Application();
  await app.init({ background: BG, resizeTo: container, antialias: true, autoDensity: true, resolution: window.devicePixelRatio || 1 });
  container.appendChild(app.canvas);
  app.canvas.style.touchAction = "none";
  app.canvas.style.display = "block";
  app.canvas.style.cursor = "crosshair";

  // Boot: autoStart arms a one-shot gesture listener and resumes the AudioContext.
  const disposers: Array<() => void> = [engine.core.autoStart(container)];

  const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)");

  // Scale lines + note labels: static layer, rebuilt on resize.
  const grid = new Graphics();
  const labels = SCALE.map((n) => new Text({ text: n.name, style: { fontFamily: MONO, fontSize: 10, fill: LINE } }));
  app.stage.addChild(grid);
  for (const l of labels) {
    l.anchor.set(0.5, 1);
    app.stage.addChild(l);
  }
  const bars = new Graphics();
  const fx = new Graphics();
  app.stage.addChildAt(bars, 0);
  app.stage.addChild(fx);

  const layout = (): void => {
    const w = app.screen.width;
    const h = app.screen.height;
    grid.clear();
    SCALE.forEach((n, i) => {
      const x = noteCenter(i) * w;
      const root = n.name.startsWith("A");
      grid
        .moveTo(x, 0)
        .lineTo(x, h - 18)
        .stroke({ width: 1, color: root ? RAISED : LINE, alpha: root ? 0.9 : 0.45 });
      labels[i]!.position.set(x, h - 4);
      labels[i]!.style.fill = root ? ACCENT_2 : LINE;
      labels[i]!.visible = w > 330 || i % 2 === 0;
    });
  };
  layout();
  app.renderer.on("resize", layout);

  // Pointer -> voice. One voice per pointerId; DOM pointer events give true multi-touch.
  const touches = new Map<number, Touch>();
  const ripples: Ripple[] = [];

  const apply = (t: Touch, e: PointerEvent): void => {
    const r = app.canvas.getBoundingClientRect();
    const nx = (e.clientX - r.left) / r.width;
    const ny = (e.clientY - r.top) / r.height;
    const idx = noteIndexAt(nx);
    const v = voices[t.voice]!;
    v.params.frequency.value = SCALE[idx]!.freq;
    v.params.cutoff.value = cutoffAt(ny);
    t.x = Math.max(0, Math.min(1, nx)) * app.screen.width;
    t.y = Math.max(0, Math.min(1, ny)) * app.screen.height;
  };

  const onDown = (e: PointerEvent): void => {
    if (touches.has(e.pointerId)) return;
    const used = new Set([...touches.values()].map((t) => t.voice));
    let voice = -1;
    for (let i = 0; i < VOICE_COUNT; i++)
      if (!used.has(i)) {
        voice = i;
        break;
      }
    if (voice < 0) return;
    e.preventDefault();
    app.canvas.setPointerCapture(e.pointerId);
    const t: Touch = { voice, x: 0, y: 0, trail: [], born: performance.now() };
    touches.set(e.pointerId, t);
    apply(t, e);
    voices[voice]!.press();
    if (!reduceMotion.matches) ripples.push({ x: t.x, y: t.y, age: 0 });
  };
  const onMove = (e: PointerEvent): void => {
    const t = touches.get(e.pointerId);
    if (t) apply(t, e);
  };
  const onUp = (e: PointerEvent): void => {
    const t = touches.get(e.pointerId);
    if (!t) return;
    voices[t.voice]!.release();
    touches.delete(e.pointerId);
  };
  const c = app.canvas;
  c.addEventListener("pointerdown", onDown);
  c.addEventListener("pointermove", onMove);
  c.addEventListener("pointerup", onUp);
  c.addEventListener("pointercancel", onUp);
  disposers.push(() => {
    c.removeEventListener("pointerdown", onDown);
    c.removeEventListener("pointermove", onMove);
    c.removeEventListener("pointerup", onUp);
    c.removeEventListener("pointercancel", onUp);
    for (const v of voices) v.release();
  });

  // Per-frame: spectrum (polled; analyser bytes have no signal to subscribe to) + pucks.
  const bins = analyser.binCount;
  const spectrum = analyser.createFrequencyBuffer();
  const shown = Math.floor(bins * 0.75); // the top bins are near-silent; spread the rest wider
  app.ticker.add((ticker) => {
    const w = app.screen.width;
    const h = app.screen.height;
    analyser.readFrequencies(spectrum);
    bars.clear();
    const barW = w / shown;
    for (let i = 0; i < shown; i++) {
      const mag = spectrum[i]! / 255;
      const barH = mag * h * 0.85;
      bars.rect(i * barW, h - barH, Math.max(1, barW - BAR_GAP), barH).fill({ color: ACCENT, alpha: 0.12 + mag * 0.5 });
    }

    fx.clear();
    const still = reduceMotion.matches;
    const dt = ticker.deltaMS / 1000;
    for (let i = ripples.length - 1; i >= 0; i--) {
      const r = ripples[i]!;
      r.age += dt;
      if (r.age > 0.8) {
        ripples.splice(i, 1);
        continue;
      }
      fx.circle(r.x, r.y, 12 + r.age * 90).stroke({ width: 1.5, color: ACCENT_2, alpha: 1 - r.age / 0.8 });
    }
    for (const t of touches.values()) {
      if (!still) {
        t.trail.push({ x: t.x, y: t.y });
        if (t.trail.length > TRAIL_MAX) t.trail.shift();
        for (let i = 1; i < t.trail.length; i++) {
          const p = t.trail[i - 1]!;
          const q = t.trail[i]!;
          const k = i / t.trail.length;
          fx.moveTo(p.x, p.y)
            .lineTo(q.x, q.y)
            .stroke({ width: 1 + k * 5, color: ACCENT, alpha: k * 0.5, cap: "round" });
        }
      }
      const pulse = still ? 0 : Math.sin((performance.now() - t.born) / 120) * 2;
      fx.circle(t.x, t.y, 30 + pulse).fill({ color: ACCENT, alpha: 0.18 });
      fx.circle(t.x, t.y, 16).fill({ color: ACCENT });
      // Guide to the note being played.
      fx.moveTo(t.x, t.y)
        .lineTo(t.x, app.screen.height - 18)
        .stroke({ width: 1, color: ACCENT, alpha: 0.5 });
    }
  });

  return () => {
    for (const d of disposers) d();
    app.destroy(true);
  };
}
