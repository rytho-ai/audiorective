import knobTable from "../../plugin/gen/mochi/knobs.json";
import { pluginHost, toNorm, toValue, type Host, type Knob } from "./host";
import { webHost } from "./web-host";
import { Rabbit, SNACK_COLORS } from "./rabbit";
import { drawSnack } from "./snacks";
declare const PLUGIN: boolean;

const KNOBS = knobTable as Knob[];
const zh = /^zh/i.test(new URLSearchParams(location.search).get("lang") ?? navigator.language);
const T = zh
  ? {
      choir: "合唱",
      bells: "鈴鐺",
      strings: "弦樂",
      bubbles: "泡泡",
      size: "顆粒長短",
      density: "顆粒多寡",
      position: "取聲位置",
      spray: "散開",
      tune: "音高",
      sparkle: "閃亮",
      spread: "左右",
      attack: "起音",
      release: "餘音",
      space: "空間",
      volume: "音量",
      feed: "餵牠",
      rabbit: "麻糬兔：拖曳身體選聲音位置，拉耳朵改顆粒",
    }
  : {
      choir: "Choir",
      bells: "Bells",
      strings: "Strings",
      bubbles: "Bubbles",
      size: "Grain size",
      density: "Density",
      position: "Position",
      spray: "Spray",
      tune: "Tune",
      sparkle: "Sparkle",
      spread: "Width",
      attack: "Attack",
      release: "Release",
      space: "Space",
      volume: "Volume",
      feed: "Feed it",
      rabbit: "Mochi the rabbit: drag its body to pick the place in the sound, pull its ears to change the grains",
    };
type Key = keyof typeof T;
const at = (id: string) => KNOBS.findIndex((k) => k.id === id);
const name = (i: number) => T[KNOBS[i]!.id.split(".")[1] as Key];
const shown = (i: number, n: number) => {
  const k = KNOBS[i]!,
    v = toValue(k, n);
  if (k.unit === "s") return v < 1 ? `${Math.round(v * 1000)} ms` : `${v.toFixed(2)} s`;
  if (k.unit === "st") return `${v > 0 ? "+" : ""}${v.toFixed(1)}`;
  if (k.id === "grains.density") return `${v.toFixed(v < 10 ? 1 : 0)}/s`;
  return `${Math.round(v * 100)}%`;
};

const values = KNOBS.map((k) => toNorm(k, k.def));
const $ = (id: string) => document.getElementById(id)!;
const stage = $("stage");
const fit = () => (stage.style.transform = `scale(${Math.min(innerWidth / 860, innerHeight / 600)})`);
addEventListener("resize", fit);
fit();

let host: Host;
const held = new Set<number>(); // knobs under the hand: the DAW's echo of them is ignored
const move = (i: number, n: number, phase: "begin" | "move" | "end" = "move") => {
  n = Math.min(1, Math.max(0, n));
  if (phase === "begin") held.add(i);
  if (phase === "end") held.delete(i);
  values[i] = n;
  paint(i);
  host.set(i, n, phase);
};
const SIZE = at("grains.size"),
  DENSITY = at("grains.density"),
  POSITION = at("grains.position"),
  SPRAY = at("grains.spray"),
  SOUND = at("grains.sound");
const rabbit = new Rabbit($("c") as HTMLCanvasElement, {
  begin: (what) => (what === "body" ? [POSITION, SPRAY] : [what === "left" ? SIZE : DENSITY]).forEach((i) => move(i, values[i]!, "begin")),
  end: (what) => (what === "body" ? [POSITION, SPRAY] : [what === "left" ? SIZE : DENSITY]).forEach((i) => move(i, values[i]!, "end")),
  body: (position, spray) => (move(POSITION, position), move(SPRAY, spray)),
  ear: (which, n) => move(which === "left" ? SIZE : DENSITY, n),
  text: (what) =>
    what === "body"
      ? `${name(POSITION)} ${shown(POSITION, values[POSITION]!)}　${name(SPRAY)} ${shown(SPRAY, values[SPRAY]!)}`
      : what === "left"
        ? `${name(SIZE)} ${shown(SIZE, values[SIZE]!)}`
        : `${name(DENSITY)} ${shown(DENSITY, values[DENSITY]!)}`,
});
$("c").setAttribute("aria-label", T.rabbit);

// snacks
const snacks = KNOBS[SOUND]!.choices.map((c, i) => {
  const b = document.createElement("button");
  b.className = "snack";
  b.title = `${T.feed}: ${T[c as Key]}`;
  const p = document.createElement("canvas");
  p.width = p.height = 88;
  Object.assign(p.style, { position: "static", width: "44px", height: "44px" });
  const g = p.getContext("2d")!;
  g.scale(2, 2);
  g.translate(22, 22);
  drawSnack(g, i, 15);
  b.append(p, T[c as Key]);
  b.onclick = () => {
    const r = b.getBoundingClientRect(),
      s = stage.getBoundingClientRect(),
      z = s.width / 860;
    rabbit.feed(i, (r.left + r.width / 2 - s.left) / z, (r.top + 30 * z - s.top) / z);
    move(SOUND, toNorm(KNOBS[SOUND]!, i), "begin");
    move(SOUND, toNorm(KNOBS[SOUND]!, i), "end");
  };
  $("snacks").append(b);
  return b;
});

// knobs
const arc = (a: number, b: number) => {
  const p = (t: number) => `${(23 + 19 * Math.sin(t)).toFixed(2)} ${(23 - 19 * Math.cos(t)).toFixed(2)}`;
  return `M${p(a)}A19 19 0 ${b - a > Math.PI ? 1 : 0} 1 ${p(b)}`;
};
const A = 2.36;
const dials = new Map<number, HTMLElement>();
for (const id of ["space.volume", "grains.tune", "grains.sparkle", "grains.spread", "space.space", "env.attack", "env.release"]) {
  const i = at(id),
    k = KNOBS[i]!;
  const el = document.createElement("div");
  el.className = "knob";
  el.tabIndex = 0;
  el.setAttribute("role", "slider");
  el.setAttribute("aria-label", name(i));
  el.setAttribute("aria-valuemin", "0");
  el.setAttribute("aria-valuemax", "100");
  el.innerHTML = `<svg viewBox="0 0 46 46"><path class="t" d="${arc(-A, A)}"/><path class="v"/><circle cx="23" cy="23" r="13"/><circle class="d" r="2.2"/></svg><span></span>`;
  let y = 0,
    from = 0;
  el.onpointerdown = (e) => {
    el.setPointerCapture(e.pointerId);
    el.classList.add("on");
    y = e.clientY;
    from = values[i]!;
    move(i, from, "begin");
  };
  el.onpointermove = (e) => el.classList.contains("on") && move(i, from + (y - e.clientY) / (e.shiftKey ? 900 : 170));
  el.onpointerup = el.onpointercancel = () => {
    if (!el.classList.contains("on")) return;
    el.classList.remove("on");
    move(i, values[i]!, "end");
  };
  const once = (n: number) => (move(i, n, "begin"), move(i, n, "end"));
  el.ondblclick = () => once(toNorm(k, k.def));
  el.onpointerenter = el.onpointerleave = (e) => {
    el.classList.toggle("hover", e.type === "pointerenter");
    paint(i);
  };
  el.addEventListener("wheel", (e) => (e.preventDefault(), once(values[i]! - Math.sign(e.deltaY) * 0.03)), { passive: false });
  el.onkeydown = (e) => {
    const d = { ArrowUp: 0.02, ArrowRight: 0.02, ArrowDown: -0.02, ArrowLeft: -0.02 }[e.key];
    if (d) (e.preventDefault(), once(values[i]! + d));
  };
  $("knobs").append(el);
  dials.set(i, el);
}
function paint(i: number) {
  const n = values[i]!;
  const el = dials.get(i);
  if (el) {
    const zero = KNOBS[i]!.min < 0 ? 0 : -A,
      t = -A + 2 * A * n;
    el.querySelector(".v")!.setAttribute("d", Math.abs(t - zero) < 0.01 ? "" : arc(Math.min(zero, t), Math.max(zero, t)));
    const d = el.querySelector(".d")!;
    d.setAttribute("cx", String(23 + 8 * Math.sin(t)));
    d.setAttribute("cy", String(23 - 8 * Math.cos(t)));
    const live = el.classList.contains("on") || el.classList.contains("hover");
    el.querySelector("span")!.textContent = live ? shown(i, n) : name(i);
    el.setAttribute("aria-valuenow", String(Math.round(n * 100)));
    el.setAttribute("aria-valuetext", shown(i, n));
  }
  if (i === SOUND) {
    const s = toValue(KNOBS[i]!, n);
    snacks.forEach((b, k) => b.setAttribute("aria-pressed", String(k === s)));
    rabbit.sound = s;
    document.documentElement.style.setProperty("--jelly", SNACK_COLORS[s]!.join(" "));
  }
  if (i === SIZE) ((rabbit.size = n), (rabbit.seconds = toValue(KNOBS[i]!, n)));
  if (i === DENSITY) rabbit.density = n;
  if (i === POSITION) rabbit.position = n;
  if (i === SPRAY) rabbit.spray = n;
}

// keys: the mouse, and the usual computer-keyboard row
const row = "awsedftgyhujkolp;'";
const keys = new Map<number, HTMLElement>();
let mouse = -1;
const play = (n: number, v: number) => host.note(n, v);
for (let n = 60; n <= 77; n++) {
  const el = document.createElement("div");
  el.className = "key" + ([1, 3, 6, 8, 10].includes(n % 12) ? " b" : "");
  el.dataset.n = String(n);
  $("keys").append(el);
  keys.set(n, el);
}
const under = (e: PointerEvent) => Number((document.elementFromPoint(e.clientX, e.clientY) as HTMLElement | null)?.dataset?.n ?? -1);
$("keys").onpointerdown = (e) => {
  mouse = under(e);
  if (mouse >= 0) play(mouse, 0.8);
};
addEventListener("pointermove", (e) => {
  if (mouse < 0) return;
  const n = under(e);
  if (n === mouse || n < 0) return;
  play(mouse, 0);
  play((mouse = n), 0.8);
});
const up = () => mouse >= 0 && (play(mouse, 0), (mouse = -1));
addEventListener("pointerup", up);
addEventListener("pointercancel", up);
const typed = new Map<string, number>();
addEventListener("keydown", (e) => {
  const i = row.indexOf(e.key.toLowerCase());
  if (e.repeat || e.metaKey || e.ctrlKey || e.altKey || i < 0) return;
  typed.set(e.code, 60 + i);
  play(60 + i, 0.8);
});
addEventListener("keyup", (e) => {
  const n = typed.get(e.code);
  if (n !== undefined) (typed.delete(e.code), play(n, 0));
});
addEventListener("blur", () => (typed.forEach((n) => play(n, 0)), typed.clear(), up()));

const events = {
  knobs: (v: number[]) => v.forEach((n, i) => !held.has(i) && Math.abs(n - values[i]!) > 1e-6 && ((values[i] = n), paint(i))),
  grains: (list: [number, number][]) => list.forEach(([, v]) => rabbit.grain(v - Math.floor(v), Math.floor(v / 2) % 2 === 1)),
  level: (p: number) => (rabbit.level = p),
  notes: (list: number[]) => {
    keys.forEach((el, n) => el.classList.toggle("on", list.includes(n)));
    rabbit.notes(list);
  },
};
KNOBS.forEach((_, i) => paint(i));
host = PLUGIN ? pluginHost(events) : webHost(KNOBS, events);
if (!PLUGIN) (window as any).mochi = { host, rabbit, values, KNOBS };
