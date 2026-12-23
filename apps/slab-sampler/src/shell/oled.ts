import { t as translateLabel } from "../i18n";
import type {
  BankScreen,
  BusScreen,
  ChainScreen,
  FxScreen,
  MenuScreen,
  RecScreen,
  Screen,
  SkipbackScreen,
  StepScreen,
  TopScreen,
  WaveScreen,
} from "./types";

/**
 * The OLED: a 128 x 64, 1-bit display drawn pixel by pixel.
 * Grammar from the reference manual's screenshots: 9-px inverted header/footer rows, 3x5 / 5x7 pixel caps,
 * waveforms as one filled column per pixel, symmetric around row 28, peak capped at +-19 px, centre row always lit.
 * The module only draws what it is told to; it never changes screen by itself.
 */
const W = 128;
const H = 64;
const ON = "#f4f8ff";

const GL: Record<string, string> = {
  A: "010101111101101",
  B: "110101110101110",
  C: "011100100100011",
  D: "110101101101110",
  E: "111100110100111",
  F: "111100110100100",
  G: "011100101101011",
  H: "101101111101101",
  I: "111010010010111",
  J: "001001001101010",
  K: "101101110101101",
  L: "100100100100111",
  M: "101111111101101",
  N: "110101101101101",
  O: "010101101101010",
  P: "110101110100100",
  Q: "010101101110011",
  R: "110101110101101",
  S: "011100010001110",
  T: "111010010010010",
  U: "101101101101111",
  V: "101101101101010",
  W: "101101111111101",
  X: "101101010101101",
  Y: "101101010010010",
  Z: "111001010100111",
  0: "111101101101111",
  1: "010110010010111",
  2: "110001010100111",
  3: "110001010001110",
  4: "101101111001001",
  5: "111100110001110",
  6: "011100111101111",
  7: "111001010010010",
  8: "111101111101111",
  9: "111101111001110",
  ":": "000010000010000",
  "(": "010100100100010",
  ")": "010001001001010",
  "-": "000000111000000",
  "/": "001001010100100",
  "+": "000010111010000",
  ".": "000000000000010",
  "%": "101001010100101",
  "[": "110100100100110",
  "]": "011001001001011",
  " ": "000000000000000",
};

// 7-segment digits, as on the top and rEC screens
const SEG: Record<string, string> = {
  0: "abcdef",
  1: "bc",
  2: "abdeg",
  3: "abcdg",
  4: "bcfg",
  5: "acdfg",
  6: "acdefg",
  7: "abc",
  8: "abcdefg",
  9: "abcdfg",
  r: "eg",
  E: "adefg",
  C: "adef",
  P: "abefg",
  t: "defg",
  n: "ceg",
  A: "abcefg",
  b: "cdefg",
  B: "cdefg",
  D: "bcdeg",
  d: "bcdeg",
  F: "aefg",
  G: "acdef",
  H: "bcefg",
  I: "ef",
  J: "bcde",
  L: "def",
  S: "acdfg",
  U: "bcdef",
  u: "cde",
  o: "cdeg",
  y: "bcdfg",
  h: "cefg",
  O: "abcdef",
  // M: drawn with an extra centre stroke (see seg7)
  M: "abcef",
};

type Scene =
  | { kind: "top"; o: TopScreen }
  | { kind: "wave"; o: WaveScreen }
  | { kind: "fx"; o: FxScreen }
  | { kind: "rec"; o: RecScreen }
  | { kind: "step"; o: StepScreen }
  | { kind: "skipback"; o: SkipbackScreen }
  | { kind: "bus"; o: BusScreen }
  | { kind: "chain"; o: ChainScreen }
  | { kind: "menu"; o: MenuScreen }
  | { kind: "bank"; o: BankScreen };

export interface Oled {
  /** 512 x 512 canvas that is mapped into the round window. */
  canvas: HTMLCanvasElement;
  api: Screen;
  /** Redraws when something changed (or a popup expired). Returns true if the canvas was redrawn. */
  tick(now: number): boolean;
  /** Replaces the bank letter of the top screen, when that screen is showing and carries a `bank`. */
  setTopBank(bank: string): void;
}

const clamp01 = (n: number) => Math.min(1, Math.max(0, Number.isFinite(n) ? n : 0));

export function createOled(): Oled {
  const px = document.createElement("canvas");
  px.width = W;
  px.height = H;
  const g = px.getContext("2d")!;
  const out = document.createElement("canvas");
  out.width = 512;
  out.height = 512;
  const o = out.getContext("2d")!;

  const clear = () => {
    g.fillStyle = "#000";
    g.fillRect(0, 0, W, H);
  };
  const rect = (x: number, y: number, w: number, h: number, c = ON) => {
    g.fillStyle = c;
    g.fillRect(x, y, w, h);
  };
  const frame = (x: number, y: number, w: number, h: number, c = ON) => {
    rect(x, y, w, 1, c);
    rect(x, y + h - 1, w, 1, c);
    rect(x, y, 1, h, c);
    rect(x + w - 1, y, 1, h, c);
  };
  // pixel text: a 3x5 cap font on a 4-px advance (scale 2 for big values), bold doubles each column
  const textW = (str: string, scale = 1, bold = false) => str.length * (4 + (bold ? 1 : 0)) * scale - scale;
  const text = (str: string | number, x: number, y: number, size = 8, color = ON, align: "left" | "center" | "right" = "left", bold = false) => {
    const sc = size >= 16 ? 2 : 1;
    const s2 = String(str).toUpperCase();
    const w = textW(s2, sc, bold);
    // The engraved key legends stay in English. Render localized OLED messages with system glyphs.
    const label = translateLabel(s2);
    if (label !== s2) {
      g.save();
      g.font = (size >= 16 ? "14px" : "8px") + " system-ui";
      g.textAlign = align;
      g.textBaseline = "middle";
      g.fillStyle = color;
      g.fillText(label, x, y + 2.5 * sc, Math.max(w, 12));
      g.restore();
      return;
    }
    let cx = Math.round(align === "center" ? x - w / 2 : align === "right" ? x - w : x);
    g.fillStyle = color;
    for (const ch of s2) {
      const bits = GL[ch] || GL[" "]!;
      for (let r = 0; r < 5; r++)
        for (let c = 0; c < 3; c++)
          if (bits[r * 3 + c] === "1") {
            g.fillRect(cx + c * sc, y + r * sc, sc, sc);
            if (bold) g.fillRect(cx + (c + 1) * sc, y + r * sc, sc, sc);
          }
      cx += (4 + (bold ? 1 : 0)) * sc;
    }
  };
  const seg7 = (ch: string, x: number, y: number, w: number, h: number, t = 3) => {
    const s = SEG[ch] || "";
    const m = Math.floor(h / 2);
    if (s.includes("a")) rect(x + t, y, w - 2 * t, t);
    if (s.includes("g")) rect(x + t, y + m - Math.floor(t / 2), w - 2 * t, t);
    if (s.includes("d")) rect(x + t, y + h - t, w - 2 * t, t);
    if (s.includes("f")) rect(x, y + t, t, m - t);
    if (s.includes("b")) rect(x + w - t, y + t, t, m - t);
    if (s.includes("e")) rect(x, y + m + 1, t, m - t - 1);
    if (s.includes("c")) rect(x + w - t, y + m + 1, t, m - t - 1);
    if (ch === "M") rect(x + Math.floor((w - t) / 2), y + t, t, h - t);
  };
  const header = (cells: string[]) => {
    rect(0, 0, W, 9);
    const step = W / cells.length;
    cells.forEach((c, i) => text(c, Math.round(step * i + step / 2), 2, 8, "#000", "center"));
  };
  const wave = (pk: number[], y0 = 28) =>
    pk.forEach((p, x) => {
      const h = Math.min(19, Math.round(clamp01(p) * 19));
      rect(x, y0 - h, 1, h * 2 + 1);
    });
  const dottedV = (x: number, y0: number, y1: number) => {
    for (let y = y0; y <= y1; y += 2) rect(x, y, 1, 1);
  };
  const boxLetter = (ch: string, x: number, y: number) => {
    rect(x, y, 7, 9, "#000");
    frame(x, y, 7, 9);
    text(ch, x + 4, y + 2, 8, ON, "center");
  };
  const px128 = (f: number) => Math.min(W - 1, Math.max(0, Math.round(clamp01(f) * (W - 1))));

  const footer = (left: string | null, mid: string | null, right: string | null) => {
    if (left != null) {
      rect(0, 55, 50, 9);
      text(left, 25, 57, 8, "#000", "center");
    }
    if (mid) text(mid, 64, 57, 8, ON, "center");
    if (right != null) {
      rect(98, 55, 30, 9);
      text(right, 113, 57, 8, "#000", "center");
    }
  };
  const drawTop = (s: TopScreen) => {
    const bank = s.bank?.trim().charAt(0).toUpperCase();
    const pad = !bank ? s.pad : /^[A-J]-/i.test(s.pad) ? `${bank}-${s.pad.slice(2)}` : /^\d+$/.test(s.pad) ? `${bank}-${s.pad}` : s.pad;
    header([s.pattern ?? "P-1", pad, s.bus, ...(s.extra ?? ["VEL", "DC"])]);
    const digits = String(s.value).split("");
    const dw = 26,
      gap = 8;
    const x0 = Math.round((W - (digits.length * dw + (digits.length - 1) * gap)) / 2);
    digits.forEach((d, i) => seg7(d, x0 + i * (dw + gap), 14, dw, 46, 4));
  };
  const drawWave = (s: WaveScreen) => {
    const chop = s.mode === "chop";
    const labels = s.labels ?? (chop ? ["C1:MOV(C)", "C2:MOV(M)", "C3:SEL(M)"] : ["C1:START", "C2:OFF", "C3:END"]);
    // three columns, one per CTRL knob; each label is cut to fit its column
    labels.slice(0, 3).forEach((l, i) => text(l.slice(0, 10), [22, 64, 106][i]!, 2, 8, ON, "center"));
    wave(s.peaks);
    if (!chop) {
      const sx = px128(s.start ?? 0);
      const ex = px128(s.end ?? 1);
      dottedV(sx, 9, 52);
      dottedV(ex, 9, 52);
      boxLetter("S", Math.min(sx, W - 7), 43);
      boxLetter("E", Math.max(0, ex - 7), 43);
    } else {
      const ms = s.markers ?? [];
      const sel = s.selected ?? (ms.length > 1 ? 1 : 0);
      ms.forEach((m, i) => {
        const x = px128(m);
        dottedV(x, 9, 52);
        if (i === sel) {
          rect(x - 3, 9, 7, 9, "#000");
          frame(x - 3, 9, 7, 9);
          text("M", x + 1, 11, 8, ON, "center");
        }
      });
    }
    if (s.playhead != null) {
      // inverted against whatever is under it (difference with the ink), so it reads on a loud waveform: 2 px wide, a small triangle on top
      const x = Math.min(W - 2, Math.floor(clamp01(s.playhead) * W));
      g.globalCompositeOperation = "difference";
      rect(x - 2, 9, 6, 1);
      rect(x - 1, 10, 4, 1);
      rect(x, 11, 2, 1);
      rect(x, 12, 2, 41);
      g.globalCompositeOperation = "source-over";
    }
    const [fl, fm, fr] = s.footer ?? [chop ? "ENC:MOVE" : "ENC:ZOOM(1x)", s.pad, "MENU"];
    footer(fl, fm, fr);
  };
  const drawFx = (s: FxScreen) => {
    const xs = [21, 64, 107];
    s.params.forEach((p, i) => text(p, xs[i]!, 2, 8, ON, "center"));
    s.values.forEach((v, i) => {
      const x = xs[i]!;
      text(String(v), x, 15, 16, ON, "center");
      rect(x - 2, 34, 5, 1);
      rect(x - 1, 35, 3, 1);
      rect(x, 36, 1, 1);
    });
    rect(0, 42, W, 1);
    rect(2, 47, 30, 11);
    text(s.bus, 17, 49, 8, "#000", "center");
    text(s.name, 124, 48, 8, ON, "right");
  };
  const drawRec = (s: RecScreen) => {
    rect(0, 0, W, 9);
    text(`BPM ${s.bpm}`, 2, 2, 8, "#000");
    text("T:", 44, 2, 8, "#000");
    rect(52, 2, 30, 5, "#000");
    rect(53, 3, Math.floor(28 * clamp01(s.progress)), 3);
    const lv = Math.round(Math.max(clamp01(s.level[0]), clamp01(s.level[1])) * 127);
    text(`LEVEL:${lv}`, 126, 2, 8, "#000", "right");
    const big = s.hint ? 32 : 40;
    [...(s.label ?? "rEC")].slice(0, 3).forEach((ch, i) => seg7(ch, 14 + i * 28, 16, 22, big, 4));
    if (s.hint) text(s.hint.slice(0, 24), 50, 56, 8, ON, "center");
    text("LR", 112, 12);
    text("0", 104, 20);
    text("-6", 101, 33);
    text("dB", 103, 55);
    [116, 121].forEach((x, i) => {
      const h = Math.round(36 * clamp01(s.level[i as 0 | 1]));
      rect(x, 58 - h, 3, h);
    });
  };
  const drawStep = (s: StepScreen) => {
    const paged = (s.pages ?? 1) > 1;
    const playhead = s.playhead !== undefined ? s.playhead : s.current;
    header([s.pattern, "STEP"]);
    for (let i = 0; i < 16; i++) {
      const x = i * 8;
      if (s.steps[i]) rect(x, 24, 7, 16);
      else {
        frame(x, 24, 7, 16);
        rect(x + 3, 31, 1, 1);
      }
      if (s.velocity) {
        // velocity bars sit under the steps that are on; a pixel row marks each beat
        if (s.steps[i])
          rect(x + 2, 52 - Math.max(1, Math.round(clamp01(s.velocity[i] ?? 0) * 9)), 3, Math.max(1, Math.round(clamp01(s.velocity[i] ?? 0) * 9)));
        if (i % 4 === 0) rect(x + 2, 53, 3, 1);
      } else if (i % 4 === 0) text(String(i / 4 + 1), x + 3, 44, 8, ON, "center");
      if (playhead === i) {
        rect(x + 2, 17, 3, 1);
        rect(x + 1, 18, 5, 1);
        rect(x, 19, 7, 1);
        if (s.steps[i]) rect(x + 2, 27, 3, 10, "#000");
        else rect(x + 1, 25, 5, 14);
      }
    }
    // the cursor is an outline in the gaps around the step cell
    if (s.cursor != null && s.cursor >= 0 && s.cursor < 16) frame(s.cursor * 8 - 1, 22, 9, 20);
    rect(0, 55, W, 9);
    text(`SWING ${s.swing}%`, 2, 57, 8, "#000");
    if (paged) text(`BAR ${s.page ?? 1}/${s.pages}`, 116, 57, 8, "#000", "right");
  };
  const chamfer = (x: number, y: number, w: number, h: number, c = "#000") => {
    rect(x, y, 1, 1, c);
    rect(x + w - 1, y, 1, 1, c);
    rect(x, y + h - 1, 1, 1, c);
    rect(x + w - 1, y + h - 1, 1, 1, c);
  };
  const drawSkipback = (s: SkipbackScreen) => {
    header(["SKIP BACK", `${Number.isInteger(s.seconds) ? s.seconds : s.seconds.toFixed(1)}S`]);
    const sel = s.selection ? [px128(Math.min(...s.selection)), px128(Math.max(...s.selection))] : null;
    if (sel) rect(sel[0]!, 10, sel[1]! - sel[0]! + 1, 38);
    // silence stays a flat line: the centre row is always drawn
    s.peaks.slice(0, W).forEach((p, x) => {
      const h = Math.min(19, Math.round(clamp01(p) * 19));
      rect(x, 28 - h, 1, h * 2 + 1, sel && x >= sel[0]! && x <= sel[1]! ? "#000" : ON);
    });
    // a tick for every second of the window, newest on the right
    const secs = Math.floor(s.seconds);
    if (secs > 0 && secs <= 64) for (let k = 0; k <= secs; k++) rect(Math.min(W - 1, Math.round(W - 1 - (k / s.seconds) * (W - 1))), 50, 1, 2);
    if (s.mark != null) {
      const x = px128(s.mark);
      dottedV(x, 9, 49);
      boxLetter("M", Math.min(W - 7, Math.max(0, x - 3)), 10);
    }
    const [fl, fm, fr] = s.footer ?? ["REC:SAVE", s.label ?? "SKIP", "EXIT"];
    footer(fl, fm, fr);
  };
  const drawBus = (s: BusScreen) => {
    header(["BUS SELECT", s.routing === "serial" ? "SERIAL" : "PARALLEL"]);
    const cw = 27,
      gap = 4,
      x0 = 4,
      y0 = 15,
      ch = 28;
    const mid = x0 + 13;
    const buses = s.buses.slice(0, 4);
    if (s.routing === "parallel") {
      rect(mid, 12, (cw + gap) * 3, 1);
      rect(mid, 46, (cw + gap) * 3, 1);
    }
    buses.forEach((b, i) => {
      const x = x0 + i * (cw + gap);
      const sel = i === s.selected;
      if (s.routing === "parallel") {
        rect(x + 13, 12, 1, 3);
        rect(x + 13, y0 + ch, 1, 4);
      } else if (i > 0) {
        const lx = x - gap;
        rect(lx, y0 + 13, gap, 1);
        rect(lx + gap - 2, y0 + 12, 1, 3);
      }
      if (sel) rect(x, y0, cw, ch);
      else frame(x, y0, cw, ch);
      chamfer(x, y0, cw, ch);
      const ink = sel ? "#000" : ON;
      text(b.name.toUpperCase().slice(0, 6), x + 14, y0 + 4, 8, ink, "center");
      text(b.effect.toUpperCase().slice(0, 6) || "BYPASS", x + 14, y0 + 13, 8, ink, "center");
      if (b.on) {
        rect(x + 3, y0 + 21, cw - 6, 5, ink);
        text("ON", x + 14, y0 + 21, 8, sel ? ON : "#000", "center");
      } else text("OFF", x + 14, y0 + 21, 8, ink, "center");
    });
    rect(0, 55, W, 9);
    text(s.sidechain ? `SC:${s.sidechain}` : s.routing === "serial" ? "1>2>3>4" : "1+2+3+4", 8, 57, 8, "#000");
    if (s.mute) {
      rect(84, 55, 34, 9, "#000");
      frame(84, 55, 34, 9);
      text("MUTE", 101, 57, 8, ON, "center");
    }
  };
  const drawChain = (s: ChainScreen) => {
    header(["CHAIN", s.mode === "bar" ? "BAR" : "NOW"]);
    for (let i = 0; i < 16; i++) {
      const x = 1 + (i % 4) * 32;
      const y = 10 + Math.floor(i / 4) * 11;
      const name = (s.patterns[i] ?? "").toUpperCase().slice(0, 7);
      const cur = i === s.current;
      if (cur) rect(x, y, 30, 10);
      else frame(x, y, 30, 10);
      if (s.queued === i) {
        if (cur) frame(x + 1, y + 1, 28, 8, "#000");
        else frame(x + 1, y + 1, 28, 8);
      }
      if (name) text(name, x + 15, y + 3, 8, cur ? "#000" : ON, "center");
      else rect(x + 13, y + 5, 4, 1, cur ? "#000" : ON);
    }
    rect(0, 55, W, 9);
    text(s.mode === "bar" ? "NEXT:END OF BAR" : "NEXT:NOW", 8, 57, 8, "#000");
    if (s.queued != null) text(`>${(s.patterns[s.queued] ?? "").slice(0, 6)}`, 118, 57, 8, "#000", "right");
  };
  const drawMenu = (s: MenuScreen) => {
    rect(0, 0, W, 9);
    text(s.title, 10, 2, 8, "#000");
    const rows = 5;
    const n = s.items.length;
    const sel = Math.min(Math.max(0, s.selected), Math.max(0, n - 1));
    const first = Math.min(Math.max(0, sel - 2), Math.max(0, n - rows));
    for (let r = 0; r < rows && first + r < n; r++) {
      const y = 11 + r * 9;
      const on = first + r === sel;
      if (on) rect(0, y, n > rows ? 116 : W, 9);
      text(s.items[first + r]!, 10, y + 2, 8, on ? "#000" : ON);
    }
    if (n > rows) {
      frame(118, 11, 6, 40);
      const th = Math.max(3, Math.round((rows / n) * 36));
      rect(119, 12 + Math.round((first / (n - rows)) * (36 - th)), 4, th);
    }
  };
  const drawBank = (s: BankScreen) => {
    const ch = (s.bank.trim().charAt(0) || "A").toUpperCase();
    // "bn:A" in seven segments
    seg7("b", 14, 12, 22, 40, 4);
    seg7("n", 40, 12, 22, 40, 4);
    rect(68, 24, 4, 4);
    rect(68, 38, 4, 4);
    seg7(ch, 80, 12, 28, 40, 4);
    text("BANK", 64, 56, 8, ON, "center");
  };

  let scene: Scene = { kind: "top", o: { pad: "A-1", bus: "BUS-1", value: 94 } };
  let popup: { text: string; until: number } | null = null;
  let dirty = true;
  const nowMs = () => performance.now();

  const render = () => {
    clear();
    const s = scene;
    if (s.kind === "top") drawTop(s.o);
    else if (s.kind === "wave") drawWave(s.o);
    else if (s.kind === "fx") drawFx(s.o);
    else if (s.kind === "rec") drawRec(s.o);
    else if (s.kind === "step") drawStep(s.o);
    else if (s.kind === "skipback") drawSkipback(s.o);
    else if (s.kind === "bus") drawBus(s.o);
    else if (s.kind === "chain") drawChain(s.o);
    else if (s.kind === "menu") drawMenu(s.o);
    else drawBank(s.o);
    if (popup) {
      // regular weight: the bold variant smears M, U, B, A, O and Y into blocks at this size
      const w = Math.min(124, textW(popup.text.toUpperCase(), 1) + 12);
      const x = (W - w) / 2;
      rect(x, 22, w, 18, "#000");
      frame(x, 22, w, 18);
      frame(x + 1, 23, w - 2, 16);
      text(popup.text, W / 2, 29, 8, ON, "center");
    }
    // scale into the round window: the whole 2:1 panel sits inside the bezel's circle, so no edge text is cut
    o.fillStyle = "#020203";
    o.fillRect(0, 0, 512, 512);
    o.imageSmoothingEnabled = false;
    const sw = 416,
      sh = 208;
    o.drawImage(px, (512 - sw) / 2, (512 - sh) / 2, sw, sh);
    // faint pixel grid
    o.globalCompositeOperation = "multiply";
    o.fillStyle = "rgba(0,0,0,0.25)";
    for (let y = (512 - sh) / 2; y < (512 + sh) / 2; y += sh / 64) o.fillRect(0, y, 512, 0.6);
    o.globalCompositeOperation = "source-over";
  };

  const set = (s: Scene) => {
    scene = s;
    dirty = true;
  };
  const api: Screen = {
    top: (v) => set({ kind: "top", o: { ...v } }),
    wave: (v) => set({ kind: "wave", o: { ...v } }),
    fx: (v) => set({ kind: "fx", o: { ...v } }),
    rec: (v) => set({ kind: "rec", o: { ...v } }),
    step: (v) => set({ kind: "step", o: { ...v } }),
    skipback: (v) => set({ kind: "skipback", o: { ...v } }),
    bus: (v) => set({ kind: "bus", o: { ...v } }),
    chain: (v) => set({ kind: "chain", o: { ...v } }),
    menu: (v) => set({ kind: "menu", o: { ...v } }),
    bank: (v) => set({ kind: "bank", o: { ...v } }),
    popup: (text, ms = 1200) => {
      popup = { text, until: nowMs() + ms };
      dirty = true;
    },
  };
  return {
    canvas: out,
    api,
    setTopBank(bank) {
      if (scene.kind !== "top" || scene.o.bank === undefined) return;
      scene = { kind: "top", o: { ...scene.o, bank } };
      dirty = true;
    },
    tick(now) {
      if (popup && now >= popup.until) {
        popup = null;
        dirty = true;
      }
      if (!dirty) return false;
      dirty = false;
      render();
      return true;
    },
  };
}
