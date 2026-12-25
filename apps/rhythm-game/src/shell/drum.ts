import { t as translateLabel } from "../i18n";
// Drum line renderer. Ported from the approved mockup; the engine, judging and input are removed.
// Time -> position: x = HX + (note.time - now) * PPS, y = CY (see SHELL.md).
import { beatFrac, rnd, type Renderer, type State } from "./state";
import type { DrumNote, Judgment, NoteId, NotePos } from "./types";

export const DW = 1440;
export const DH = 900;
export const HX = 232; // strike target (drum centre), design px
export const CY = 476;
export const SHOW = 1.7; // seconds of chart visible ahead of the drum
export const PPS = (DW - HX + 90) / SHOW; // design px per second

const KEY_TYPE: Record<string, "centre" | "rim"> = { F: "centre", J: "centre", D: "rim", K: "rim" };
const PSH = "rgba(90,58,40,.28)";

type Particle = {
  k: "conf" | "spark";
  x: number;
  y: number;
  vx: number;
  vy: number;
  p: number;
  life: number;
  col: string;
  rot?: number;
  vr?: number;
  r?: number;
};

export function createDrum(cv: HTMLCanvasElement, g: CanvasRenderingContext2D, S: State): Renderer {
  const st = {
    sq: 0,
    sv: 0,
    tilt: 0,
    tv: 0,
    rimFlash: 0,
    flash: 0,
    flick: 0,
    shake: 0,
    sw: 0,
    swv: 0,
    disp: 0,
    rip: [] as { type: string; p: number; k: number }[],
    par: [] as Particle[],
  };
  let W = 0,
    H = 0,
    K = 1,
    SC = 1,
    OX = 0,
    OY = 0,
    last = performance.now();
  const lay: { key: string; cv: HTMLCanvasElement | null } = { key: "", cv: null };
  const night = () => S.theme === "night";
  const TXTF = () => (night() ? '"Noto Sans TC"' : '"LXGW WenKai TC"');

  function fit() {
    const d = devicePixelRatio,
      w = cv.clientWidth,
      h = cv.clientHeight;
    if (cv.width !== Math.round(w * d) || cv.height !== Math.round(h * d)) {
      cv.width = Math.round(w * d);
      cv.height = Math.round(h * d);
    }
    W = w;
    H = h;
    SC = Math.min(W / DW, H / DH);
    OX = (W - DW * SC) / 2;
    OY = (H - DH * SC) / 2;
    K = SC * d;
  }
  const toScreen = (x: number, y: number): [number, number] => [OX + x * SC, OY + y * SC];

  // ---- static layers (prerendered per theme + scale) ----
  function layer() {
    const key = S.theme + ":" + Math.round(K * 100);
    if (lay.key === key && lay.cv) return lay.cv;
    const o = document.createElement("canvas");
    o.width = Math.ceil(DW * K);
    o.height = Math.ceil(DH * K);
    const c = o.getContext("2d")!;
    c.scale(K, K);
    (night() ? staticNight : staticPaper)(c, K);
    lay.key = key;
    lay.cv = o;
    return o;
  }
  function staticNight(c: CanvasRenderingContext2D) {
    const gr = c.createLinearGradient(0, 0, 0, 420);
    gr.addColorStop(0, "#07080c");
    gr.addColorStop(1, "#1e2433");
    c.fillStyle = gr;
    c.fillRect(0, 0, DW, 420);
    c.fillStyle = "#11141c";
    c.beginPath();
    "0,420 0,350 60,350 60,320 130,320 130,360 210,360 210,300 260,300 260,340 380,340 380,310 450,310 450,365 560,365 560,330 640,330 640,290 700,290 700,350 820,350 820,320 900,320 900,370 1010,370 1010,300 1080,300 1080,340 1190,340 1190,315 1270,315 1270,355 1360,355 1360,330 1440,330 1440,420"
      .split(" ")
      .forEach((p, i) => {
        const [x, y] = p.split(",").map(Number);
        if (i) c.lineTo(x, y);
        else c.moveTo(x, y);
      });
    c.fill();
    (
      [
        [70, 330, 0.6],
        [222, 314, 0.5],
        [652, 302, 0.6],
        [1024, 316, 0.5],
        [1284, 326, 0.6],
      ] as const
    ).forEach(([x, y, a]) => {
      c.globalAlpha = a;
      c.fillStyle = "#ffb347";
      c.fillRect(x, y, 6, 8);
    });
    c.globalAlpha = 1;
    c.strokeStyle = "#3a3f4c";
    [520, 880, 1100].forEach((x) => {
      c.lineWidth = 7;
      c.beginPath();
      c.moveTo(x, 420);
      c.lineTo(x, 210);
      c.stroke();
      c.lineWidth = 6;
      c.beginPath();
      c.moveTo(x, 214);
      c.lineTo(x + 40, 214);
      c.stroke();
    });
    c.fillStyle = "#1b1d22";
    c.fillRect(0, 420, DW, 110);
    c.fillStyle = "#f2efe6";
    c.fillRect(0, 420, DW, 5);
    c.fillRect(0, 525, DW, 5);
    c.fillStyle = "#2b2e36";
    c.fillRect(0, 530, DW, 22);
    c.fillStyle = "#0d0f14";
    c.fillRect(0, 552, DW, 348);
    c.fillStyle = "#e8741f";
    c.fillRect(221, 560, 14, 190);
  }
  function staticPaper(c: CanvasRenderingContext2D, k: number) {
    const sh = () => {
      c.shadowColor = "rgba(90,58,40,.28)";
      c.shadowBlur = 10 * k;
      c.shadowOffsetY = 6 * k;
    };
    sh();
    c.fillStyle = "#e7b8a3";
    c.fill(new Path2D("M0,330 C200,230 380,260 560,300 C720,336 820,250 980,240 C1160,230 1300,300 1440,270 L1440,900 L0,900 Z"));
    c.fillStyle = "#9cc3b3";
    c.fill(new Path2D("M0,600 C240,560 420,590 640,610 C860,630 1060,570 1440,600 L1440,900 L0,900 Z"));
    c.fillStyle = "#fbf6ec";
    c.fillRect(0, 420, DW, 112);
    c.fillStyle = "#47766e";
    c.fill(new Path2D("M0,720 C260,690 520,730 760,712 C1000,694 1220,730 1440,710 L1440,900 L0,900 Z"));
  }

  function wrap(text: string, x: number, y: number, maxW: number, lh: number) {
    let line = "",
      yy = y;
    for (const word of text.split(/\s+/)) {
      const next = line ? line + " " + word : word;
      if (line && g.measureText(next).width > maxW) {
        g.fillText(translateLabel(line), x, yy);
        yy += lh;
        line = word;
      } else line = next;
    }
    g.fillText(translateLabel(line), x, yy);
  }
  const pulseAt = (now: number) => {
    const f = beatFrac(S, now);
    return f == null ? 0 : Math.pow(1 - f, 3);
  };
  function beatTicks(now: number, col: string, a0: number, a1: number, y0: number, y1: number) {
    if (!S.tempo || (S.phase !== "play" && S.phase !== "paused")) return;
    const b = 60 / S.tempo.bpm,
      f = S.tempo.first;
    for (let k = Math.max(0, Math.floor((now - 0.3 - f) / b)); f + k * b < now + SHOW; k++) {
      const x = HX + (f + k * b - now) * PPS;
      g.globalAlpha = k % 4 === 0 ? a1 : a0;
      g.fillStyle = col;
      g.fillRect(x - 1.5, y0, 3, 14);
      g.fillRect(x - 1.5, y1 - 14, 3, 14);
    }
    g.globalAlpha = 1;
  }

  // ================= NIGHT ROAD =================
  function sceneNight(now: number, pulse: number) {
    const fl = st.flick,
      perf = performance.now();
    for (const [x, y] of [
      [566, 222],
      [926, 222],
      [1146, 222],
    ]) {
      const j = 1 - fl * (0.3 + 0.25 * Math.sin(perf / 21 + x)),
        a = Math.max(0.25, (0.8 + 0.2 * pulse) * j),
        r = 80 * (1 + 0.22 * fl + 0.06 * pulse);
      const lg = g.createRadialGradient(x, y, 0, x, y, r);
      lg.addColorStop(0, "#ffd08a");
      lg.addColorStop(0.25, "rgba(255,154,46,.55)");
      lg.addColorStop(1, "rgba(255,154,46,0)");
      g.globalAlpha = a;
      g.fillStyle = lg;
      g.beginPath();
      g.arc(x, y, r, 0, 7);
      g.fill();
      g.globalAlpha = Math.min(0.3, (0.08 + 0.06 * pulse + 0.12 * fl) * j);
      g.fillStyle = "#ff9a2e";
      g.beginPath();
      g.ellipse(x, 475, 150, 40, 0, 0, 7);
      g.fill();
    }
    g.globalAlpha = 0.35;
    g.strokeStyle = "#f2efe6";
    g.lineWidth = 3;
    g.setLineDash([40, 30]);
    g.lineDashOffset = (now * PPS) % 70;
    g.beginPath();
    g.moveTo(0, 475);
    g.lineTo(DW, 475);
    g.stroke();
    g.setLineDash([]);
    g.globalAlpha = 1;
    beatTicks(now, "#f2efe6", 0.16, 0.38, 440, 510);
    for (const r of st.rip) {
      const a = (perf - r.p) / 520;
      if (a > 1) continue;
      g.globalAlpha = (1 - a) * 0.7;
      g.strokeStyle = r.type === "centre" ? "#ffb347" : "#f2efe6";
      g.lineWidth = 4;
      g.beginPath();
      g.arc(HX, CY, 114 + a * 70 * r.k, 0, 7);
      g.stroke();
    }
    g.globalAlpha = 1;
  }
  function mirror(pulse: number) {
    const sc = 1 + 0.05 * st.sq,
      fl = st.flash;
    g.save();
    g.translate(HX, CY);
    g.rotate(st.tilt * 0.03);
    g.scale(sc, sc);
    const gl = g.createRadialGradient(0, 0, 0, 0, 0, 192),
      ga = Math.min(1, 0.45 + 0.45 * fl + 0.08 * pulse);
    gl.addColorStop(0, `rgba(255,154,46,${ga})`);
    gl.addColorStop(0.594, `rgba(255,154,46,${ga})`);
    gl.addColorStop(1, "rgba(255,154,46,0)");
    g.fillStyle = gl;
    g.beginPath();
    g.arc(0, 0, 192, 0, 7);
    g.fill();
    const bg = g.createRadialGradient(-27.4, -36.5, 0, -27.4, -36.5, 206.5);
    bg.addColorStop(0, "#9fb6d8");
    bg.addColorStop(0.35, "#3b4f72");
    bg.addColorStop(1, "#121a2a");
    g.fillStyle = bg;
    g.beginPath();
    g.arc(0, 0, 114, 0, 7);
    g.fill();
    if (fl > 0) {
      g.globalAlpha = 0.6 * fl;
      g.fillStyle = "#ffb347";
      g.beginPath();
      g.arc(0, 0, 98, 0, 7);
      g.fill();
      g.globalAlpha = 1;
    }
    g.strokeStyle = "#e8741f";
    g.lineWidth = 16;
    g.beginPath();
    g.arc(0, 0, 106, 0, 7);
    g.stroke();
    if (st.rimFlash > 0) {
      g.globalAlpha = st.rimFlash;
      g.strokeStyle = "#ffe2a8";
      g.lineWidth = 6;
      g.beginPath();
      g.arc(0, 0, 112, 0, 7);
      g.stroke();
      g.globalAlpha = 1;
    }
    g.strokeStyle = "rgba(255,208,138,.85)";
    g.lineWidth = 4;
    g.beginPath();
    g.arc(0, 0, 54 + 2 * pulse, 0, 7);
    g.stroke();
    g.restore();
  }
  function noteNight(n: DrumNote, x: number, a: number, sc: number) {
    const rim = n.type === "rim",
      r = (n.big ? 56 : 38) * sc;
    g.save();
    g.translate(x, CY);
    g.globalAlpha = a;
    const amber = () => {
      const gr = g.createRadialGradient(-r * 0.2, -r * 0.24, 0, -r * 0.2, -r * 0.24, r * 1.35);
      gr.addColorStop(0, "#ffe2a8");
      gr.addColorStop(0.45, "#ffb347");
      gr.addColorStop(1, "#d77412");
      return gr;
    };
    g.shadowColor = !rim ? "rgba(255,154,46,.75)" : "rgba(242,239,230,.6)";
    g.shadowBlur = (n.big ? 34 : 24) * K;
    if (!rim) {
      g.fillStyle = amber();
      g.beginPath();
      g.arc(0, 0, r, 0, 7);
      g.fill();
      g.shadowBlur = 0;
      if (n.big) {
        g.strokeStyle = "#f2efe6";
        g.lineWidth = 12 * sc;
        g.beginPath();
        g.arc(0, 0, r - 6 * sc, 0, 7);
        g.stroke();
      }
    } else {
      g.strokeStyle = "#f2efe6";
      g.lineWidth = 12 * sc;
      g.beginPath();
      g.arc(0, 0, r - 6 * sc, 0, 7);
      g.stroke();
      g.shadowBlur = 0;
      if (n.big) {
        g.lineWidth = 3;
        g.beginPath();
        g.arc(0, 0, r - 20 * sc, 0, 7);
        g.stroke();
      }
    }
    g.shadowBlur = 0;
    if (n.big) {
      g.fillStyle = !rim ? "#3a1a05" : "#f2efe6";
      g.font = '800 24px "Barlow Condensed",sans-serif';
      g.textAlign = "center";
      g.textBaseline = "middle";
      g.fillText(!rim ? "F+J" : "D+K", 0, 1);
    }
    g.restore();
  }
  const JL = { perfect: "Perfect", good: "Good", miss: "Miss", wrong: "Wrong key" };
  const subText = (j: { offsetMs?: number | null }) =>
    j.offsetMs == null ? "" : `${j.offsetMs < 0 ? "Early" : "Late"} ${Math.abs(j.offsetMs).toFixed(0)} ms`;
  function judgeNight(perf: number) {
    const j = S.live;
    if (!j) return;
    const a = perf - j.at;
    if (a > 950) return;
    const sub = subText(j),
      s = j.text ?? JL[j.kind];
    const sc = 1 + 0.35 * Math.pow(Math.max(0, 1 - a / 150), 2),
      al = a < 700 ? 1 : 1 - (a - 700) / 250;
    const col = (
      { perfect: ["#f2c230", "#07080c"], good: ["#ff9a2e", "#07080c"], miss: ["#d8312a", "#f2efe6"], wrong: ["#d8312a", "#f2efe6"] } as const
    )[j.kind];
    g.save();
    g.globalAlpha = al;
    g.translate(232, 225);
    g.scale(sc, sc);
    g.save();
    g.rotate(Math.PI / 4);
    g.fillStyle = col[0];
    g.fillRect(-78, -78, 156, 156);
    g.fillStyle = "#07080c";
    g.fillRect(-75, -75, 150, 150);
    g.fillStyle = col[0];
    g.fillRect(-69, -69, 138, 138);
    g.restore();
    g.fillStyle = col[1];
    g.textAlign = "center";
    g.textBaseline = "middle";
    if (j.kind === "wrong") {
      g.font = `900 24px ${TXTF()},sans-serif`;
      g.fillText(translateLabel(s), 0, 0);
    } else {
      g.font = `900 44px ${TXTF()},sans-serif`;
      g.fillText(translateLabel(s), 0, sub ? -16 : 0);
      if (sub) {
        g.font = '800 20px "Barlow Condensed","Noto Sans TC",sans-serif';
        g.fillText(translateLabel(sub), 0, 20);
      }
    }
    g.restore();
  }
  function hudNight(perf: number) {
    g.textBaseline = "alphabetic";
    g.textAlign = "left";
    g.fillStyle = "#f2efe6";
    g.font = `900 56px ${TXTF()},sans-serif`;
    g.letterSpacing = "3px";
    g.fillText("Downbeat", 420, 124, 300); // below the button row
    g.letterSpacing = "0px";
    g.fillStyle = "#ff9a2e";
    g.font = '600 18px "Barlow Condensed",sans-serif';
    g.letterSpacing = "2.5px";
    g.fillText(translateLabel("Etude NO.1 · 120 BPM"), 742, 124);
    g.letterSpacing = "0px";
    const sc = String(Math.min(999999, Math.floor(st.disp))).padStart(6, "0");
    for (let i = 0; i < 6; i++) {
      g.fillStyle = "#f2efe6";
      g.fillRect(420 + i * 31, 144, 28, 40);
      g.fillStyle = "#07080c";
      g.font = '800 28px "Barlow Condensed",sans-serif';
      g.textAlign = "center";
      g.textBaseline = "middle";
      g.fillText(sc[i]!, 434 + i * 31, 165);
    }
    // speed-limit sign = combo
    const a = Math.max(0, 1 - (perf - S.popAt) / 170),
      m = Math.max(0, 1 - (perf - S.mileAt) / 450),
      p = 1 + 0.28 * a + 0.22 * m,
      dim = S.combo > 1 ? 1 : 0.4;
    g.save();
    g.translate(1285, 135);
    g.scale(p, p);
    g.rotate(Math.sin((perf - S.mileAt) / 40) * 0.05 * m);
    g.globalAlpha = dim;
    g.fillStyle = m > 0.05 ? "#ff4a3f" : "#d8312a";
    g.beginPath();
    g.arc(0, 0, 85, 0, 7);
    g.fill();
    g.fillStyle = "#f2efe6";
    g.beginPath();
    g.arc(0, 0, 68, 0, 7);
    g.fill();
    g.fillStyle = "#07080c";
    g.textAlign = "center";
    g.textBaseline = "middle";
    g.font = '800 72px "Barlow Condensed",sans-serif';
    g.fillText(String(S.combo), 0, -6);
    g.font = `900 14px ${TXTF()},sans-serif`;
    g.letterSpacing = "4px";
    g.fillText(translateLabel("Combo"), 2, 40);
    g.letterSpacing = "0px";
    g.restore();
    g.fillStyle = "rgba(242,239,230,.12)";
    g.fillRect(0, 0, DW, 5);
    g.fillStyle = "#ff9a2e";
    g.fillRect(0, 0, DW * S.progress, 5);
    g.fillStyle = "#9aa0ae";
    g.font = `500 14px ${TXTF()},sans-serif`;
    g.textAlign = "left";
    g.textBaseline = "alphabetic";
    wrap("Amber center F/J · White rim D/K. Hit both keys for big notes.", 1060, 706, 300, 24);
  }
  function keysNight() {
    (
      [
        ["D", "r", "Rim"],
        ["F", "c", "Center"],
        ["J", "c", "Center"],
        ["K", "r", "Rim"],
      ] as const
    ).forEach(([l, t, lab], i) => {
      const x = 420 + i * 148,
        on = S.down.has(l),
        y = 640 + (on ? 4 : 0);
      g.fillStyle = on ? "#16934f" : "#0f6b3c";
      g.strokeStyle = "#f2efe6";
      g.lineWidth = 3;
      g.beginPath();
      g.roundRect(x + 1.5, y + 1.5, 127, 117, 9);
      g.fill();
      g.stroke();
      if (on) {
        g.fillStyle = "rgba(255,255,255,.12)";
        g.beginPath();
        g.roundRect(x + 4, y + 4, 122, 112, 7);
        g.fill();
      }
      const dx = x + 65,
        dy = y + 25;
      g.save();
      if (t === "c") {
        g.shadowColor = "rgba(255,154,46,.9)";
        g.shadowBlur = (on ? 22 : 10) * K;
        g.fillStyle = on ? "#ffe2a8" : "#ffb347";
        g.beginPath();
        g.arc(dx, dy, 13, 0, 7);
        g.fill();
      } else {
        g.shadowColor = "rgba(242,239,230,.8)";
        g.shadowBlur = (on ? 18 : 0) * K;
        g.strokeStyle = "#f2efe6";
        g.lineWidth = 5;
        g.beginPath();
        g.arc(dx, dy, 10.5, 0, 7);
        g.stroke();
      }
      g.restore();
      g.fillStyle = "#f2efe6";
      g.textAlign = "center";
      g.textBaseline = "middle";
      g.font = '800 34px "Barlow Condensed",sans-serif';
      g.fillText(l, x + 65, y + 63);
      g.font = `500 13px ${TXTF()},sans-serif`;
      g.fillText(translateLabel(lab), x + 65, y + 98);
    });
  }

  // ================= PAPERCRAFT =================
  function paperShadow(draw: () => void) {
    g.save();
    g.shadowColor = PSH;
    g.shadowBlur = 10 * K;
    g.shadowOffsetY = 6 * K;
    draw();
    g.restore();
  }
  function scenePaper(pulse: number) {
    const sp = 1 + 0.035 * pulse;
    paperShadow(() => {
      g.fillStyle = "#f2a65a";
      g.beginPath();
      g.arc(1010, 200, 88 * sp, 0, 7);
      g.fill();
    });
    g.fillStyle = "#f6c27f";
    g.beginPath();
    g.arc(1010, 200, 60 * sp, 0, 7);
    g.fill();
  }
  function paperLines(now: number) {
    g.strokeStyle = "#b07a5a";
    g.lineWidth = 3;
    g.lineCap = "round";
    g.setLineDash([6, 10]);
    g.lineDashOffset = (now * PPS) % 16;
    [432, 520].forEach((y) => {
      g.beginPath();
      g.moveTo(0, y);
      g.lineTo(DW, y);
      g.stroke();
    });
    g.setLineDash([]);
    g.lineCap = "butt";
    beatTicks(now, "#b07a5a", 0.22, 0.5, 444, 508);
  }
  function drumPaper(pulse: number) {
    const q = st.sq,
      sx = 1 + 0.1 * q + 0.012 * pulse,
      sy = 1 - 0.13 * q + 0.012 * pulse;
    g.save();
    g.translate(HX, CY + 100 * (1 - sy));
    g.rotate(st.tilt * 0.04);
    g.scale(sx, sy);
    paperShadow(() => {
      g.fillStyle = "#e5735c";
      g.beginPath();
      g.arc(0, 0, 118, 0, 7);
      g.fill();
    });
    if (st.rimFlash > 0) {
      g.globalAlpha = st.rimFlash;
      g.fillStyle = "#3f8f86";
      g.beginPath();
      g.arc(0, 0, 118, 0, 7);
      g.fill();
      g.globalAlpha = 1;
      g.fillStyle = "#e5735c";
      g.beginPath();
      g.arc(0, 0, 118 - 12 * st.rimFlash, 0, 7);
      g.fill();
    }
    g.fillStyle = "#fbf6ec";
    g.beginPath();
    g.arc(0, 0, 86, 0, 7);
    g.fill();
    g.strokeStyle = "#5a3a28";
    g.lineWidth = 3;
    g.lineJoin = "round";
    g.beginPath();
    "232,362 268,392 304,384 312,428 346,454 320,494 340,534 296,550 290,590 250,584 214,592 188,560 146,560 150,516 118,488 150,452 136,412 178,404 196,366 232,362"
      .split(" ")
      .forEach((p, i) => {
        const [x, y] = p.split(",").map(Number);
        if (i) g.lineTo(x! - 232, y! - 476);
        else g.moveTo(x! - 232, y! - 476);
      });
    g.stroke();
    g.fillStyle = st.flash > 0.3 ? "#f8e4d6" : "#f3d9c8";
    g.beginPath();
    g.arc(0, 0, 52 * (1 - 0.08 * q), 0, 7);
    g.fill();
    g.restore();
  }
  function notePaper(n: DrumNote, x: number, a: number, sc: number) {
    const rim = n.type === "rim",
      r = (n.big ? 58 : 40) * sc;
    g.save();
    g.translate(x, CY);
    g.globalAlpha = a;
    g.save();
    g.beginPath();
    g.rect(-200, -200, 400, 400);
    g.arc(0, 0, r, 0, 7);
    g.clip("evenodd");
    g.fillStyle = PSH;
    g.beginPath();
    g.arc(3, 6, r, 0, 7);
    g.fill();
    g.restore();
    if (n.big) {
      g.fillStyle = "#e3b23c";
      g.beginPath();
      g.arc(0, 0, r, 0, 7);
      g.fill();
      g.strokeStyle = !rim ? "#e5735c" : "#3f8f86";
      g.lineWidth = 12 * sc;
      g.beginPath();
      g.arc(0, 0, r - 6 * sc, 0, 7);
      g.stroke();
    } else if (!rim) {
      g.fillStyle = "#e5735c";
      g.beginPath();
      g.arc(0, 0, r, 0, 7);
      g.fill();
    } else {
      g.strokeStyle = "#3f8f86";
      g.lineWidth = 14 * sc;
      g.beginPath();
      g.arc(0, 0, r - 7 * sc, 0, 7);
      g.stroke();
    }
    if (n.big) {
      g.fillStyle = "#5a3a28";
      g.font = '700 22px "Fredoka",sans-serif';
      g.textAlign = "center";
      g.textBaseline = "middle";
      g.fillText(!rim ? "F+J" : "D+K", 0, 1);
    }
    g.restore();
  }
  function judgePaper(perf: number) {
    const j = S.live;
    if (!j) return;
    const a = perf - j.at;
    if (a > 950) return;
    const sub = subText(j),
      s = j.text ?? JL[j.kind],
      wrong = j.kind === "wrong";
    const sc = 1 + 0.3 * Math.pow(Math.max(0, 1 - a / 160), 2),
      al = a < 700 ? 1 : 1 - (a - 700) / 250,
      rot = ((-6 + 7 * Math.sin(a / 45) * Math.max(0, 1 - a / 300)) * Math.PI) / 180;
    const ink = { perfect: "#c4563f", good: "#3f8f86", miss: "#7a6a62", wrong: "#7a6a62" }[j.kind];
    g.save();
    g.globalAlpha = al;
    g.translate(182, 245);
    g.rotate(rot);
    g.scale(sc, sc);
    g.font = wrong ? `700 30px ${TXTF()},serif` : `700 52px ${TXTF()},serif`;
    const w1 = g.measureText(s).width;
    g.font = '500 16px "Fredoka",sans-serif';
    const w2 = sub ? g.measureText(sub).width : 0,
      w = Math.max(w1, w2) + 52,
      h = wrong ? 72 : 98;
    g.fillStyle = "rgba(90,58,40,.25)";
    g.beginPath();
    g.rect(-w / 2 + 4, -h / 2 + 6, w, h);
    g.fill();
    g.fillStyle = "#fbf6ec";
    g.fillRect(-w / 2, -h / 2, w, h);
    g.fillStyle = ink;
    g.textAlign = "center";
    g.textBaseline = "middle";
    g.font = wrong ? `700 30px ${TXTF()},serif` : `700 52px ${TXTF()},serif`;
    g.fillText(translateLabel(s), 0, sub ? -9 : 0);
    if (sub) {
      g.fillStyle = "#3b2a22";
      g.font = '500 16px "Fredoka",sans-serif';
      g.fillText(translateLabel(sub), 0, 27);
    }
    g.restore();
  }
  function hudPaper(perf: number) {
    g.textBaseline = "alphabetic";
    g.textAlign = "left";
    g.fillStyle = "#3b2a22";
    g.font = `700 64px ${TXTF()},serif`;
    g.fillText("Downbeat", 400, 125);
    g.font = '500 17px "Fredoka",sans-serif';
    g.letterSpacing = "1px";
    g.fillText(translateLabel("Etude No.1 · 120 BPM"), 400, 160);
    g.letterSpacing = "0px";
    // score (the mockup showed none in this theme; a small line so setScore is visible everywhere)
    g.fillStyle = "#6b5243";
    g.font = `400 16px ${TXTF()},serif`;
    g.fillText(translateLabel("Score"), 400, 198);
    g.fillStyle = "#3b2a22";
    g.font = '700 26px "Fredoka",sans-serif';
    g.letterSpacing = "1.5px";
    g.fillText(String(Math.min(999999, Math.floor(st.disp))).padStart(6, "0"), 446, 200);
    g.letterSpacing = "0px";
    // hanging combo tag
    const a = Math.max(0, 1 - (perf - S.popAt) / 200),
      m = Math.max(0, 1 - (perf - S.mileAt) / 500),
      dim = S.combo > 1 ? 1 : 0.55;
    g.save();
    g.translate(1289, 0);
    g.rotate((st.sw * Math.PI) / 180);
    g.translate(-1289, 0);
    g.fillStyle = "#5a3a28";
    g.fillRect(1288, 0, 2, 76);
    g.save();
    g.translate(1288, 154);
    g.rotate((4 * Math.PI) / 180);
    g.fillStyle = "rgba(90,58,40,.25)";
    g.beginPath();
    g.roundRect(-82 + 4, -88 + 7, 164, 176, [12, 12, 18, 18]);
    g.fill();
    g.globalAlpha = dim;
    g.fillStyle = m > 0.05 ? "#fff3c4" : "#fbf6ec";
    g.beginPath();
    g.roundRect(-82, -88, 164, 176, [12, 12, 18, 18]);
    g.fill();
    g.strokeStyle = "#5a3a28";
    g.lineWidth = 3;
    g.beginPath();
    g.arc(0, -64, 5.5, 0, 7);
    g.stroke();
    const p = 1 + 0.3 * a + 0.2 * m;
    g.save();
    g.translate(0, 4);
    g.scale(p, p);
    g.fillStyle = "#3f8f86";
    g.textAlign = "center";
    g.textBaseline = "middle";
    g.font = '700 80px "Fredoka",sans-serif';
    g.fillText(String(S.combo), 0, -6);
    g.restore();
    g.fillStyle = "#3b2a22";
    g.font = `700 18px ${TXTF()},serif`;
    g.letterSpacing = "5px";
    g.fillText(translateLabel("Combo"), 3, 64);
    g.letterSpacing = "0px";
    g.restore();
    g.restore();
    g.fillStyle = "rgba(90,58,40,.14)";
    g.fillRect(0, 0, DW, 6);
    g.fillStyle = "#e5735c";
    g.fillRect(0, 0, DW * S.progress, 6);
    g.fillStyle = "#fff";
    g.font = `400 16px ${TXTF()},serif`;
    g.textAlign = "left";
    wrap("Coral center F/J · Teal rim D/K. Hit both keys for big notes.", 1010, 806, 320, 26);
  }
  function keysPaper() {
    (
      [
        ["D", "r", "Rim", -3],
        ["F", "c", "Center", 2],
        ["J", "c", "Center", -1],
        ["K", "r", "Rim", 3],
      ] as const
    ).forEach(([l, t, lab, rot], i) => {
      const x = 420 + i * 140,
        on = S.down.has(l),
        y = 752 + (on ? 3 : 0);
      g.save();
      g.translate(x + 61, y + 52);
      g.rotate((rot * Math.PI) / 180);
      g.translate(-61, -52);
      g.fillStyle = "rgba(90,58,40,.25)";
      g.beginPath();
      g.roundRect(on ? 1 : 3, on ? 2 : 5, 122, 104, 12);
      g.fill();
      g.fillStyle = on ? (t === "c" ? "#f8d9cf" : "#d3ebe5") : "#fbf6ec";
      g.beginPath();
      g.roundRect(0, 0, 122, 104, 12);
      g.fill();
      const col = t === "c" ? "#e5735c" : "#3f8f86";
      if (t === "c") {
        g.fillStyle = col;
        g.beginPath();
        g.arc(61, 20.5, 12, 0, 7);
        g.fill();
      } else {
        g.strokeStyle = col;
        g.lineWidth = 5;
        g.beginPath();
        g.arc(61, 20.5, 9.5, 0, 7);
        g.stroke();
      }
      g.fillStyle = "#3b2a22";
      g.textAlign = "center";
      g.textBaseline = "middle";
      g.font = '700 30px "Fredoka",sans-serif';
      g.fillText(l, 61, 53);
      g.font = `400 14px ${TXTF()},serif`;
      g.fillText(translateLabel(lab), 61, 85);
      g.restore();
    });
  }

  function particles(perf: number) {
    for (const p of st.par) {
      const t = (perf - p.p) / 1000,
        a = t / p.life;
      if (a > 1) continue;
      if (p.k === "conf") {
        g.save();
        g.globalAlpha = a > 0.7 ? 1 - (a - 0.7) / 0.3 : 1;
        g.translate(p.x + p.vx * t, p.y + p.vy * t + 1100 * t * t);
        g.rotate(((p.rot! + p.vr! * t) * Math.PI) / 180);
        g.fillStyle = p.col;
        g.fillRect(-7, -4.5, 14, 9);
        g.restore();
      } else {
        g.globalAlpha = 1 - a;
        g.fillStyle = p.col;
        g.beginPath();
        g.arc(p.x + p.vx * t, p.y + p.vy * t + 600 * t * t, p.r! * (1 - a * 0.5), 0, 7);
        g.fill();
      }
    }
    g.globalAlpha = 1;
    st.par = st.par.filter((p) => perf - p.p < p.life * 1000);
  }

  function springs(dt: number) {
    st.sv += (-380 * st.sq - 17 * st.sv) * dt;
    st.sq += st.sv * dt;
    st.tv += (-260 * st.tilt - 12 * st.tv) * dt;
    st.tilt += st.tv * dt;
    st.swv += (-320 * st.sw - 7 * st.swv) * dt;
    st.sw += st.swv * dt;
    st.rimFlash = Math.max(0, st.rimFlash - dt * 4.5);
    st.shake = Math.max(0, st.shake - dt * 40);
    st.flick = Math.max(0, st.flick - dt * 4);
    st.flash = Math.max(0, st.flash - dt * 6);
    st.disp += (S.score - st.disp) * Math.min(1, dt * 9);
    if (Math.abs(S.score - st.disp) < 0.5) st.disp = S.score;
  }

  const notePlaying = () => S.phase === "play" || S.phase === "paused";
  const noteX = (n: DrumNote, now: number) => HX + (n.time - now) * PPS;

  function draw(now: number) {
    const perf = performance.now(),
      dt = Math.min(0.05, (perf - last) / 1000);
    last = perf;
    springs(dt);
    fit();
    const d = devicePixelRatio,
      nt = night(),
      pulse = pulseAt(now);
    g.setTransform(d, 0, 0, d, 0, 0);
    g.fillStyle = nt ? "#07080c" : "#f7e9d7";
    g.fillRect(0, 0, W, H);
    if (nt) {
      g.fillStyle = "#0d0f14";
      g.fillRect(0, OY + 552 * SC, W, H);
    } else {
      g.fillStyle = "#47766e";
      g.fillRect(0, OY + 720 * SC, W, H);
    }
    g.setTransform(K, 0, 0, K, d * OX, d * OY);
    g.save();
    if (st.shake > 0) g.translate(rnd(-st.shake, st.shake) * 0.5, rnd(-st.shake, st.shake) * 0.5);
    if (!nt) scenePaper(pulse);
    g.drawImage(layer(), 0, 0, DW, DH);
    if (nt) sceneNight(now, pulse);
    else paperLines(now);
    if (nt) mirror(pulse);
    else drumPaper(pulse);
    if (notePlaying())
      for (const n of S.drum) {
        const x = noteX(n, now);
        if (x > DW + 200 || x < -120) continue;
        const dr = nt ? noteNight : notePaper,
          mk = S.marks.get(n.id);
        if (mk?.state === "hit") {
          const a = (perf - mk.at) / 160;
          if (a >= 0 && a < 1) dr(n, HX, 1 - a, 1 + a * (nt ? 0.8 : -0.35));
          continue;
        }
        dr(n, x, mk?.state === "miss" ? 0.28 : 1, 1);
      }
    particles(perf);
    visualPad(now, nt);
    g.restore();
    if (nt) {
      judgeNight(perf);
      hudNight(perf);
      keysNight();
    } else {
      judgePaper(perf);
      hudPaper(perf);
      keysPaper();
    }
    if (S.countdown) countdown(nt);
    g.setTransform(1, 0, 0, 1, 0, 0);
  }
  function countdown(nt: boolean) {
    g.save();
    g.setTransform(K, 0, 0, K, devicePixelRatio * OX, devicePixelRatio * OY);
    g.textAlign = "center";
    g.textBaseline = "middle";
    if (nt) {
      g.fillStyle = "#f2efe6";
      g.font = `900 54px ${TXTF()},sans-serif`;
      g.fillText(translateLabel(S.countdown!), 720, 300);
    } else {
      g.fillStyle = "rgba(90,58,40,.25)";
      g.beginPath();
      g.roundRect(624, 255, 200, 90, 14);
      g.fill();
      g.fillStyle = "#fbf6ec";
      g.beginPath();
      g.roundRect(620, 250, 200, 90, 14);
      g.fill();
      g.fillStyle = "#c4563f";
      g.font = `700 46px ${TXTF()},serif`;
      g.fillText(translateLabel(S.countdown!), 720, 297);
    }
    g.restore();
  }
  /** Visual calibration pad: a disc that lights while flashAt <= now < flashAt + 0.12. */
  function visualPad(now: number, nt: boolean) {
    if (!S.visualPad) return;
    const on = S.flashAt != null && now >= S.flashAt && now < S.flashAt + 0.12;
    g.save();
    g.beginPath();
    g.arc(720, 330, 110, 0, 7);
    g.fillStyle = on ? (nt ? "#fff4dc" : "#e3b23c") : nt ? "rgba(242,239,230,.08)" : "rgba(90,58,40,.08)";
    g.fill();
    g.lineWidth = 6;
    g.strokeStyle = nt ? "#f2efe6" : "#b07a5a";
    g.setLineDash(on ? [] : [10, 12]);
    g.stroke();
    g.restore();
  }

  function physical(type: "centre" | "rim", big: boolean) {
    const k = big ? 1.5 : 1;
    if (type === "centre") {
      st.sv += 11 * k;
      st.sq = Math.max(st.sq, 0.6);
    } else {
      st.tv += (Math.random() < 0.5 ? -1 : 1) * 4 * k;
      st.rimFlash = 1;
      st.sv += 2.5;
    }
    st.flash = Math.max(st.flash, big ? 1 : 0.8);
    st.rip.push({ type, p: performance.now(), k });
    if (st.rip.length > 12) st.rip.shift();
  }

  return {
    draw,
    keyDown(id, opts) {
      S.down.add(id);
      const t = KEY_TYPE[id];
      if (t) physical(t, !!opts.big);
    },
    keyUp(id) {
      S.down.delete(id);
    },
    hitFx(target, opts) {
      if (target !== "centre" && target !== "rim") return;
      const now = performance.now(),
        big = opts.big ? 2 : 1,
        cnt = (opts.kind === "good" ? 8 : 14) * big;
      for (let i = 0; i < cnt; i++) {
        if (!night()) {
          const a = rnd(-Math.PI * 0.95, -Math.PI * 0.05),
            sp = rnd(300, 760);
          st.par.push({
            k: "conf",
            x: HX + rnd(-30, 30),
            y: CY - 40,
            vx: Math.cos(a) * sp,
            vy: Math.sin(a) * sp,
            p: now,
            life: rnd(0.7, 1.05),
            col: ["#e5735c", "#3f8f86", "#e3b23c"][i % 3]!,
            rot: rnd(0, 360),
            vr: rnd(-540, 540),
          });
        } else {
          const a = rnd(-1.3, 0.45),
            sp = rnd(220, 640);
          st.par.push({
            k: "spark",
            x: HX + 40,
            y: CY,
            vx: Math.cos(a) * sp,
            vy: Math.sin(a) * sp,
            p: now,
            life: rnd(0.3, 0.6),
            col: ["#ffb347", "#ffe2a8", "#f2efe6"][i % 3]!,
            r: rnd(2, 4.5),
          });
        }
      }
      st.shake = opts.big ? 12 : Math.max(st.shake, 3);
      st.flick = 1;
      st.flash = 1;
      st.swv += (S.combo % 2 ? 1 : -1) * 110;
    },
    milestone() {},
    judgment(j: Judgment) {
      if (j.kind === "miss") st.flick = Math.max(st.flick, 0.4);
    },
    notePos(id: NoteId, now: number): NotePos | null {
      const n = S.drum.find((m) => m.id === id);
      if (!n) return null;
      fit();
      const x = noteX(n, now),
        [sx, sy] = toScreen(x, CY),
        [tx, ty] = toScreen(HX, CY);
      return { id, layout: "drum", x: sx, y: sy, targetX: tx, targetY: ty, errPx: Math.hypot(sx - tx, sy - ty), inRange: x <= DW + 200 && x >= -120 };
    },
    reset() {
      st.par = [];
      st.rip = [];
      st.disp = 0;
      st.flash = st.flick = st.shake = 0;
    },
  };
}
