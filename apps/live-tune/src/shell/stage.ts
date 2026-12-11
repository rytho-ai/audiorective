// The scrolling pitch stage (canvas). Display only: it plots the frames it is given.
import { clamp, noteName, scaleMask } from "./scale";
import type { PitchFrame, Scale } from "./types";

const WIN_MS = 8000;
interface Frame {
  t: number; // wall ms (performance.now timeline)
  det: number | null;
  tgt: number | null;
}

export function createStage(cv: HTMLCanvasElement, ctxInfo: () => { key: number; scale: Scale; running: boolean }) {
  const g = cv.getContext("2d")!;
  let frames: Frame[] = [];
  let offset: number | null = null; // wall ms minus engine ms, tracked as the smallest seen
  let lastTime = -Infinity;
  let lastWall = 0;
  let range: [number, number] | null = null;
  let center = 64;
  let frozenAt: number | null = null;

  const resize = () => {
    const r = cv.getBoundingClientRect(),
      d = window.devicePixelRatio || 1;
    cv.width = Math.round(r.width * d);
    cv.height = Math.round(r.height * d);
    g.setTransform(d, 0, 0, d, 0, 0);
  };
  const ro = new ResizeObserver(resize);
  ro.observe(cv);
  resize();

  function push(f: PitchFrame) {
    const wall = performance.now();
    if (f.time < lastTime - 1) clear(); // the engine's clock restarted
    lastTime = f.time;
    const o = wall - f.time * 1000;
    // earliest-arrival estimate, relaxed by 1 ms per second so clock drift cannot pin it forever
    offset = offset === null ? o : Math.min(offset + 0.001 * (wall - lastWall), o);
    lastWall = wall;
    frames.push({ t: f.time * 1000 + offset, det: f.detectedMidi, tgt: f.targetMidi });
    const cut = wall - WIN_MS - 2000;
    let k = 0;
    while (k < frames.length && frames[k]!.t < cut) k++;
    if (k) frames.splice(0, k);
  }
  function clear() {
    frames = [];
    offset = null;
    lastTime = -Infinity;
  }
  const freeze = (on: boolean) => (frozenAt = on ? performance.now() : null);

  function draw() {
    const w = cv.clientWidth,
      h = cv.clientHeight,
      now = frozenAt ?? performance.now();
    g.clearRect(0, 0, w, h);
    const { key, scale, running } = ctxInfo();
    const mask = scaleMask(key, scale);
    const recent = frames.filter((f) => f.t > now - 1500 && f.det !== null);
    if (!range && recent.length) center += (recent.reduce((a, f) => a + f.det!, 0) / recent.length - center) * 0.03;
    const lo = range ? range[0] : center - 10,
      hi = range ? range[1] : center + 10;
    const lineX = w - 50,
      nowX = w - 55,
      left = 64;
    const Y = (m: number) => h - 14 - ((m - lo) / (hi - lo)) * (h - 28);
    const X = (t: number) => nowX - ((now - t) / WIN_MS) * (nowX - left);
    const last = [...frames].reverse().find((f) => f.tgt !== null && now - f.t < 300);
    const curT = last ? Math.round(last.tgt!) : null;
    g.fillStyle = "rgba(255,179,71,.06)";
    g.fillRect(lineX, 4, w - lineX - 4, h - 8);
    g.strokeStyle = "rgba(255,179,71,.5)";
    g.lineWidth = 2;
    g.beginPath();
    g.moveTo(lineX, 4);
    g.lineTo(lineX, h - 4);
    g.stroke();
    g.font = '12px "Bricolage Grotesque", sans-serif';
    g.textBaseline = "middle";
    for (let n = Math.ceil(lo); n <= Math.floor(hi); n++) {
      const on = mask[((n % 12) + 12) % 12],
        y = Y(n);
      g.strokeStyle = on ? "rgba(244,230,207,.16)" : "rgba(244,230,207,.05)";
      g.lineWidth = 1;
      g.beginPath();
      g.moveTo(left, y + 0.5);
      g.lineTo(w - 6, y + 0.5);
      g.stroke();
      if (on) {
        g.fillStyle = n === curT ? "#ffb347" : "#8c7d6c";
        g.fillText(noteName(n), 16, y);
      }
    }
    const line = (key: "det" | "tgt", style: string, width: number, glow?: string) => {
      g.save();
      g.beginPath();
      g.rect(left - 4, 0, nowX - left + 8, h);
      g.clip();
      g.strokeStyle = style;
      g.lineWidth = width;
      g.lineJoin = g.lineCap = "round";
      if (glow) {
        g.shadowColor = glow;
        g.shadowBlur = 14;
      }
      g.beginPath();
      let pen = false,
        pt = 0;
      for (const f of frames) {
        const v = f[key];
        if (v === null || f.t < now - WIN_MS - 200 || (pen && f.t - pt > 150)) {
          pen = false;
          if (v === null) continue;
        }
        const x = X(f.t),
          y = Y(v);
        if (pen) g.lineTo(x, y);
        else g.moveTo(x, y);
        pen = true;
        pt = f.t;
      }
      g.stroke();
      g.restore();
    };
    line("tgt", "rgba(255,179,71,.9)", 12, "rgba(255,179,71,.8)");
    line("det", "#f4e6cf", 2.5);
    const cur = [...frames].reverse().find((f) => now - f.t < 250 && f.det !== null);
    if (cur && running) {
      const dy = Y(cur.det!),
        ty = Y(cur.tgt ?? cur.det!);
      g.fillStyle = "#f4e6cf";
      g.beginPath();
      g.arc(nowX, clamp(dy, 6, h - 6), 7, 0, 7);
      g.fill();
      g.strokeStyle = "#ffb347";
      g.lineWidth = 3;
      g.beginPath();
      g.arc(nowX, clamp(ty, 6, h - 6), 10, 0, 7);
      g.stroke();
    }
  }
  return {
    push,
    clear,
    freeze,
    draw,
    setRange: (lo: number, hi: number) => (range = hi > lo ? [lo, hi] : null),
    setAuto: () => (range = null),
    destroy: () => ro.disconnect(),
  };
}
