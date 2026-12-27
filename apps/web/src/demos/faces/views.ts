import { colors, voices, type Beat } from "./engine";
export type Scene = { render(): void; destroy(): void };
export const width = 1600,
  height = 900;
export const angle = (n: number) => (n * Math.PI) / 8 - Math.PI / 2;
export const radius = (v: number) => 323 - v * 64;
export const wave = (x: number, v: number) => 450 + (v - 1.5) * 114 + 157 * Math.sin(x * 0.0049 + v * 0.46 - 2.7);
export const center = (n: number) => 450 + 116 * Math.cos((n * Math.PI) / 8);
// One 16:9 coordinate system for hit testing, artwork and transitions.
export function point(face: number, v: number, n: number) {
  if (face === 1) return [800 + Math.cos(angle(n)) * radius(v), 450 + Math.sin(angle(n)) * radius(v), 52];
  if (face === 2) {
    const x = 122 + n * 90.5;
    return [x, wave(x, v), 74];
  }
  if (face === 3) return [163 + 85 * n, center(n) - 99 + 66 * v, 69];
  return [297 + 72 * n + Math.floor(n / 4) * 11, 365 + 99 * v, 64];
}
export function resolution(canvas: HTMLCanvasElement) {
  return Math.max(16, Math.round(canvas.clientWidth * Math.min(devicePixelRatio, 2)));
}

export function orbit(canvas: HTMLCanvasElement, beat: Beat): Scene {
  const c = canvas.getContext("2d")!;
  function circle(x: number, y: number, r: number, color: string, w = 0) {
    c.beginPath();
    c.arc(x, y, r, 0, Math.PI * 2);
    if (w) {
      c.strokeStyle = color;
      c.lineWidth = w;
      c.stroke();
    } else {
      c.fillStyle = color;
      c.fill();
    }
  }
  function label(s: string, x: number, y: number, size: number, color: string, bold = false) {
    c.fillStyle = color;
    c.font = bold ? "600 " + size + "px 'Barlow Condensed'" : size + "px 'IBM Plex Mono',monospace";
    c.fillText(s, x, y);
  }
  const ivory = "#fff3d8",
    accent = "#ffb344";
  return {
    render() {
      const pixels = resolution(canvas);
      if (canvas.width !== pixels) {
        canvas.width = pixels;
        canvas.height = Math.round((pixels * height) / width);
      }
      c.setTransform(canvas.width / width, 0, 0, canvas.height / height, 0, 0);
      c.clearRect(0, 0, width, height);
      const phase = beat.phase,
        step = Math.floor(phase);
      c.textAlign = "center";
      c.save();
      c.translate(800, 450);
      for (let i = 0; i < 256; i++) {
        const n = i / 16,
          a = angle(n);
        c.fillStyle = i % 16 ? "#bba17680" : ivory;
        if (i % 16 === 0) {
          label(String(n + 1).padStart(2, "0"), Math.cos(a) * 392, Math.sin(a) * 392 + 7, 20, step === n ? accent : ivory);
          c.fillStyle = "#ffe8bf27";
          c.rotate(a);
          c.fillRect(95, 0, 255, 1.2);
          c.rotate(-a);
        }
        c.rotate(a);
        c.fillRect(367, 0, i % 16 ? (i % 2 ? -5 : -8) : -16, i % 16 ? 1.4 : 3);
        c.rotate(-a);
      }
      circle(0, 0, 348, "#fff1cc50", 1);
      c.rotate(angle(phase));
      const gradient = c.createLinearGradient(0, -180, 0, 0);
      gradient.addColorStop(0, "#ffb34400");
      gradient.addColorStop(1, "#ffb34465");
      c.fillStyle = gradient;
      c.beginPath();
      c.moveTo(0, 0);
      c.arc(0, 0, 348, -0.55, 0);
      c.fill();
      c.shadowBlur = 16;
      c.shadowColor = accent;
      c.fillStyle = accent;
      c.fillRect(90, -2, 265, 4);
      c.restore();
      circle(800, 450, 94, "#0d0b09");
      circle(800, 450, 94, accent, 2);
      label(String(step + 1).padStart(2, "0"), 800, 477, 102, ivory, true);
      label("STEP", 800, 507, 16, accent);
      for (let v = 0; v < 4; v++) {
        const color = colors[v],
          x = v < 2 ? 225 : 1375,
          y = v % 2 ? 545 : 275;
        label("0" + (v + 1), x - 105, y, 19, color);
        label(voices[v].toUpperCase(), x, y, 38, ivory, true);
        c.fillStyle = "#fff3d836";
        c.fillRect(x - 124, y + 143, 248, 1);
        circle(800, 450, radius(v), color + "94", 2);
        for (let n = 0; n < 16; n++) {
          const [px, py] = point(1, v, n),
            active = beat.active(v * 16 + n);
          const h = active ? (n === step ? 85 : 52) : 7;
          c.fillStyle = active ? color : "#ffffff36";
          c.fillRect(x - 126 + 16 * n, y + 73 - h / 2, 10, h);
          if (active) {
            c.shadowColor = color;
            c.shadowBlur = canvas.width * (n === step ? 0.03 : 0.015);
            circle(px, py, 20, color);
            c.shadowBlur = 0;
            circle(px, py, 26, n === step ? ivory : color + "99", 2);
            circle(px - 5, py - 6, 6, ivory);
          } else {
            circle(px, py, 10, "#16110c");
            circle(px, py, 10, color, 2);
          }
        }
      }
    },
    destroy() {},
  };
}
