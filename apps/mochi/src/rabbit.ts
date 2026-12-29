// The rabbit. What moves is the sound: the marks round its edge are the sound's own peaks, every bubble is a grain the engine started,
// the ears are the length and number of grains, the mouth is the output level. Only the blink and the breath are its own.
import { snackPeaks } from "./grain";
import { drawSnack } from "./snacks";

const builtIn = snackPeaks();
export const SNACK_COLORS = [
  [255, 158, 138],
  [116, 195, 214],
  [240, 178, 70],
  [148, 198, 116],
  [179, 158, 226],
  [255, 158, 138],
];
type Part = "body" | "left" | "right";
type Hold = Part | "paw";
interface Hands {
  begin(p: Part): void;
  end(p: Part): void;
  body(position: number, spray: number): void;
  ear(which: "left" | "right", n: number): void;
  text(p: Part): string;
  /** It was held by a paw and shaken. */
  shaken(): void;
  /** What it says when a hand is on its paw. */
  paw(): string;
  /** In the language of the page. */
  t(text: string): string;
}
const TAU = Math.PI * 2,
  N = 72,
  R = 158;
/** The canvas in CSS pixels, and in it the middle of the rabbit and its scale. */
export interface View {
  w: number;
  h: number;
  x: number;
  y: number;
  z: number;
  /** Above this the window's buttons lie over it. */
  top: number;
}
/** The rabbit from the tips of its longest ears to the table under its feet, and its width with room to sway, at scale 1. */
export const TALL = 470,
  FEET = 168,
  WIDE = 372;
const EAR = { left: -0.4, right: 0.4 },
  EAR_MIN = 46,
  EAR_MAX = 148;
const FACE = { x: 0, y: 26 };
const clamp = (x: number, a = 0, b = 1) => (x < a ? a : x > b ? b : x);
class Spring {
  v = 0;
  constructor(
    public x: number,
    private k = 170,
    private c = 11,
  ) {}
  to(t: number, dt: number) {
    this.v += ((t - this.x) * this.k - this.v * this.c) * dt;
    this.x += this.v * dt;
  }
}
interface Bubble {
  p: number;
  star: boolean;
  t: number;
  life: number;
  r: number;
  bend: number;
}

export class Rabbit {
  view: View = { w: 860, h: 600, x: 412, y: 296, z: 1, top: 84 };
  sound = 0;
  /** Peaks of your own sound, once there is one. */
  own: number[] | undefined;
  /** A file is held over the window. */
  hungry = false;
  position = 0;
  spray = 0;
  size = 0.5;
  seconds = 0.15;
  density = 0.5;
  level = 0;
  private g: CanvasRenderingContext2D;
  private skin = Array.from({ length: N }, () => ({ x: 0, v: 0 }));
  private squash = new Spring(0, 220, 9);
  private ears = { left: new Spring(80, 200, 12), right: new Spring(80, 200, 12) };
  private sway = { left: new Spring(0, 90, 5), right: new Spring(0, 90, 5) };
  private look = { x: new Spring(0, 120, 16), y: new Spring(0, 120, 16) };
  private mouth = new Spring(0, 500, 34);
  private bubbles: Bubble[] = [];
  private flying: { x: number; y: number; vx: number; vy: number; t: number }[] = [];
  private glow = 0;
  private fed: { i: number; x: number; y: number; t: number } | undefined;
  private color = SNACK_COLORS[0]!.slice();
  /** What each finger has, with where it took it and what it was then. */
  private fingers = new Map<number, { part: Hold; y: number; n: number }>();
  private over: Hold | undefined;
  private off = { x: new Spring(0, 260, 13), y: new Spring(0, 260, 13), tilt: new Spring(0, 200, 9) };
  private grab = { x: 0, y: 0, dir: 0, from: 0, turns: [] as number[] };
  private playing: number[] = [];
  private blink = 2;
  private chew = 0;
  private lift = 0;
  private hang = { x: 0, y: 0 };
  private words = { text: "", until: 0 };
  private last = 0;
  private time = 0;

  constructor(
    private el: HTMLCanvasElement,
    private hands: Hands,
  ) {
    this.g = el.getContext("2d")!;
    const at = (e: PointerEvent) => {
      const b = el.getBoundingClientRect(),
        v = this.view,
        k = v.w / b.width;
      return { x: ((e.clientX - b.left) * k - v.x) / v.z, y: ((e.clientY - b.top) * k - v.y) / v.z };
    };
    el.addEventListener("pointerdown", (e) => {
      const p = at(e),
        part = this.hit(p.x, p.y);
      if (!part || e.button || this.has(part)) return;
      el.setPointerCapture(e.pointerId);
      this.fingers.set(e.pointerId, { part, y: p.y, n: part === "left" ? this.size : this.density });
      if (part === "paw") {
        this.grab = { x: p.x, y: p.y, dir: 0, from: 0, turns: [] };
        return;
      }
      hands.begin(part);
      if (part === "body") this.poke(p.x, p.y, 1);
      this.drag(e.pointerId, p.x, p.y);
    });
    el.addEventListener("pointermove", (e) => {
      const p = at(e);
      if (this.fingers.has(e.pointerId)) this.drag(e.pointerId, p.x, p.y);
      else if (!this.held) this.over = this.hit(p.x, p.y);
      el.style.cursor = this.held ? "grabbing" : this.over ? "grab" : "default";
    });
    const drop = (e: PointerEvent) => {
      const part = this.fingers.get(e.pointerId)?.part;
      this.fingers.delete(e.pointerId);
      if (part === "paw") this.hang = { x: 0, y: 0 };
      else if (part) hands.end(part);
    };
    el.addEventListener("pointerup", drop);
    el.addEventListener("pointercancel", drop);
    el.addEventListener("pointerleave", () => (this.over = undefined));
    const frame = (t: number) => {
      requestAnimationFrame(frame);
      const { w, h, z } = this.view;
      if (w > 0 && h > 0 && z > 0) this.tick(Math.min(0.05, (t - this.last) / 1000 || 0));
      this.last = t;
    };
    requestAnimationFrame(frame);
  }

  /** A grain started at `p` of the sound; `star` when it sings an octave up. */
  grain(p: number, star: boolean) {
    if (this.bubbles.length < 220)
      this.bubbles.push({ p, star, t: 0, life: clamp(this.seconds * 1.6, 0.22, 0.9), r: 3.5 + 11 * this.size, bend: (Math.random() - 0.5) * 1.7 });
    this.kick(p * TAU, 26);
  }
  notes(list: number[]) {
    if (list.length > this.playing.length) {
      this.squash.v -= 1.5;
      this.sway.left.v -= 2.2;
      this.sway.right.v += 2.2;
    }
    this.playing = list;
  }
  feed(i: number, x: number, y: number) {
    this.fed = { i, x: (x - this.view.x) / this.view.z, y: (y - this.view.y) / this.view.z, t: 0 };
  }

  /** Where its body is in the window. */
  bodyOnPage(): DOMRect {
    const b = this.el.getBoundingClientRect(),
      { w, x, y, z } = this.view,
      k = b.width / w,
      r = R * z * k;
    return new DOMRect(b.left + x * k - r, b.top + y * k - r, 2 * r, 2 * r);
  }
  /** Words from the rabbit, for a few seconds. */
  say(text: string, seconds = 4) {
    this.words = { text, until: this.time + seconds };
  }
  /** No, not that one. */
  refuse() {
    this.sway.left.v += 9;
    this.sway.right.v += 9;
    this.squash.v += 1;
    this.fed = undefined;
  }

  /** The same shake, when the button did it. */
  rattle() {
    this.off.x.v += 900;
    this.off.tilt.v += 5;
    this.jolt();
  }
  /** It swallows a snack that did not have to fly. */
  gulp() {
    this.chew = 0.9;
    this.squash.v += 1.6;
  }
  private jolt() {
    for (let i = 0; i < N; i += 5) this.kick((i / N) * TAU, 60 * (Math.random() - 0.3));
    this.sway.left.v += 7;
    this.sway.right.v -= 7;
    this.squash.v -= 2;
    for (let i = 0; i < 14; i++) {
      const a = Math.random() * TAU;
      this.flying.push({ x: Math.cos(a) * 60, y: Math.sin(a) * 60, vx: Math.cos(a) * 420, vy: Math.sin(a) * 380 - 60, t: 0 });
    }
  }
  /** Held by the paw: it hangs from the pointer, and enough quick turns shake a flavour out. */
  private swing(x: number, y: number) {
    const s = this.grab,
      dx = x - s.x;
    if (!s.dir) {
      if (Math.abs(dx) > 26) ((s.dir = Math.sign(dx)), (s.from = dx));
    } else if ((dx - s.from) * s.dir > 0) s.from = dx;
    else if ((s.from - dx) * s.dir > 26) {
      s.turns.push(this.time);
      s.dir = -s.dir;
      s.from = dx;
    }
    s.turns = s.turns.filter((t) => this.time - t < 1.1);
    if (s.turns.length >= 3) {
      s.turns = [];
      this.jolt();
      this.hands.shaken();
    }
    this.hang = { x: clamp(dx, -90, 90), y: clamp(y - s.y, -46, 14) };
  }

  private kick(a: number, v: number) {
    const i = Math.round((a / TAU) * N);
    for (let d = -3; d <= 3; d++) this.skin[(i + d + N * 2) % N]!.v += v * Math.exp(-d * d * 0.3);
  }
  private poke(x: number, y: number, s: number) {
    this.kick(Math.atan2(x, -y), -150 * s);
    this.squash.v += 0.8 * s;
  }
  private earAt(w: "left" | "right") {
    const a = EAR[w] + this.sway[w].x * 0.12,
      len = this.ears[w].x,
      bx = Math.sin(EAR[w]) * R * 0.86,
      by = -Math.cos(EAR[w]) * R * 0.86;
    return { a, len, bx, by, tx: bx + Math.sin(a * 0.75) * len, ty: by - Math.cos(a * 0.75) * len };
  }
  private hit(x: number, y: number): Hold | undefined {
    for (const k of [-1, 1]) if (Math.hypot((x - k * 50) / 30, (y - R * 0.83) / 19) < 1) return "paw";
    for (const w of ["left", "right"] as const) {
      const e = this.earAt(w),
        dx = e.tx - e.bx,
        dy = e.ty - e.by,
        u = clamp(((x - e.bx) * dx + (y - e.by) * dy) / (dx * dx + dy * dy), 0.12, 1.1);
      if (Math.hypot(x - e.bx - dx * u, y - e.by - dy * u) < 30 && Math.hypot(x, y) > R * 0.9) return w;
    }
    return Math.hypot(x, y) < R + 14 ? "body" : undefined;
  }
  private has(part: Hold) {
    return [...this.fingers.values()].some((f) => f.part === part);
  }
  /** The part taken last. */
  private get held(): Hold | undefined {
    return [...this.fingers.values()].at(-1)?.part;
  }
  private drag(finger: number, x: number, y: number) {
    const f = this.fingers.get(finger)!;
    if (f.part === "paw") this.swing(x, y);
    else if (f.part === "body") {
      const r = Math.hypot(x, y);
      if (r < 8) return this.hands.body(this.position, 1);
      this.hands.body((Math.atan2(x, -y) / TAU + 1) % 1, 1 - clamp((r / R - 0.18) / 0.72));
    } else this.hands.ear(f.part, clamp(f.n + (f.y - y) / (EAR_MAX - EAR_MIN)));
  }

  private rim(i: number) {
    const a = (i / N) * TAU,
      s = this.squash.x,
      breath = 0.008 * Math.sin(this.time * 1.7);
    const r = R + this.skin[(i + N) % N]!.x;
    const y = -Math.cos(a) * r * (1 + s * 0.16 + breath);
    // it sits: the underside is flatter than the top
    return { x: Math.sin(a) * r * (1.07 - s * 0.14 - breath), y: y > 0 ? y * 0.86 : y * 0.97 };
  }
  private blob(g: CanvasRenderingContext2D, k = 1) {
    g.beginPath();
    let a = this.rim(N - 1),
      b = this.rim(0);
    g.moveTo(((a.x + b.x) / 2) * k, ((a.y + b.y) / 2) * k);
    for (let i = 0; i < N; i++) {
      a = this.rim(i);
      b = this.rim(i + 1);
      g.quadraticCurveTo(a.x * k, a.y * k, ((a.x + b.x) / 2) * k, ((a.y + b.y) / 2) * k);
    }
    g.closePath();
  }

  private tick(dt: number) {
    this.time += dt;
    for (let left = dt; left > 0; left -= 1 / 240) {
      const h = Math.min(left, 1 / 240),
        s = this.skin;
      for (let i = 0; i < N; i++) {
        const p = s[i]!,
          around = (s[(i + 1) % N]!.x + s[(i + N - 1) % N]!.x) / 2;
        p.v += ((around - p.x) * 900 - p.x * 130 - p.v * 7) * h;
      }
      for (const p of s) p.x = clamp(p.x + p.v * h, -26, 26);
      this.squash.to(0, h);
      this.mouth.to(Math.max(clamp(this.level * 1.7) + this.chew, this.hungry ? 0.95 : 0), h);
      for (const w of ["left", "right"] as const) {
        this.ears[w].to(EAR_MIN + (EAR_MAX - EAR_MIN) * (w === "left" ? this.size : this.density), h);
        this.sway[w].to(0, h);
      }
      const a = this.position * TAU;
      this.off.x.to(this.hang.x, h);
      this.off.y.to(this.hang.y, h);
      this.off.tilt.to(clamp(this.off.x.v / 420, -2.2, 2.2), h);
      this.look.x.to(Math.sin(a), h);
      this.look.y.to(-Math.cos(a), h);
    }
    this.chew *= Math.exp(-dt * 7);
    this.blink -= dt;
    if (this.blink < -0.13) this.blink = 1.6 + Math.random() * 3.4;
    const c = SNACK_COLORS[this.sound]!;
    if (!this.fed) this.color.forEach((x, i) => (this.color[i] = x + (c[i]! - x) * (1 - Math.exp(-dt * 9))));
    this.draw(dt);
  }

  private tint(k: number, a = 1) {
    // k < 0 darker, k > 0 towards white
    const [r, g, b] = this.color.map((x) => Math.round(k < 0 ? x * (1 + k) : x + (255 - x) * k));
    return `rgb(${r} ${g} ${b} / ${a})`;
  }
  private draw(dt: number) {
    const g = this.g,
      v = this.view,
      dpr = Math.max(1, this.el.getBoundingClientRect().width / v.w) * (window.devicePixelRatio || 1),
      wide = Math.round(v.w * dpr),
      high = Math.round(v.h * dpr);
    if (this.el.width !== wide || this.el.height !== high) ((this.el.width = wide), (this.el.height = high));
    g.setTransform(dpr * v.z, 0, 0, dpr * v.z, dpr * v.x, dpr * v.y);
    // the edges of the canvas, seen from the rabbit
    const left = -v.x / v.z,
      up = -v.y / v.z,
      down = (v.h - v.y) / v.z;
    g.clearRect(left, up, v.w / v.z, v.h / v.z);
    g.lineCap = g.lineJoin = "round";
    // the room: a soft light behind it and the table it sits on, both in its colour
    const back = g.createRadialGradient(0, -20, 60, 0, -20, 300);
    back.addColorStop(0, this.tint(0.62, 0.75));
    back.addColorStop(1, this.tint(0.8, 0));
    g.fillStyle = back;
    g.fillRect(left, up, v.w / v.z, v.h / v.z);
    const top = 96; // the far edge of the table
    g.beginPath();
    const far = Math.max(1150, (1.1 * v.w) / v.z); // wide enough for a small rabbit in a wide room
    g.ellipse(left + v.w / v.z / 2, top + far * 0.54, far, far * 0.54, 0, 0, 7);
    const wood = g.createLinearGradient(0, top, 0, down);
    wood.addColorStop(0, this.tint(0.5));
    wood.addColorStop(1, this.tint(0.2));
    g.fillStyle = wood;
    g.fill();
    g.lineWidth = 2;
    g.strokeStyle = this.tint(0.82);
    g.stroke();
    // its shadow, tinted as light through jelly is
    const sh = g.createRadialGradient(0, 0, 10, 0, 0, 190);
    sh.addColorStop(0, this.tint(-0.35, 0.62));
    sh.addColorStop(0.72, this.tint(-0.3, 0.3));
    sh.addColorStop(1, this.tint(-0.3, 0));
    g.save();
    const air = 1 + Math.min(0, this.off.y.x) / 140;
    g.translate(8 + this.off.x.x, R * 0.86);
    g.scale(air, 0.14 * air);
    g.fillStyle = sh;
    g.beginPath();
    g.arc(0, 0, 190, 0, 7);
    g.fill();
    g.restore();
    g.save();
    g.translate(this.off.x.x, this.off.y.x + R * 0.86);
    g.rotate(this.off.tilt.x * 0.11);
    g.translate(0, -R * 0.86);
    this.drawEar(g, "left");
    this.drawEar(g, "right");
    // body
    this.blob(g);
    const b = g.createRadialGradient(-46, -66, 16, 0, 0, R * 1.18);
    b.addColorStop(0, this.tint(0.72));
    b.addColorStop(0.5, this.tint(0.3));
    b.addColorStop(0.86, this.tint(0));
    b.addColorStop(1, this.tint(-0.1));
    g.fillStyle = b;
    g.fill();
    g.save();
    g.clip();
    // light gathers at the bottom, opposite the shine
    const lit = g.createRadialGradient(24, R * 0.72, 4, 24, R * 0.72, R * 0.95);
    lit.addColorStop(0, this.tint(0.85, 0.6));
    lit.addColorStop(1, this.tint(0.8, 0));
    g.fillStyle = lit;
    g.fillRect(-220, -220, 440, 440);
    // it lights up from inside with the output level
    this.glow += (clamp(this.level * 1.6) - this.glow) * (1 - Math.exp(-dt * (this.level * 1.6 > this.glow ? 24 : 5)));
    const core = g.createRadialGradient(FACE.x, FACE.y, 6, FACE.x, FACE.y, R * 1.05);
    core.addColorStop(0, `rgb(255 253 240 / ${0.8 * this.glow})`);
    core.addColorStop(1, "rgb(255 253 240 / 0)");
    g.fillStyle = core;
    g.fillRect(-220, -220, 440, 440);
    this.drawSound(g);
    this.drawBubbles(g, dt);
    g.restore();
    this.blob(g, 0.985);
    g.lineWidth = 2.5;
    g.strokeStyle = this.tint(0.7, 0.55);
    g.stroke();
    // shine
    g.save();
    g.translate(-74, -92);
    g.rotate(-0.68);
    g.fillStyle = "rgb(255 255 255 / .82)";
    g.beginPath();
    g.ellipse(0, 0, 33, 13, 0, 0, 7);
    g.fill();
    g.beginPath();
    g.ellipse(-49, 11, 7, 5.5, 0, 0, 7);
    g.fill();
    g.restore();
    this.drawPaws(g);
    this.drawFace(g);
    this.drawPlace(g);
    g.restore();
    this.drawFlying(g, dt);
    this.drawFed(g, dt);
    this.drawText(g);
  }

  private drawEar(g: CanvasRenderingContext2D, w: "left" | "right") {
    const e = this.earAt(w),
      side = w === "left" ? -1 : 1,
      on = this.has(w) || this.over === w;
    g.save();
    g.translate(e.bx, e.by);
    g.rotate(e.a * 0.75);
    const L = e.len,
      wide = 27 - (L - EAR_MIN) * 0.045;
    const shape = (k: number, y0: number, top: number) => {
      g.beginPath();
      g.moveTo(-wide * 0.8 * k, y0);
      g.bezierCurveTo(-wide * 1.25 * k, -top * 0.55, -wide * k, -top, side * 3, -top);
      g.bezierCurveTo(wide * k, -top, wide * 1.25 * k, -top * 0.55, wide * 0.8 * k, y0);
      g.closePath();
    };
    shape(1, 34, L);
    const c = g.createLinearGradient(-wide, 0, wide, 0);
    c.addColorStop(0, this.tint(0.5));
    c.addColorStop(0.55, this.tint(0.12));
    c.addColorStop(1, this.tint(-0.06));
    g.fillStyle = c;
    g.fill();
    g.lineWidth = on ? 3.5 : 2;
    g.strokeStyle = this.tint(on ? 0.9 : 0.7, on ? 0.95 : 0.6);
    g.stroke();
    // inside the ears: one long grain that grows, or more and more of them
    g.fillStyle = this.tint(0.78, 0.8);
    const room = L - 24;
    if (w === "left") {
      const h = Math.max(13, room * (0.22 + 0.7 * this.size));
      g.beginPath();
      g.roundRect(-6.5, -10 - h, 13, h, 6.5);
      g.fill();
    } else {
      const n = Math.round(2 + 11 * this.density);
      for (let i = 0; i < n; i++) {
        g.beginPath();
        g.arc((i % 2 ? 5 : -5) * (n > 3 ? 1 : 0.6), -14 - ((room - 12) * i) / Math.max(1, n - 1), 3.6, 0, 7);
        g.fill();
      }
    }
    g.restore();
  }

  /** The peaks of the sound, clockwise from the top; the part grains are taken from is lit. */
  private drawSound(g: CanvasRenderingContext2D) {
    const list = (this.sound === 4 ? this.own : builtIn[this.sound]) ?? [],
      n = list.length;
    for (let i = 0; i < n; i++) {
      const u = (i + 0.5) / n;
      let d = Math.abs(u - this.position);
      if (d > 0.5) d = 1 - d;
      const inside = d <= this.spray / 2 + 0.5 / n;
      const f = this.rimBetween(u),
        q = Math.hypot(f.x, f.y),
        k = (q - 11) / q,
        h = 3 + 27 * list[i]!,
        k2 = (q - 11 - h) / q;
      g.beginPath();
      g.moveTo(f.x * k, f.y * k);
      g.lineTo(f.x * k2, f.y * k2);
      g.lineWidth = inside ? 3.6 : 2.6;
      g.strokeStyle = inside ? "rgb(255 255 255 / .96)" : this.tint(-0.28, 0.42);
      g.stroke();
    }
  }
  private rimBetween(u: number) {
    const i = Math.floor(u * N),
      f = u * N - i,
      a = this.rim(i),
      b = this.rim(i + 1);
    return { x: a.x + (b.x - a.x) * f, y: a.y + (b.y - a.y) * f };
  }

  private drawBubbles(g: CanvasRenderingContext2D, dt: number) {
    for (const b of this.bubbles) {
      b.t += dt / b.life;
      const u = clamp(b.t),
        e = u * u * (3 - 2 * u),
        s = this.rimBetween(b.p),
        w = (1 - (2 * u - 1) ** 2) ** 2; // the engine's own grain window
      const x0 = s.x * 0.86,
        y0 = s.y * 0.86,
        x1 = FACE.x,
        y1 = FACE.y + 22,
        nx = -(y1 - y0),
        ny = x1 - x0;
      const x = x0 + (x1 - x0) * e + nx * b.bend * 0.5 * Math.sin(u * Math.PI),
        y = y0 + (y1 - y0) * e + ny * b.bend * 0.5 * Math.sin(u * Math.PI);
      const r = b.r * (1 - 0.45 * e) * (0.5 + 0.5 * w);
      g.globalAlpha = Math.min(1, w * 1.5);
      if (b.star) {
        g.fillStyle = "#fffdf2";
        g.beginPath();
        for (let k = 0; k < 8; k++) {
          const a = (k / 8) * TAU + this.time * 1.5,
            q = k % 2 ? r * 0.48 : r * 1.35;
          g.lineTo(x + Math.cos(a) * q, y + Math.sin(a) * q);
        }
        g.fill();
      } else {
        const c = g.createRadialGradient(x - r * 0.3, y - r * 0.35, r * 0.1, x, y, r);
        c.addColorStop(0, "rgb(255 255 255 / .98)");
        c.addColorStop(0.55, this.tint(0.8, 0.75));
        c.addColorStop(1, this.tint(0.55, 0.9));
        g.fillStyle = c;
        g.beginPath();
        g.arc(x, y, r, 0, 7);
        g.fill();
      }
    }
    g.globalAlpha = 1;
    for (const b of this.bubbles)
      if (b.t >= 1 && b.star && this.flying.length < 60) {
        const a = -Math.PI / 2 + (Math.random() - 0.5) * 2.6;
        this.flying.push({ x: FACE.x, y: FACE.y + 14, vx: Math.cos(a) * 330, vy: Math.sin(a) * 330, t: 0 });
      }
    this.bubbles = this.bubbles.filter((b) => b.t < 1);
  }

  /** Octave grains leave through the mouth as stars. */
  private drawFlying(g: CanvasRenderingContext2D, dt: number) {
    for (const f of this.flying) {
      f.t += dt / 1.1;
      f.x += f.vx * dt;
      f.y += f.vy * dt;
      f.vx *= Math.exp(-dt * 1.3);
      f.vy = f.vy * Math.exp(-dt * 1.3) + 40 * dt;
      const r = 10 * (1 - f.t) + 2,
        out = Math.hypot(f.x, f.y) > R;
      g.globalAlpha = clamp((1 - f.t) * 2);
      g.fillStyle = out ? this.tint(-0.05) : "#fffdf2";
      g.beginPath();
      for (let k = 0; k < 8; k++) {
        const a = (k / 8) * TAU + f.t * 4,
          q = k % 2 ? r * 0.42 : r * 1.3;
        g.lineTo(f.x + Math.cos(a) * q, f.y + Math.sin(a) * q);
      }
      g.fill();
    }
    g.globalAlpha = 1;
    this.flying = this.flying.filter((f) => f.t < 1);
  }

  /** Two paws, padding while it holds a note. */
  private drawPaws(g: CanvasRenderingContext2D) {
    this.lift += ((this.playing.length ? 1 : 0) - this.lift) * 0.18;
    for (const k of [-1, 1]) {
      const up = this.lift * 9 * Math.max(0, Math.sin(this.time * 9 + (k * Math.PI) / 2));
      g.save();
      g.translate(k * 50, R * 0.83 - up);
      const c = g.createRadialGradient(-7, -8, 2, 0, 0, 30);
      c.addColorStop(0, this.tint(0.8));
      c.addColorStop(1, this.tint(0.12));
      g.fillStyle = c;
      g.strokeStyle = this.tint(0.72, 0.9);
      g.lineWidth = 2;
      g.beginPath();
      g.ellipse(0, 0, 27, 16, 0, 0, 7);
      g.fill();
      g.stroke();
      g.restore();
    }
  }

  private drawFace(g: CanvasRenderingContext2D) {
    const s = this.squash.x,
      lx = this.look.x.x * 7,
      ly = this.look.y.x * 5,
      ink = "#40302b";
    g.save();
    g.translate(FACE.x + lx, FACE.y + ly - s * 14);
    // cheeks warm up with the number of notes
    g.fillStyle = `rgb(255 92 92 / ${0.2 + 0.1 * Math.min(4, this.playing.length)})`;
    for (const k of [-1, 1]) {
      g.beginPath();
      g.ellipse(k * 72, 12, 17, 10, 0, 0, 7);
      g.fill();
    }
    const shut = this.blink < 0 || this.chew > 0.25 || Math.abs(this.off.x.v) > 700;
    for (const k of [-1, 1]) {
      const x = k * 45 + lx * 0.5,
        y = -12 + ly * 0.5;
      g.fillStyle = g.strokeStyle = ink;
      if (shut) {
        g.lineWidth = 5;
        g.beginPath();
        g.arc(x, y + 5, 9, Math.PI * 1.12, Math.PI * 1.88);
        g.stroke();
        continue;
      }
      g.beginPath();
      g.ellipse(x, y, 10.5, 13.5, 0, 0, 7);
      g.fill();
      g.fillStyle = "#fff";
      g.beginPath();
      g.arc(x - 3.2, y - 5, 4.2, 0, 7);
      g.arc(x + 4, y + 5, 2, 0, 7);
      g.fill();
    }
    const m = Math.max(0, this.mouth.x);
    if (m < 0.05) {
      g.strokeStyle = ink;
      g.lineWidth = 4;
      g.beginPath();
      g.arc(-6.5, 11, 6.5, 0.15, Math.PI);
      g.moveTo(13, 11);
      g.arc(6.5, 11, 6.5, 0, Math.PI - 0.15);
      g.stroke();
    } else {
      const h = 5 + 25 * Math.min(1.1, m),
        w = 10 + 9 * Math.min(1, m);
      g.fillStyle = "#7a2f35";
      g.beginPath();
      g.ellipse(0, 12 + h * 0.6, w, h, 0, 0, 7);
      g.fill();
      g.save();
      g.clip();
      g.fillStyle = "#ff8d8d";
      g.beginPath();
      g.ellipse(0, 12 + h * 1.5, w * 0.9, h * 0.7, 0, 0, 7);
      g.fill();
      g.fillStyle = "#fffaf2";
      g.fillRect(-5.5, 8 - h * 0.4, 11, Math.min(9, h * 0.55));
      g.restore();
    }
    g.restore();
  }

  /** The finger on the sound: at the edge it takes one spot, near the middle it takes from everywhere. */
  private drawPlace(g: CanvasRenderingContext2D) {
    if (!this.has("body") && this.over !== "body") return;
    const p = this.rimBetween(this.position),
      k = 0.18 + 0.72 * (1 - this.spray),
      x = p.x * k,
      y = p.y * k;
    g.fillStyle = "rgb(255 255 255 / .95)";
    g.strokeStyle = "#40302b";
    g.lineWidth = 3;
    g.beginPath();
    g.arc(x, y, this.has("body") ? 12 : 9, 0, 7);
    g.fill();
    g.stroke();
  }

  private drawFed(g: CanvasRenderingContext2D, dt: number) {
    const f = this.fed;
    if (!f) return;
    f.t += dt / 0.42;
    const u = clamp(f.t),
      x = f.x + (FACE.x - f.x) * u,
      y = f.y + (FACE.y + 26 - f.y) * u - 120 * Math.sin(u * Math.PI);
    this.chew = Math.max(this.chew, u > 0.45 && u < 1 ? 0.2 : 0);
    if (u >= 1) {
      this.fed = undefined;
      this.chew = 0.9;
      this.squash.v += 2.4;
      for (let i = 0; i < N; i += 6) this.kick((i / N) * TAU, 30);
      return;
    }
    g.save();
    g.translate(x, y);
    g.rotate(u * 5);
    g.scale(1.5 - 0.7 * u, 1.5 - 0.7 * u);
    drawSnack(g, f.i, 15);
    g.restore();
  }

  private drawText(g: CanvasRenderingContext2D) {
    const part = this.held ?? this.over;
    const saying = this.time < this.words.until;
    if (!part && !saying) return;
    const text = saying ? this.hands.t(this.words.text) : part === "paw" ? this.hands.paw() : this.hands.text(part as Part);
    g.font = getComputedStyle(document.body).font;
    g.textAlign = "center";
    // the words keep their size when the rabbit is drawn smaller
    const { x: mx, y: my, w: vw, z, top } = this.view;
    const w = g.measureText(text).width + 26;
    let x = 0,
      y = R * 0.86 + 30;
    if (!saying && (part === "left" || part === "right")) {
      const e = this.earAt(part);
      x = e.tx + (part === "left" ? -1 : 1) * (w / z / 2 + 34);
      y = Math.max((top - my) / z, e.ty + 8);
    }
    g.save();
    g.translate(clamp(x, (w / 2 + 6 - mx) / z, (vw - w / 2 - 6 - mx) / z), y);
    g.scale(1 / z, 1 / z);
    g.fillStyle = "#40302b";
    g.beginPath();
    g.roundRect(-w / 2, -15, w, 28, 14);
    g.fill();
    g.fillStyle = "#fffaf2";
    g.fillText(text, 0, 4);
    g.restore();
  }
}
