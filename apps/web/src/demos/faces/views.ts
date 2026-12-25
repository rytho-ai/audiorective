import { colors, voices, type Beat } from "./engine";

export type Scene = { render(): void; destroy(): void };
// Positions in a 100 x 45 stage, shared by the rendering and accessible hit areas.
export function point(face: number, row: number, n: number) {
  if (face === 1) {
    const angle = (n * Math.PI) / 8,
      r = 19 - row * 3.85;
    return [50 + r * Math.sin(angle), (22.5 - r * Math.cos(angle)) / 0.45, 3.7];
  }
  if (face === 2) return [8 + n * 5.6, 50 + (row - 1.5) * 16 + Math.sin(n * 0.4 + row * 0.33) * 12, 5.4];
  if (face === 3) return [6.5 + n * 5.6 + row, 30 + row * 18, 5.4];
  return [12 + n * 5.43 + Math.floor(n / 4) * 0.65, 31 + row * 18, 5.04];
}
export function resize(canvas: HTMLCanvasElement) {
  const width = Math.max(100, Math.round(canvas.clientWidth * Math.min(devicePixelRatio, 2)));
  if (canvas.width === width && canvas.height === Math.round(width * 0.45)) return false;
  canvas.width = width;
  canvas.height = Math.round(width * 0.45);
  return true;
}
export function orbit(canvas: HTMLCanvasElement, beat: Beat): Scene {
  const c = canvas.getContext("2d")!;
  function disk(x: number, y: number, r: number, color: string, fill = true) {
    c.beginPath();
    c.arc(x, y, r, 0, 2 * Math.PI);
    if (fill) {
      c.fillStyle = color;
      c.fill();
    } else {
      c.strokeStyle = color;
      c.stroke();
    }
  }
  return {
    render() {
      resize(canvas);
      c.setTransform(canvas.width / 100, 0, 0, canvas.height / 45, 0, 0);
      c.clearRect(0, 0, 100, 45);
      const phase = beat.phase,
        theta = (phase * Math.PI) / 8;
      c.lineWidth = 0.09;
      c.strokeStyle = "#354957";
      c.beginPath();
      c.moveTo(3, 22.5);
      c.lineTo(97, 22.5);
      c.stroke();
      for (let k = 0; k < 128; k++) {
        const a = (k * Math.PI) / 64;
        disk(50 + 21.6 * Math.sin(a), 22.5 - 21.6 * Math.cos(a), k % 8 ? 0.065 : 0.17, k % 8 ? "#657780" : "#edeade");
      }
      c.save();
      c.translate(50, 22.5);
      c.rotate(theta);
      const gradient = c.createLinearGradient(-10, -18, 0, -18);
      gradient.addColorStop(0, "#83e5e500");
      gradient.addColorStop(1, "#83e5e52e");
      c.fillStyle = gradient;
      c.beginPath();
      c.moveTo(0, 0);
      c.arc(0, 0, 21, -2.3, -Math.PI / 2);
      c.fill();
      c.fillStyle = "#baeee8";
      c.fillRect(-0.055, -21, 0.11, 15);
      c.restore();
      c.textAlign = "center";
      c.fillStyle = "#e5fff9";
      c.font = "4.5px monospace";
      c.fillText(String(Math.floor(phase) + 1).padStart(2, "0"), 50, 23.5);
      c.font = "1px monospace";
      c.fillText("STEP", 50, 26);
      for (let v = 0; v < 4; v++) {
        disk(50, 22.5, 19 - v * 3.85, colors[v] + "78", false);
        c.fillStyle = colors[v];
        c.font = "1.25px monospace";
        const x = v < 2 ? 15 : 85,
          y = v % 2 ? 28 : 15;
        c.fillText(voices[v].toUpperCase(), x, y);
        for (let n = 0; n < 16; n++) {
          const [px, py] = point(1, v, n),
            on = beat.active(v * 16 + n),
            now = Math.floor(phase) === n;
          c.fillStyle = on ? colors[v] : "#273844";
          c.fillRect(x - 8.7 + n * 1.1, y + 1.8, 0.8, now ? 2 : 0.85);
          if (on) {
            c.shadowColor = colors[v];
            c.shadowBlur = canvas.width * 0.012;
          }
          disk(px, py * 0.45, on ? 1.24 : 0.77, on ? colors[v] : "#152430");
          c.shadowBlur = 0;
          disk(px, py * 0.45, now ? 1.66 : 1.03, now ? "white" : colors[v] + "99", false);
        }
      }
    },
    destroy() {},
  };
}
