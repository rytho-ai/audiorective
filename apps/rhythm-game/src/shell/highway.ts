import { t as translateLabel } from "../i18n";
// Highway renderer. Ported from the approved mockup; the engine, judging and input are removed.
// Time -> position: s = 1 / (1 + K*clamp(dt,-0.2,4)/SHOW), y = Y0 + (YS-Y0)*s, x = 720 + u*lw*s (see SHELL.md).
import { beatFrac, clamp, hex, rnd, type Renderer, type State } from "./state";
import type { HighwayNote, HitFxOptions, Judgment, NoteId, NotePos } from "./types";

export const NL = 5;
export const SHOW = 1.6; // seconds of chart visible ahead of the strike line
export const K = 7; // perspective strength
export const ZRATE = K / SHOW;
const LBL = ["D", "F", "J", "K", "L"];
const FN = {
  n: '"Barlow Condensed","Noto Sans TC",sans-serif',
  nz: '"Noto Sans TC",sans-serif',
  p: 'Fredoka,"LXGW WenKai TC",sans-serif',
  pz: '"LXGW WenKai TC","Noto Sans TC",serif',
};
const PC = ["#e5735c", "#3f8f86", "#e3b23c", "#3f8f86", "#e5735c"]; // paper lane colours
const TH = {
  night: { YS: 760, keyY: 821, bloom: "High beam", bloomOn: "Full beam" },
  paper: { YS: 774, keyY: 847, bloom: "Bloom", bloomOn: "Full bloom" },
};
const JN = { perfect: "Perfect", good: "Good", miss: "Miss", wrong: "Wrong" };
const PSH = "rgba(90,58,40,.28)";
const CONF = ["#e5735c", "#3f8f86", "#e3b23c"];
const easeOutBack = (x: number) => {
  const c1 = 1.9,
    c3 = c1 + 1;
  return 1 + c3 * Math.pow(x - 1, 3) + c1 * Math.pow(x - 1, 2);
};

type Part = {
  x: number;
  y: number;
  vx: number;
  vy: number;
  g: number;
  life: number;
  age: number;
  c: string;
  r?: number;
  rot?: number;
  vr?: number;
  conf?: boolean;
};
type Ring = { x: number; y: number; c: string; age: number };

export function createHighway(cv: HTMLCanvasElement, g: CanvasRenderingContext2D, S: State): Renderer {
  const flare = Array<number>(NL).fill(-9e9);
  let parts: Part[] = [],
    rings: Ring[] = [];
  const odo = Array.from({ length: 6 }, () => ({ v: "0", pv: "0", t: -9e9 }));
  const G = { w: 0, h: 0, F: 1, ox: 0, oy: 0, cx: 720, Y0: 300, YS: 760, lw: 0, L: 0, R: 0, top: 0 };
  let layerCache: Record<string, HTMLCanvasElement & { pad?: number }> = {},
    layerSize = "",
    last = performance.now();
  const N = () => S.theme === "night";

  // ---------- geometry: one projection for everything (design space 1440x900, scaled to the window) ----------
  function layout() {
    const w = cv.clientWidth,
      h = cv.clientHeight,
      F = Math.min(h / 900, w / 1100),
      ox = w / 2 - 720 * F,
      oy = h - 900 * F,
      YS = TH[S.theme].YS;
    Object.assign(G, { w, h, F, ox, oy, cx: 720, Y0: 300, YS, lw: (0.76667 * (YS - 300)) / 2.5, L: -ox / F, R: (w - ox) / F, top: -oy / F });
  }
  /** s = projection scale of a note `dt` seconds before its time (1 at the strike line). */
  const sc = (dt: number) => 1 / (1 + (K * clamp(dt, -0.2, 4)) / SHOW);
  const yOf = (s: number) => G.Y0 + (G.YS - G.Y0) * s;
  const xOf = (u: number, s: number) => G.cx + u * G.lw * s; // u in lane units, -2.5..2.5 across the track
  const sOfY = (y: number) => (y - G.Y0) / (G.YS - G.Y0);
  const keyX = (i: number) => 720 + (i - 2) * 159.6;
  const KS = () => devicePixelRatio * G.F;
  const setDesign = () => {
    const d = devicePixelRatio,
      k = d * G.F;
    g.setTransform(k, 0, 0, k, d * G.ox, d * G.oy);
    g.globalAlpha = 1;
    g.globalCompositeOperation = "source-over";
    g.shadowBlur = 0;
    g.shadowOffsetX = 0;
    g.shadowOffsetY = 0;
    g.letterSpacing = "0px";
  };

  // ---------- small drawing helpers ----------
  const txt = (s: string, x: number, y: number, font: string, fill: string, al: CanvasTextAlign = "center", ls = 0) => {
    g.font = font;
    g.fillStyle = fill;
    g.textAlign = al;
    g.textBaseline = "middle";
    g.letterSpacing = ls + "px";
    g.fillText(translateLabel(s), x + (al === "center" ? ls / 2 : 0), y);
    g.letterSpacing = "0px";
  };
  const rr = (x: number, y: number, w: number, h: number, r: number | number[]) => {
    g.beginPath();
    g.roundRect(x, y, w, h, r);
  };
  const poly = (pts: number[][]) => {
    g.beginPath();
    pts.forEach(([x, y], i) => (i ? g.lineTo(x!, y!) : g.moveTo(x!, y!)));
    g.closePath();
  };
  const shadow = (c: string, blur: number, ox = 0, oy = 0) => {
    const k = KS();
    g.shadowColor = c;
    g.shadowBlur = blur * k;
    g.shadowOffsetX = ox * k;
    g.shadowOffsetY = oy * k;
  };
  const noShadow = () => {
    g.shadowBlur = 0;
    g.shadowOffsetX = 0;
    g.shadowOffsetY = 0;
  };
  function paperCard(
    cx: number,
    cy: number,
    w: number,
    h: number,
    rot: number,
    r: number,
    fill: string,
    inner: (() => void) | null,
    off: [number, number] = [4, 6],
    a = 0.25,
    sc_ = 1,
  ) {
    g.save();
    g.translate(cx, cy);
    g.rotate((rot * Math.PI) / 180);
    g.scale(sc_, sc_);
    rr(-w / 2 + off[0], -h / 2 + off[1], w, h, r);
    g.fillStyle = `rgba(90,58,40,${a})`;
    g.fill();
    rr(-w / 2, -h / 2, w, h, r);
    g.fillStyle = fill;
    g.fill();
    if (inner) inner();
    g.restore();
  }
  // offscreen layers (paper scenery): drawn once per size, then moved as a whole
  function layer(key: string, fn: (x: CanvasRenderingContext2D, k: number) => void) {
    const d = devicePixelRatio,
      pad = 30,
      W = Math.round(G.w * d),
      H = Math.round(G.h * d),
      sz = `${W}x${H}x${G.F.toFixed(3)}`;
    if (sz !== layerSize) {
      layerCache = {};
      layerSize = sz;
    }
    let c = layerCache[key];
    if (!c) {
      c = layerCache[key] = document.createElement("canvas");
      const P = Math.round(pad * d * G.F);
      c.width = W + 2 * P;
      c.height = H + 2 * P;
      c.pad = P;
      const x = c.getContext("2d")!;
      const k = d * G.F;
      x.setTransform(k, 0, 0, k, d * G.ox + P, d * G.oy + P);
      fn(x, k);
    }
    return c as HTMLCanvasElement & { pad: number };
  }
  function blit(c: HTMLCanvasElement & { pad: number }, dx = 0, dy = 0) {
    const k = KS();
    g.save();
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.drawImage(c, -c.pad + dx * k, -c.pad + dy * k);
    g.restore();
  }

  // streaming road paint: positions are in "z" (distance), the same axis the notes travel on
  const streamZ = (P: number, T: number) => -((((T * ZRATE) % P) + P) % P);
  function dashes(us: number[], P: number, len: number, V: V) {
    const base = streamZ(P, V.T);
    g.beginPath();
    for (const u of us)
      for (let z = base; z < 14; z += P) {
        const zf = z + len;
        if (zf <= 0.62) continue;
        const sn = 1 / Math.max(z, 0.62),
          sf = 1 / zf;
        g.moveTo(xOf(u, sn), yOf(sn));
        g.lineTo(xOf(u, sf), yOf(sf));
      }
    g.stroke();
  }

  interface V {
    now: number;
    perf: number;
    T: number;
    pulse: number;
    bl: boolean;
    play: boolean;
    N: boolean;
    dt: number;
  }

  // ================= 深夜道路 =================
  function sceneNight(V: V) {
    const { pulse, bl, perf } = V,
      { L, R, Y0, YS, top } = G,
      bot = 910,
      X0 = L - 80,
      WW = R - L + 160;
    g.fillStyle = "#07080c";
    g.fillRect(X0, top - 20, WW, 320 - top);
    let gr = g.createLinearGradient(0, 0, 0, 300);
    gr.addColorStop(0, "#07080c");
    gr.addColorStop(1, "#1c2130");
    g.fillStyle = gr;
    g.fillRect(X0, 0, WW, 300);
    g.fillStyle = hex("#ff9a2e", 0.12 + pulse * 0.06 + (bl ? 0.05 : 0));
    g.fillRect(X0, 292, WW, 10);
    g.fillStyle = "#0d0f14";
    g.fillRect(X0, 300, WW, 620);
    const rl = xOf(-2.5, sOfY(bot)),
      rr_ = xOf(2.5, sOfY(bot));
    g.fillStyle = "#1b1d22";
    poly([
      [720, 300],
      [rr_, bot],
      [rl, bot],
    ]);
    g.fill();
    if (bl) {
      gr = g.createLinearGradient(0, 900, 0, 330);
      gr.addColorStop(0, hex("#ffe9b0", 0.3 + pulse * 0.1));
      gr.addColorStop(1, hex("#ffe9b0", 0));
      g.fillStyle = gr;
      poly([
        [720, 300],
        [rr_, bot],
        [rl, bot],
      ]);
      g.fill();
    }
    for (let i = 0; i < NL; i++) {
      // lit lanes: the amber beam up the lane
      const f = clamp(1 - (perf - flare[i]!) / 340, 0, 1),
        a = Math.max(S.down.has(LBL[i]!) ? 0.38 : 0, f * 0.75);
      if (a <= 0.01) continue;
      gr = g.createLinearGradient(0, YS, 0, Y0);
      gr.addColorStop(0, hex("#ff9a2e", a));
      gr.addColorStop(1, hex("#ff9a2e", 0));
      g.fillStyle = gr;
      poly([
        [720, 300],
        [xOf(i - 2.5, 1), YS],
        [xOf(i - 1.5, 1), YS],
      ]);
      g.fill();
    }
    g.strokeStyle = hex("#f2efe6", bl ? 0.95 : 0.7);
    g.lineWidth = 3;
    g.lineCap = "butt";
    dashes([-1.5, -0.5, 0.5, 1.5], 0.5, 0.2, V);
    g.strokeStyle = "#f2efe6";
    g.lineWidth = 4;
    for (const sd of [-1, 1]) {
      g.beginPath();
      g.moveTo(720, 300);
      g.lineTo(xOf(sd * 2.5, sOfY(bot)), bot);
      g.stroke();
    }
    // street lamps, far -> near
    const PP = 1.094,
      base = streamZ(PP, V.T),
      mile = clamp(1 - (perf - S.mileAt) / 450, 0, 1),
      zs: number[] = [];
    for (let z = base; z < 14; z += PP) if (z > 0.62) zs.push(z);
    for (let q = zs.length - 1; q >= 0; q--) {
      const z = zs[q]!,
        s = 1 / z,
        fy = yOf(s),
        al = clamp((z - 0.62) / 0.5, 0, 1) * clamp(s / 0.1, 0, 1),
        ph = 404 * s;
      for (const sd of [-1, 1]) {
        const x = xOf(sd * 2.5, s);
        g.globalAlpha = al;
        g.fillStyle = hex("#ff9a2e", 0.08 + pulse * 0.05 + mile * 0.1 + (bl ? 0.05 : 0));
        g.beginPath();
        g.ellipse(x, fy + 10 * s, 170 * s, 30 * s, 0, 0, 7);
        g.fill();
        g.strokeStyle = "#3a3f4c";
        g.lineWidth = Math.max(1, 7 * s);
        g.beginPath();
        g.moveTo(x, fy);
        g.lineTo(x, fy - ph);
        g.stroke();
        const r = 96 * s * (1 + pulse * 0.1 + mile * 0.3 + (bl ? 0.12 : 0)),
          rg = g.createRadialGradient(x, fy - ph, 0, x, fy - ph, r);
        rg.addColorStop(0, "#ffd08a");
        rg.addColorStop(0.25, hex("#ff9a2e", 0.55));
        rg.addColorStop(1, hex("#ff9a2e", 0));
        g.fillStyle = rg;
        g.beginPath();
        g.arc(x, fy - ph, r, 0, 7);
        g.fill();
        g.globalAlpha = 1;
      }
    }
  }

  // ================= 紙雕立體 =================
  const lift = (x: CanvasRenderingContext2D, k: number) => {
    x.shadowColor = PSH;
    x.shadowBlur = 10 * k;
    x.shadowOffsetY = 6 * k;
  };
  function scenePaper(V: V) {
    const { pulse, bl, perf, T } = V,
      { L, R, top } = G,
      bot = 960;
    g.fillStyle = "#f7e9d7";
    g.fillRect(L - 80, top - 20, R - L + 160, 1000 - top);
    const sw = Math.sin((T * Math.PI) / 2),
      sunS = 1 + 0.02 * pulse + (bl ? 0.03 * Math.sin(perf / 120) : 0);
    g.save();
    g.translate(1080, 190 - pulse * 3);
    g.scale(sunS, sunS);
    if (bl) {
      g.rotate(perf / 4000);
      g.fillStyle = "#f6c27f";
      for (let i = 0; i < 14; i++) {
        g.rotate((Math.PI * 2) / 14);
        poly([
          [-14, -100],
          [14, -100],
          [0, -148],
        ]);
        g.fill();
      }
      g.rotate(-perf / 4000);
    }
    shadow(PSH, 10, 0, 6);
    g.fillStyle = "#f2a65a";
    g.beginPath();
    g.arc(0, 0, 92, 0, 7);
    g.fill();
    noShadow();
    g.fillStyle = "#f6c27f";
    g.beginPath();
    g.arc(0, 0, 64, 0, 7);
    g.fill();
    g.restore();
    const hill = (key: string, col: string, p: string) =>
      layer(key, (x, k) => {
        lift(x, k);
        x.fillStyle = col;
        x.fill(new Path2D(p));
      });
    blit(
      hill(
        "h1",
        "#e7b8a3",
        "M-600,300 L0,300 C180,170 360,190 520,260 C660,320 760,220 900,200 C1060,180 1240,250 1440,210 L2040,210 L2040,1000 L-600,1000 Z",
      ),
      sw * 6,
      -pulse * 2,
    );
    blit(
      hill(
        "h2",
        "#9cc3b3",
        "M-600,330 L0,330 C200,250 380,300 560,320 C700,336 800,290 960,276 C1140,262 1300,320 1440,300 L2040,300 L2040,1000 L-600,1000 Z",
      ),
      -sw * 4,
      -pulse * 3.5,
    );
    blit(
      layer("road", (x, k) => {
        lift(x, k);
        x.fillStyle = "#fbf6ec";
        const rl = xOf(-2.5, sOfY(bot)),
          rr_ = xOf(2.5, sOfY(bot));
        x.beginPath();
        x.moveTo(720, 300);
        x.lineTo(rr_, bot);
        x.lineTo(rl, bot);
        x.fill();
      }),
    );
    g.strokeStyle = "#b07a5a";
    g.lineWidth = 3.4;
    g.lineCap = "round";
    dashes([-1.5, -0.5, 0.5, 1.5], 0.22, 0.07, V);
    g.lineCap = "butt";
    const fg = (key: string, p: string) =>
      layer(key, (x, k) => {
        lift(x, k);
        x.fillStyle = "#5e8f86";
        x.fill(new Path2D(p));
      });
    blit(fg("fl", "M-600,1000 L-600,380 L0,380 C150,340 320,350 600,390 L260,900 L-340,1000 Z"));
    blit(fg("fr", "M2040,1000 L2040,380 L1440,380 C1290,340 1120,350 840,390 L1180,900 L1780,1000 Z"));
  }

  // ================= notes (shared timing, per-theme look) =================
  const noteEnd = (n: HighwayNote) => n.time + (n.duration && n.duration > 0 ? n.duration : 0);
  function drawNotes(V: V) {
    if (!V.play) return;
    const { T, N: nt } = V,
      { lw } = G;
    for (let i = S.highway.length - 1; i >= 0; i--) {
      const n = S.highway[i]!,
        dt = n.time - T,
        hold = !!n.duration && n.duration > 0,
        end = noteEnd(n);
      if (dt > SHOW || end - T < -0.19) continue;
      const mk = S.marks.get(n.id),
        dim = mk?.state === "miss",
        done = !!mk;
      if (done && !dim && !hold) continue;
      if (done && hold && !dim && end < T) continue;
      const fade = clamp((1 - dt / SHOW) * 6, 0, 1),
        s = sc(dt),
        amber = n.lane % 2 === 1,
        c = nt ? (amber ? "#ffb347" : "#f2efe6") : PC[n.lane]!,
        hw = nt ? 0.1 : 0.15;
      if (hold) {
        const sT = sc(Math.max(end - T, 0.0001)),
          sH = done && !dim ? 1 : s,
          yT = yOf(Math.max(sT, 0.001)),
          yH = yOf(sH),
          tg = g.createLinearGradient(0, yT, 0, yH);
        tg.addColorStop(0, hex(dim ? "#d8312a" : c, 0.12));
        tg.addColorStop(1, hex(dim ? "#d8312a" : c, done && !dim ? 0.9 : 0.6));
        g.fillStyle = tg;
        g.globalAlpha = dim ? 0.35 : fade;
        const l = n.lane - 2;
        poly([
          [xOf(l - hw, sT), yT],
          [xOf(l + hw, sT), yT],
          [xOf(l + hw, sH), yH],
          [xOf(l - hw, sH), yH],
        ]);
        g.fill();
        g.globalAlpha = 1;
      }
      if (done && !dim) continue;
      const x = xOf(n.lane - 2, s),
        y = yOf(s),
        w = lw * s * (nt ? 0.7 : 0.72),
        h = Math.max(nt ? 4 : 5, w * (nt ? 0.24 : 0.3));
      g.globalAlpha = (dim ? 0.35 : 1) * fade;
      if (nt) {
        if (!dim) shadow(amber ? "rgba(255,154,46,.6)" : "rgba(242,239,230,.45)", 13 * Math.max(s, 0.35), 0, 0);
        rr(x - w / 2, y - h / 2, w, h, Math.max(2, 6 * s));
        g.fillStyle = dim ? "#d8312a" : c;
        g.fill();
        noShadow();
        if (!dim) {
          g.fillStyle = "rgba(255,255,255,.55)";
          rr(x - w * 0.36, y - h * 0.34, w * 0.72, Math.max(1, h * 0.18), 2);
          g.fill();
        }
      } else {
        const o = 0.4 + 0.6 * s;
        rr(x - w / 2 + 3 * o, y - h / 2 + 5 * o, w, h, 6);
        g.fillStyle = PSH;
        g.fill();
        rr(x - w / 2, y - h / 2, w, h, 6);
        g.fillStyle = dim ? "#c9b8a6" : c;
        g.fill();
        if (!dim && w > 20) {
          g.fillStyle = "rgba(255,255,255,.22)";
          rr(x - w / 2, y - h / 2, w, h * 0.35, [6, 6, 0, 0]);
          g.fill();
        }
      }
      g.globalAlpha = 1;
    }
  }

  // ================= strike line =================
  function drawStrike(V: V) {
    const { perf, bl, N: nt } = V,
      { YS } = G,
      f = Math.max(...flare.map((t) => clamp(1 - (perf - t) / 300, 0, 1)), 0);
    if (nt) {
      const y0 = YS - 8,
        y1 = YS + 8;
      if (f > 0 || bl) shadow("#ff9a2e", 10 + f * 40 + (bl ? 12 : 0), 0, 0);
      g.fillStyle = f > 0.05 ? "#fff4dc" : "#f2efe6";
      poly([
        [xOf(-2.5, sOfY(y0)), y0],
        [xOf(2.5, sOfY(y0)), y0],
        [xOf(2.5, sOfY(y1)), y1],
        [xOf(-2.5, sOfY(y1)), y1],
      ]);
      g.fill();
      noShadow();
      for (let i = 0; i < NL; i++) {
        const fi = clamp(1 - (perf - flare[i]!) / 300, 0, 1);
        if (fi <= 0) continue; // the reflective stud flares at the bar
        g.globalAlpha = fi;
        shadow("rgba(255,154,46,.75)", 36, 0, 0);
        rr(xOf(i - 2, 1) - 49, YS - 16, 98, 32, 8);
        g.fillStyle = "#ffd08a";
        g.fill();
        noShadow();
        g.globalAlpha = 1;
      }
    } else {
      const half = 0.76667 * (YS - 300) + 4,
        tip = half + 11,
        k = 1 + 0.16 * f;
      g.save();
      g.translate(720, YS);
      g.scale(1, k);
      shadow(PSH, 10, 0, 6);
      poly([
        [-half, -26],
        [half, -26],
        [tip, 0],
        [half, 26],
        [-half, 26],
        [-tip, 0],
      ]);
      g.fillStyle = f > 0.05 ? "#ee8268" : "#e5735c";
      g.fill();
      noShadow();
      g.strokeStyle = "rgba(251,246,236,.55)";
      g.lineWidth = 2;
      g.setLineDash([4, 7]);
      g.lineCap = "round";
      g.beginPath();
      g.moveTo(-half + 14, 0);
      g.lineTo(half - 14, 0);
      g.stroke();
      g.setLineDash([]);
      g.restore();
      for (let i = 0; i < NL; i++) {
        const fi = clamp(1 - (perf - flare[i]!) / 360, 0, 1),
          a = Math.max(S.down.has(LBL[i]!) ? 0.14 : 0, fi * 0.34);
        if (a > 0.01) {
          // soft mustard beam
          const gr = g.createLinearGradient(0, YS - 26, 0, 560);
          gr.addColorStop(0, hex("#e3b23c", a));
          gr.addColorStop(1, hex("#e3b23c", 0));
          const yb = YS - 26,
            yt = 560;
          g.fillStyle = gr;
          poly([
            [xOf(i - 2.5, sOfY(yb)), yb],
            [xOf(i - 1.5, sOfY(yb)), yb],
            [xOf(i - 1.5, sOfY(yt)), yt],
            [xOf(i - 2.5, sOfY(yt)), yt],
          ]);
          g.fill();
        }
        if (fi > 0) {
          const x = xOf(i - 2, 1);
          paperCard(x, YS - 23 - (1 - fi) * 14, G.lw * 0.78, 34, -3, 8, "#e3b23c", null, [4, 6], 0.3 * fi, 1 + (1 - fi) * 0.25);
        }
      }
    }
  }

  // ================= keys =================
  function drawKeys(V: V) {
    const { N: nt, perf } = V,
      y = TH[S.theme].keyY;
    for (let i = 0; i < NL; i++) {
      const x = keyX(i),
        dn = S.down.has(LBL[i]!),
        f = clamp(1 - (perf - flare[i]!) / 200, 0, 1);
      if (nt) {
        g.save();
        g.translate(x, y + (dn ? 2 : 0));
        if (dn) shadow("rgba(216,49,42,.7)", 22, 0, 0);
        rr(-55, -29, 110, 58, 8);
        g.fillStyle = dn ? "#d8312a" : "#0f6b3c";
        g.fill();
        noShadow();
        g.strokeStyle = "#f2efe6";
        g.lineWidth = 3;
        rr(-53.5, -27.5, 107, 55, 7);
        g.stroke();
        txt(LBL[i]!, 0, 2, `800 34px ${FN.n}`, "#f2efe6");
        g.restore();
      } else {
        const dy = dn ? 3 : 0;
        paperCard(
          x,
          y + dy,
          104,
          62,
          [-3, 2, -1, 3, -2][i]!,
          10,
          dn ? "#fff1d6" : "#fbf6ec",
          () => {
            g.fillStyle = PC[i]!;
            g.beginPath();
            g.arc(-22, 1, 6 + (dn ? 2 : 0) + f * 2, 0, 7);
            g.fill();
            txt(LBL[i]!, 10, 2, `700 30px ${FN.p}`, "#3b2a22");
          },
          dn ? [1.5, 2.5] : [3, 5],
          0.25,
        );
      }
    }
  }

  // ================= particles =================
  function drawFx(V: V) {
    const { N: nt, bl, play, dt } = V;
    if (!nt && bl && play && Math.random() < clamp(0.55 * dt * 60, 0, 1))
      parts.push({
        x: G.L + rnd() * (G.R - G.L),
        y: G.top - 10,
        vx: (rnd() - 0.5) * 60,
        vy: 60 + rnd() * 80,
        g: 90,
        life: 3,
        age: 0,
        c: CONF[Math.floor(rnd() * 3)]!,
        rot: rnd() * 360,
        vr: (rnd() - 0.5) * 500,
        conf: true,
      });
    g.save();
    if (nt) g.globalCompositeOperation = "lighter";
    parts = parts.filter((p) => (p.age += dt) < p.life);
    for (const p of parts) {
      p.vy += p.g * dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      g.globalAlpha = clamp((1 - p.age / p.life) * 1.6, 0, 1);
      if (p.conf) {
        p.rot! += p.vr! * dt;
        g.save();
        g.translate(p.x, p.y);
        g.rotate((p.rot! * Math.PI) / 180);
        g.scale(1, Math.cos(p.age * 9 + p.rot!));
        g.fillStyle = p.c;
        g.fillRect(-7, -4.5, 14, 9);
        g.restore();
      } else {
        g.fillStyle = p.c;
        g.beginPath();
        g.arc(p.x, p.y, p.r!, 0, 7);
        g.fill();
      }
    }
    rings = rings.filter((r) => (r.age += dt) < 0.35);
    for (const r of rings) {
      const k = r.age / 0.35;
      g.globalAlpha = 1 - k;
      g.strokeStyle = r.c;
      g.lineWidth = 4 * (1 - k) + 1;
      g.beginPath();
      g.ellipse(r.x, r.y, G.lw * (0.2 + k * 0.7), G.lw * (0.07 + k * 0.2), 0, 0, 7);
      g.stroke();
    }
    g.restore();
    g.globalAlpha = 1;
  }
  function burst(lane: number, kind: "perfect" | "good") {
    const nt = N(),
      x = xOf(lane - 2, 1),
      y = G.YS - (nt ? 0 : 20),
      n = kind === "perfect" ? (nt ? 22 : 18) : nt ? 12 : 9;
    for (let i = 0; i < n; i++) {
      const a = -Math.PI / 2 + (rnd() - 0.5) * 2.4,
        v = (nt ? 160 : 140) + rnd() * (nt ? 380 : 340);
      parts.push(
        nt
          ? {
              x,
              y,
              vx: Math.cos(a) * v,
              vy: Math.sin(a) * v,
              g: 520,
              life: 0.5 + rnd() * 0.4,
              age: 0,
              c: rnd() < 0.35 ? "#ffffff" : rnd() < 0.5 ? "#ffb347" : "#ff9a2e",
              r: 1.5 + rnd() * 2.2,
            }
          : {
              x: x + (rnd() - 0.5) * 50,
              y,
              vx: Math.cos(a) * v * 0.7,
              vy: Math.sin(a) * v - 60,
              g: 700,
              life: 0.8 + rnd() * 0.5,
              age: 0,
              c: CONF[i % 3]!,
              rot: rnd() * 360,
              vr: (rnd() - 0.5) * 900,
              conf: true,
            },
      );
    }
    if (nt) rings.push({ x, y, c: "#ffb347", age: 0 });
  }

  // ================= HUD =================
  const jOff = (L: Judgment) => (L.offsetMs == null ? "" : `${L.offsetMs < 0 ? "Early" : "Late"} ${Math.abs(Math.round(L.offsetMs))} ms`);
  function countdown(font: string, col: string, bg: boolean) {
    if (!S.countdown) return;
    g.save();
    if (bg) paperCard(720, 450, 200, 90, -3, 14, "#fbf6ec", () => txt(S.countdown!, 0, 2, font, col));
    else txt(S.countdown, 720, 450, font, col);
    g.restore();
  }
  function progress(V: V) {
    const p = clamp(S.progress, 0, 1),
      x0 = G.L + 48,
      x1 = G.R - 48,
      y = 888;
    if (V.N) {
      g.fillStyle = "#ffffff1a";
      g.fillRect(x0, y, x1 - x0, 4);
      g.fillStyle = "#ff9a2e";
      g.fillRect(x0, y, (x1 - x0) * p, 4);
    } else {
      g.strokeStyle = "rgba(176,122,90,.35)";
      g.lineWidth = 3;
      g.lineCap = "round";
      g.setLineDash([6, 9]);
      g.beginPath();
      g.moveTo(x0, y + 2);
      g.lineTo(x1, y + 2);
      g.stroke();
      g.strokeStyle = "#e5735c";
      g.beginPath();
      g.moveTo(x0, y + 2);
      g.lineTo(x0 + (x1 - x0) * p, y + 2);
      g.stroke();
      g.setLineDash([]);
      g.lineCap = "butt";
    }
  }
  function visualPad(V: V) {
    if (!S.visualPad) return;
    const on = S.flashAt != null && V.now >= S.flashAt && V.now < S.flashAt + 0.12;
    g.beginPath();
    g.arc(720, 420, 110, 0, 7);
    g.fillStyle = on ? (V.N ? "#fff4dc" : "#e3b23c") : V.N ? "rgba(242,239,230,.08)" : "rgba(90,58,40,.08)";
    g.fill();
    g.lineWidth = 6;
    g.strokeStyle = V.N ? "#f2efe6" : "#b07a5a";
    g.setLineDash(on ? [] : [10, 12]);
    g.stroke();
    g.setLineDash([]);
  }
  function hudNight(V: V) {
    const { perf, pulse, bl } = V,
      { L, R } = G,
      lx = L + 48;
    txt("Downbeat", lx, 68, `900 32px ${FN.nz}`, "#f2efe6", "left", 3.4);
    txt("Etude NO.1 · 120 BPM", lx, 112, `600 18px ${FN.n}`, "#ff9a2e", "left", 2.5);
    const str = String(Math.min(999999, S.score)).padStart(6, "0");
    str.split("").forEach((ch, i) => {
      const o = odo[i]!;
      if (o.v !== ch) {
        o.pv = o.v;
        o.v = ch;
        o.t = perf;
      }
    });
    for (let i = 0; i < 6; i++) {
      const o = odo[i]!,
        x = lx + i * 33,
        y = 150,
        p = clamp((perf - o.t) / 200, 0, 1),
        e = 1 - Math.pow(1 - p, 3);
      g.save();
      g.beginPath();
      g.rect(x, y, 30, 44);
      g.clip();
      g.fillStyle = "#f2efe6";
      g.fillRect(x, y, 30, 44);
      if (p < 1) {
        txt(o.pv, x + 15, y + 23 + e * 44, `800 30px ${FN.n}`, "#07080c");
        txt(o.v, x + 15, y + 23 - (1 - e) * 44, `800 30px ${FN.n}`, "#07080c");
      } else txt(o.v, x + 15, y + 23, `800 30px ${FN.n}`, "#07080c");
      g.fillStyle = "rgba(7,8,12,.18)";
      g.fillRect(x, y + 21.5, 30, 1);
      g.restore();
    }
    txt("ODOMETER", lx, 207, `600 11px ${FN.n}`, "#9aa0ae", "left", 2.6);
    if (S.energyEnabled) {
      // high-beam gauge: 12 bars, half-way mark is the "ready" line
      const ready = S.energy >= 0.5 && !bl,
        gy = 252,
        lvl = clamp(S.energy, 0, 1),
        on = Math.round(lvl * 12);
      txt(bl ? TH.night.bloomOn : TH.night.bloom, lx, gy - 20, `900 15px ${FN.nz}`, bl || ready ? "#ffb347" : "#9aa0ae", "left", 2);
      if (ready) txt("Press Space", lx + 194, gy - 20, `900 14px ${FN.nz}`, "#f2efe6", "right", 1);
      if (bl) txt("Score ×2", lx + 194, gy - 20, `800 17px ${FN.n}`, "#ffd08a", "right", 1.5);
      for (let i = 0; i < 12; i++) {
        const lit = i < on;
        if (lit && (ready || bl)) shadow("rgba(255,154,46,.8)", 8 + pulse * 8, 0, 0);
        g.fillStyle = lit ? (i < 6 ? "#ffb347" : "#ffd08a") : "#23262e";
        g.fillRect(lx + i * 16.3, gy - 4, 13, 20);
        noShadow();
      }
      g.fillStyle = "#f2efe6";
      g.fillRect(lx + 6 * 16.3 - 2, gy - 9, 2, 30);
      txt("E", lx - 1, gy + 28, `800 12px ${FN.n}`, "#9aa0ae", "left");
      txt("F", lx + 193, gy + 28, `800 12px ${FN.n}`, "#9aa0ae", "right");
    }
    if (S.combo >= 2) {
      // combo: a red-ringed speed-limit sign
      const cx = R - 170,
        cy = 150,
        age = perf - S.popAt,
        ia = (perf - S.tagAt) / 420,
        k = (1 + 0.16 * Math.max(0, 1 - age / 150)) * (ia < 1 ? Math.max(0.2, easeOutBack(ia)) : 1),
        mile = clamp(1 - (perf - S.mileAt) / 600, 0, 1);
      g.save();
      g.translate(cx, cy);
      g.scale(k, k);
      if (mile > 0) {
        g.globalAlpha = mile * 0.8;
        g.strokeStyle = "#ff6a5e";
        g.lineWidth = 6;
        g.beginPath();
        g.arc(0, 0, 90 + (1 - mile) * 50, 0, 7);
        g.stroke();
        g.globalAlpha = 1;
      }
      shadow("rgba(0,0,0,.5)", 18, 0, 6);
      g.fillStyle = "#f2efe6";
      g.beginPath();
      g.arc(0, 0, 90, 0, 7);
      g.fill();
      noShadow();
      g.strokeStyle = "#d8312a";
      g.lineWidth = 18;
      g.beginPath();
      g.arc(0, 0, 81, 0, 7);
      g.stroke();
      txt(String(S.combo), 0, -9, `800 76px ${FN.n}`, "#07080c");
      txt("Combo", 0, 41, `900 14px ${FN.nz}`, "#07080c", "center", 4.2);
      g.restore();
    }
    const Lv = S.live;
    if (Lv && perf - Lv.at < 900) {
      // judgement: a yellow warning diamond
      const age = perf - Lv.at,
        a = clamp((900 - age) / 250, 0, 1),
        k = 1 + 0.3 * Math.max(0, 1 - age / 140),
        wob = Math.sin(age / 40) * 4 * Math.max(0, 1 - age / 200);
      g.save();
      g.globalAlpha = a;
      g.translate(L + 205, 495);
      g.scale(k, k);
      g.rotate(((45 + wob) * Math.PI) / 180);
      const sq = (z: number, c: string) => {
        g.fillStyle = c;
        g.fillRect(-z / 2, -z / 2, z, z);
      };
      shadow("rgba(242,194,48,.35)", 24, 0, 0);
      sq(156, "#f2c230");
      noShadow();
      sq(150, "#07080c");
      sq(138, "#f2c230");
      g.restore();
      g.save();
      g.globalAlpha = a;
      g.translate(L + 205, 495);
      g.scale(k, k);
      const bad = Lv.kind === "miss" || Lv.kind === "wrong",
        s = Lv.text ?? JN[Lv.kind];
      txt(s, 0, bad ? 0 : -14, `900 ${Lv.kind === "wrong" ? 30 : 44}px ${FN.nz}`, bad ? "#d8312a" : "#07080c");
      if (!bad) txt(jOff(Lv), 0, 22, `800 20px ${FN.n}`, "#07080c");
      g.restore();
    }
    countdown(`900 54px ${FN.nz}`, "#f2efe6", false);
    progress(V);
  }
  function hudPaper(V: V) {
    const { perf, pulse, bl } = V,
      { L, R } = G,
      lx = L + 56;
    txt("Downbeat", lx, 76, `700 38px ${FN.pz}`, "#3b2a22", "left");
    txt("Etude No.1 · 120 BPM", lx, 123, `500 17px ${FN.p}`, "#3b2a22", "left", 1);
    const sc2 = String(Math.min(999999, S.score)).padStart(6, "0"),
      sp = clamp(1 - (perf - (S.live?.at ?? -9e9)) / 140, 0, 1);
    paperCard(
      lx + 96,
      168,
      192,
      48,
      -1,
      10,
      "#fbf6ec",
      () => {
        txt("Score", -78, 1, `400 16px ${FN.pz}`, "#6b5243", "left");
        txt(sc2, 88, 1, `700 28px ${FN.p}`, "#3b2a22", "right", 1.5);
      },
      [3, 5],
      0.25,
      1 + 0.04 * sp,
    );
    if (S.energyEnabled) {
      const ready = S.energy >= 0.5 && !bl,
        lvl = clamp(S.energy, 0, 1);
      paperCard(
        lx + 96,
        232,
        192,
        60,
        1,
        12,
        "#fbf6ec",
        () => {
          txt(bl ? TH.paper.bloomOn : TH.paper.bloom, -86, -16, `700 15px ${FN.pz}`, bl || ready ? "#c4563f" : "#6b5243", "left", 1.5);
          if (bl) txt("×2", 86, -16, `700 17px ${FN.p}`, "#c4563f", "right");
          else if (ready) txt("Press Space", 86, -16, `700 13px ${FN.pz}`, "#3f8f86", "right");
          rr(-86, 2, 172, 16, 8);
          g.fillStyle = "#eadcc6";
          g.fill();
          g.save();
          rr(-86, 2, 172, 16, 8);
          g.clip();
          g.fillStyle = bl ? "#e5735c" : ready ? "#e3b23c" : "#d9a95a";
          g.fillRect(-86, 2, 172 * lvl, 16);
          g.fillStyle = "rgba(255,255,255,.28)";
          g.fillRect(-86, 2, 172 * lvl, 5);
          g.restore();
          g.strokeStyle = "#b07a5a";
          g.lineWidth = 2;
          g.setLineDash([3, 4]);
          g.beginPath();
          g.moveTo(0, -1);
          g.lineTo(0, 21);
          g.stroke();
          g.setLineDash([]);
        },
        [3, 5],
        0.25,
        1 + (ready ? 0.025 * pulse : 0),
      );
    }
    if (S.combo >= 2) {
      // combo: a paper tag hanging on a string
      const age = perf - S.popAt,
        ia = (perf - S.tagAt) / 520,
        mage = perf - S.mileAt,
        px = R - 151,
        py = 68,
        drop = ia < 1 ? -(1 - easeOutBack(ia)) * 260 : 0;
      const ang = 4 + 7 * Math.exp(-age / 320) * Math.sin(age / 55) + (mage < 900 ? 16 * Math.exp(-mage / 380) * Math.sin(mage / 70) : 0);
      g.fillStyle = "#5a3a28";
      g.fillRect(px - 1, G.top - 4, 2, py + 4 + drop + 4);
      g.save();
      g.translate(px, py + drop);
      g.rotate((ang * Math.PI) / 180);
      g.translate(0, 88);
      rr(-82 + 4, -88 + 7, 164, 176, [12, 12, 18, 18]);
      g.fillStyle = "rgba(90,58,40,.25)";
      g.fill();
      rr(-82, -88, 164, 176, [12, 12, 18, 18]);
      g.fillStyle = "#fbf6ec";
      g.fill();
      g.strokeStyle = "#5a3a28";
      g.lineWidth = 3;
      g.beginPath();
      g.arc(0, -61, 5.5, 0, 7);
      g.stroke();
      const pop = 1 + 0.14 * Math.max(0, 1 - age / 150);
      g.save();
      g.translate(0, -8);
      g.scale(pop, pop);
      txt(String(S.combo), 0, 0, `700 80px ${FN.p}`, "#3f8f86");
      g.restore();
      txt("Combo", 0, 41, `700 18px ${FN.pz}`, "#3b2a22", "center", 5.4);
      g.restore();
    }
    const Lv = S.live;
    if (Lv && perf - Lv.at < 900) {
      // judgement: a rotated paper label
      const age = perf - Lv.at,
        a = clamp((900 - age) / 250, 0, 1),
        k = 1 + 0.28 * Math.max(0, 1 - age / 160),
        col = Lv.kind === "perfect" ? "#c4563f" : Lv.kind === "good" ? "#3f8f86" : "#8a6a2a",
        s = Lv.text ?? JN[Lv.kind];
      g.save();
      g.globalAlpha = a;
      paperCard(
        L + 90 + 80,
        470 + 49,
        160,
        98,
        -6 + Math.sin(age / 45) * 3 * Math.max(0, 1 - age / 220),
        6,
        "#fbf6ec",
        () => {
          txt(s, 0, -10, `700 ${Lv.kind === "wrong" ? 30 : 52}px ${FN.pz}`, col);
          if (jOff(Lv)) txt(jOff(Lv), 0, 29, `500 16px ${FN.p}`, "#3b2a22");
        },
        [4, 6],
        0.25,
        k,
      );
      g.restore();
    }
    countdown(`700 46px ${FN.pz}`, "#c4563f", true);
    progress(V);
  }

  function draw(now: number) {
    const perf = performance.now(),
      dt = clamp((perf - last) / 1000, 0, 0.05);
    last = perf;
    layout();
    const { w, h } = G,
      d = devicePixelRatio;
    if (cv.width !== Math.round(w * d) || cv.height !== Math.round(h * d)) {
      cv.width = Math.round(w * d);
      cv.height = Math.round(h * d);
    }
    setDesign();
    g.clearRect(-9999, -9999, 20000, 20000);
    const f = beatFrac(S, now),
      pulse = f == null ? 0 : Math.exp(-f * 4.5),
      play = S.phase === "play" || S.phase === "paused";
    const V: V = { now, perf, T: now, pulse, bl: S.bloom, play, N: N(), dt };
    if (V.N) sceneNight(V);
    else scenePaper(V);
    drawStrike(V); // the strike bar first, so a note sitting on the line stays visible
    drawNotes(V);
    drawKeys(V);
    drawFx(V);
    visualPad(V);
    if (V.N) hudNight(V);
    else hudPaper(V);
    setDesign();
  }

  return {
    draw,
    keyDown(id) {
      S.down.add(id);
    },
    keyUp(id) {
      S.down.delete(id);
    },
    hitFx(target, opts: HitFxOptions) {
      if (typeof target !== "number" || target < 0 || target >= NL) return;
      flare[target] = performance.now();
      layout();
      burst(target, opts.kind ?? "perfect");
    },
    milestone() {
      layout();
      for (let i = 0; i < 18; i++) burst(Math.floor(rnd() * 5), "good");
    },
    judgment() {},
    notePos(id: NoteId, now: number): NotePos | null {
      const n = S.highway.find((m) => m.id === id);
      if (!n) return null;
      layout();
      const dt = n.time - now,
        s = sc(dt),
        sx = G.ox + xOf(n.lane - 2, s) * G.F,
        sy = G.oy + yOf(s) * G.F,
        tx = G.ox + xOf(n.lane - 2, 1) * G.F,
        ty = G.oy + G.YS * G.F;
      return {
        id,
        layout: "highway",
        x: sx,
        y: sy,
        targetX: tx,
        targetY: ty,
        errPx: Math.hypot(sx - tx, sy - ty),
        inRange: dt <= SHOW && dt >= -0.19,
      };
    },
    reset() {
      parts = [];
      rings = [];
      flare.fill(-9e9);
      odo.forEach((o) => {
        o.v = o.pv = "0";
        o.t = -9e9;
      });
    },
  };
}
