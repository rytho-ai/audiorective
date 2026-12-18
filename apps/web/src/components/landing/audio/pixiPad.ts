import { Application, Graphics } from "pixi.js";
import { effect } from "alien-signals";
import type { LandingEngine } from "./setup";
import { padToParams, paramsToPad } from "./padCoordinates";

export async function mountPad(host: HTMLElement, engine: LandingEngine) {
  const app = new Application();
  const resolution = Math.min(window.devicePixelRatio || 1, 2);
  await app.init({ backgroundAlpha: 0, resizeTo: host, autoDensity: true, resolution, antialias: true, preference: "webgl" });
  const accent = 0xf4af53;
  host.appendChild(app.canvas);
  app.canvas.setAttribute("aria-hidden", "true");
  const graph = new Graphics();
  app.stage.addChild(graph);
  const spectrum = engine.analyser.createFrequencyBuffer();
  let x = 0;
  let y = 0;
  const dispose = effect(() => {
    const point = paramsToPad(engine.filter.params.frequency.value, engine.delay.params.wet.value);
    x = point.x;
    y = point.y;
  });
  const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)");
  const draw = () => {
    const { width: w, height: h } = app.screen;
    graph.clear();
    for (let i = 1; i < 4; i++) {
      graph
        .moveTo((w * i) / 4, 0)
        .lineTo((w * i) / 4, h)
        .stroke({ color: 0x454a46, width: 1 });
      graph
        .moveTo(0, (h * i) / 4)
        .lineTo(w, (h * i) / 4)
        .stroke({ color: 0x454a46, width: 1 });
    }
    if (!reducedMotion.matches) {
      engine.analyser.readFrequencies(spectrum);
      // Snap both edges to device pixels to keep narrow bars crisp on small screens.
      const step = (w * resolution) / spectrum.length;
      const gap = Math.round(resolution);
      spectrum.forEach((v, i) => {
        if (!v) return;
        const left = Math.round(i * step);
        const width = Math.max(1, Math.round((i + 1) * step) - left - gap);
        const height = (v / 255) * h * 0.6;
        graph.rect(left / resolution, h - height, width / resolution, height);
      });
      graph.fill({ color: accent, alpha: 0.78 });
    }
    graph
      .moveTo(x * (w - 16) + 8, 0)
      .lineTo(x * (w - 16) + 8, h)
      .stroke({ color: accent, alpha: 0.5, width: 1 });
    graph
      .moveTo(0, y * (h - 16) + 8)
      .lineTo(w, y * (h - 16) + 8)
      .stroke({ color: accent, alpha: 0.5, width: 1 });
    graph
      .circle(x * (w - 16) + 8, y * (h - 16) + 8, 7)
      .fill(accent)
      .stroke({ color: 0x212522, width: 2 });
  };
  app.ticker.add(draw);
  let pointer: number | null = null;
  const write = (event: PointerEvent) => {
    const rect = app.canvas.getBoundingClientRect();
    const params = padToParams((event.clientX - rect.left - 8) / (rect.width - 16), (event.clientY - rect.top - 8) / (rect.height - 16));
    engine.filter.params.frequency.value = params.frequency;
    engine.delay.params.wet.value = params.wet;
  };
  const down = (event: PointerEvent) => {
    pointer = event.pointerId;
    app.canvas.setPointerCapture(pointer);
    write(event);
  };
  const move = (event: PointerEvent) => {
    if (pointer === event.pointerId) write(event);
  };
  const up = () => {
    pointer = null;
  };
  app.canvas.addEventListener("pointerdown", down);
  app.canvas.addEventListener("pointermove", move);
  app.canvas.addEventListener("pointerup", up);
  app.canvas.addEventListener("pointercancel", up);
  const observer = new IntersectionObserver(([entry]) => {
    if (entry.isIntersecting) app.start();
    else app.stop();
  });
  observer.observe(host);
  return () => {
    observer.disconnect();
    dispose();
    app.canvas.removeEventListener("pointerdown", down);
    app.canvas.removeEventListener("pointermove", move);
    app.canvas.removeEventListener("pointerup", up);
    app.canvas.removeEventListener("pointercancel", up);
    app.destroy(true);
  };
}
