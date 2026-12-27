import { colors, type Beat } from "./engine";
import { point } from "./views";

// Move each step between its actual hit targets. The sequencer keeps playing
// independently of the time spent drawing the transition.
export function connect(stage: HTMLElement, beat: Beat, from: number, to: number) {
  if (from >= 4 || to >= 4 || from === to || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  const surface = stage.querySelector<HTMLElement>(".surface");
  if (!surface || surface.clientWidth / surface.clientHeight < 1.6) return;
  const layer = document.createElement("canvas");
  layer.className = "traces";
  const c = layer.getContext("2d")!;
  layer.width = surface.clientWidth * 1.5;
  layer.height = surface.clientHeight * 1.5;
  surface.appendChild(layer);
  c.setTransform(layer.width / 1600, 0, 0, layer.height / 900, 0, 0);
  const nodes = Array.from({ length: 64 }, (_, i) => {
    const v = i >> 4,
      n = i % 16;
    const [sx, sy] = point(from, v, n),
      [tx, ty] = point(to, v, n);
    return { v, n, sx, sy, tx, ty, active: beat.active(i) };
  });
  const time = performance.now(),
    duration = 60000 / beat.clock.bpm.value;
  let raf = 0;
  function animate(now: number) {
    const t = Math.min(1, (now - time) / duration);
    c.clearRect(0, 0, 1600, 900);
    c.fillStyle = "rgba(9,10,12," + (1 - t ** 5) + ")";
    c.fillRect(0, 0, 1600, 900);
    for (const { sx, sy, tx, ty, v, n, active } of nodes) {
      const u = Math.min(1, Math.max(0, (t - n * 0.009) * 1.23));
      const p = u * u * (3 - 2 * u);
      const x = sx + (tx - sx) * p,
        y = sy + (ty - sy) * p - Math.sin(p * Math.PI) * (70 - v * 30);
      c.globalAlpha = (active ? 1 : 0.32) * (1 - t ** 5);
      c.fillStyle = active ? colors[v] : "#9fabb5";
      c.beginPath();
      c.arc(x, y, active ? 19 : 9, 0, Math.PI * 2);
      c.fill();
      if (active) {
        c.strokeStyle = colors[v] + "77";
        c.lineWidth = 3;
        c.beginPath();
        c.moveTo(x, y);
        c.lineTo(x - (tx - sx) * Math.sin(p * Math.PI) * 0.16, y - (ty - sy) * 0.06 * Math.sin(p * Math.PI));
        c.stroke();
      }
    }
    c.globalAlpha = 1;
    if (t < 1) raf = requestAnimationFrame(animate);
    else layer.remove();
  }
  animate(time);
  return () => {
    cancelAnimationFrame(raf);
    layer.remove();
  };
}
