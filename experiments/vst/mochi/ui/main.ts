import knobTable from "../../plugin/gen/mochi/knobs.json";
import { pluginHost, toNorm, toValue, type Host, type Knob, type Phase } from "./host";
import { webHost } from "./web-host";
import { Rabbit, SNACK_COLORS } from "./rabbit";
import { FLAVOURS, shake, type Flavour } from "./presets";
import { drawSnack } from "./snacks";
import { OWN_MAX, readSound, readTake, type Own } from "./sound";
declare const PLUGIN: boolean;

const KNOBS = knobTable as Knob[];
const T = {
  choir: "Choir",
  bells: "Bells",
  strings: "Strings",
  bubbles: "Bubbles",
  yours: "Yours",
  hint: PLUGIN ? "Pick a sound file to feed it" : "Drop a sound file on Mochi, or click to pick one",
  eating: "Munch, munch…",
  yum: "Yum! C4 plays it at its own pitch",
  cut: "Big bite: it ate the first 21 seconds",
  bad: "Can't chew that. Try a WAV or an MP3",
  silent: "Nothing to taste in there",
  record: "Record",
  recording: "Stop, and Mochi eats the take",
  take: "Take",
  again: "It ate its own song",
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
  shake: "Shake a new flavour out of it (or grab a paw and shake)",
  back: "Back to the flavour before",
  mine: "My own mix",
  paw: "Shake me!",
  rabbit: "Mochi the rabbit. Drag its body to pick a place in the sound; pull its ears to change the grains",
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
const move = (i: number, n: number, phase: Phase = "move") => {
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
  shaken: () => shakeIt(),
  paw: T.paw,
  text: (what) =>
    what === "body"
      ? `${name(POSITION)} ${shown(POSITION, values[POSITION]!)}   ${name(SPRAY)} ${shown(SPRAY, values[SPRAY]!)}`
      : what === "left"
        ? `${name(SIZE)} ${shown(SIZE, values[SIZE]!)}`
        : `${name(DENSITY)} ${shown(DENSITY, values[DENSITY]!)}`,
});
$("c").setAttribute("aria-label", T.rabbit);

// snacks: four of its own, and yours
const YOURS = KNOBS[SOUND]!.choices.indexOf("yours");
let ownName = "";
const picture = (g: CanvasRenderingContext2D, i: number) => {
  g.setTransform(2, 0, 0, 2, 44, 44);
  g.clearRect(-22, -22, 44, 44);
  drawSnack(g, i === YOURS && !ownName ? 5 : i, 15);
};
const middle = (b: HTMLElement): [number, number] => {
  const r = b.getBoundingClientRect(),
    s = stage.getBoundingClientRect(),
    z = s.width / 860;
  return [(r.left + r.width / 2 - s.left) / z, (r.top + 24 * z - s.top) / z];
};
const choose = (i: number) => {
  move(SOUND, toNorm(KNOBS[SOUND]!, i), "set");
};
const file = $("file") as HTMLInputElement;
const snacks = KNOBS[SOUND]!.choices.map((c, i) => {
  const b = document.createElement("button");
  b.className = "snack";
  b.title = i === YOURS ? T.hint : `${T.feed}: ${T[c as Key]}`;
  const p = document.createElement("canvas");
  p.width = p.height = 88;
  Object.assign(p.style, { width: "38px", height: "38px" });
  const g = p.getContext("2d")!;
  picture(g, i);
  const label = document.createElement("span");
  label.textContent = T[c as Key];
  b.append(p, label);
  b.onclick = () => {
    // yours: the first click picks it, a click on the one it is eating picks another file
    if (i === YOURS && (!ownName || toValue(KNOBS[SOUND]!, values[SOUND]!) === YOURS)) return file.click();
    rabbit.feed(i, ...middle(b));
    choose(i);
  };
  $("snacks").append(b);
  return { b, g, label };
});
const eat = async (cook: () => Promise<Own>, from: [number, number], yum = T.yum) => {
  rabbit.say(T.eating, 30);
  try {
    const sound = await cook();
    host.own(sound);
    events.own(sound.name, []);
    rabbit.feed(YOURS, ...from);
    choose(YOURS);
    rabbit.say(sound.cut ? T.cut : yum);
  } catch (e) {
    console.warn(e);
    rabbit.refuse();
    rabbit.say(e instanceof Error && e.message === "silent" ? T.silent : T.bad);
  }
};
const eatFile = (f: File | undefined, from: [number, number]) => f && void eat(() => readSound(f), from);
file.onchange = () => {
  eatFile(file.files?.[0], middle(snacks[YOURS]!.b));
  file.value = "";
};
addEventListener("dragover", (e) => {
  e.preventDefault();
  rabbit.hungry = true;
});
addEventListener("dragleave", (e) => !e.relatedTarget && (rabbit.hungry = false));
addEventListener("drop", (e) => {
  e.preventDefault();
  rabbit.hungry = false;
  const s = stage.getBoundingClientRect(),
    z = s.width / 860;
  eatFile(e.dataTransfer?.files[0], [(e.clientX - s.left) / z, (e.clientY - s.top) / z]);
});

// flavours
let label = "";
let settled: number[] = []; // the knobs as the flavour left them
const past: { label: string; values: number[] }[] = [];
const VOLUME = at("space.volume");
const same = (a: number[]) => a.length === values.length && a.every((v, i) => i === VOLUME || Math.abs(v - values[i]!) < 2e-3);
const normal = (f: Flavour) =>
  values.map((v, i) => {
    const k = KNOBS[i]!,
      x = f[k.id];
    return x === undefined ? v : toNorm(k, typeof x === "string" ? k.choices.indexOf(x) : x);
  });
const showName = () => {
  if (!same(settled)) {
    // the DAW opened a project, or a hand turned a knob
    const known = Object.entries(FLAVOURS).find(([, f]) => same(normal(f)));
    if (known) ((label = known[0]), (settled = values.slice()));
  }
  const text = !label ? T.mine : same(settled) ? label : `${label} *`;
  if ($("name").textContent !== text) $("name").textContent = text;
};
const setAll = (to: number[]) => to.forEach((v, i) => i !== VOLUME && Math.abs(v - values[i]!) > 1e-6 && move(i, v, "set"));
const taste = (name: string, to: number[]) => {
  past.push({ label, values: values.slice() });
  if (past.length > 40) past.shift();
  const before = values[SOUND];
  setAll(to);
  label = name;
  settled = values.slice();
  showName();
  ($("back") as HTMLButtonElement).disabled = false;
  if (values[SOUND] !== before) rabbit.gulp();
};
const flavours = Object.keys(FLAVOURS);
const choose12 = (name: string) => taste(name, normal(FLAVOURS[name]!));
const along = (d: number) => {
  const i = flavours.indexOf(label);
  choose12(flavours[i < 0 ? (d > 0 ? 0 : flavours.length - 1) : (i + d + flavours.length) % flavours.length]!);
};
$("prev").onclick = () => along(-1);
$("next").onclick = () => along(1);
const menu = $("menu");
const openMenu = (on: boolean) => {
  menu.hidden = !on;
  $("name").setAttribute("aria-expanded", String(on));
  if (on) for (const b of menu.children) b.setAttribute("aria-checked", String((b as HTMLElement).dataset.name === label));
};
for (const n of flavours) {
  const b = document.createElement("button");
  b.setAttribute("role", "menuitemradio");
  b.dataset.name = n;
  const p = document.createElement("canvas");
  p.width = p.height = 44;
  const g = p.getContext("2d")!;
  g.translate(22, 22);
  drawSnack(g, KNOBS[SOUND]!.choices.indexOf(FLAVOURS[n]!["grains.sound"] as string), 14);
  b.append(p, n);
  b.onclick = () => (choose12(n), openMenu(false));
  menu.append(b);
}
$("name").onclick = () => openMenu(menu.hidden);
addEventListener("pointerdown", (e) => !menu.hidden && !(e.target as HTMLElement).closest("#menu, #name") && openMenu(false));
addEventListener("keydown", (e) => e.key === "Escape" && openMenu(false));
const shakeIt = () => {
  const s = shake(toValue(KNOBS[SOUND]!, values[SOUND]!) === YOURS && ownName ? "yours" : undefined);
  taste(s.name, normal(s.flavour));
  rabbit.say(`${s.name}!`, 2.2);
};
$("shake").title = T.shake;
$("shake").onclick = () => (rabbit.rattle(), shakeIt());
$("back").title = T.back;
$("back").onclick = () => {
  const p = past.pop();
  if (!p) return;
  rabbit.say("", 0);
  setAll(p.values);
  label = p.label;
  settled = values.slice();
  showName();
  ($("back") as HTMLButtonElement).disabled = !past.length;
};

// the red button: what the rabbit sings now becomes its next snack
const rec = $("rec");
const LONGEST = OWN_MAX / 48000;
let since = 0; // when the recording began; 0: none
let takes = 0;
const showRec = () => {
  const t = since ? Math.min(LONGEST, (performance.now() - since) / 1000) : 0;
  rec.querySelector("span")!.textContent = since ? `${t.toFixed(1)} s` : T.record;
  rec.querySelector<SVGElement>(".full")!.style.opacity = since ? "1" : "0";
  rec.querySelector(".full")!.setAttribute("stroke-dasharray", `${(100 * t) / LONGEST} 200`);
  if (since) requestAnimationFrame(showRec);
};
const setRec = (on: boolean) => {
  since = on ? performance.now() : 0;
  rec.setAttribute("aria-pressed", String(on));
  rec.title = on ? T.recording : T.record;
  const [at, size, round] = on ? [14.5, 15, 4] : [12, 20, 10];
  const r = rec.querySelector("rect")!;
  for (const [k, v] of Object.entries({ x: at, y: at, width: size, height: size, rx: round })) r.setAttribute(k, String(v));
  showRec();
};
rec.onclick = () => {
  if (since) host.record(false);
  else {
    host.record(true);
    setRec(true);
  }
};

// knobs
const arc = (a: number, b: number) => {
  const p = (t: number) => `${(23 + 20.5 * Math.sin(t)).toFixed(2)} ${(23 - 20.5 * Math.cos(t)).toFixed(2)}`;
  return `M${p(a)}A20.5 20.5 0 ${b - a > Math.PI ? 1 : 0} 1 ${p(b)}`;
};
const A = 2.36;
const dials = new Map<number, HTMLElement>();
const PLACES: Record<string, string[]> = {
  grains: ["grains.tune", "grains.sparkle", "grains.spread"],
  shape: ["env.attack", "env.release", "space.space"],
  master: ["space.volume"],
};
for (const [place, id] of Object.entries(PLACES).flatMap(([p, ids]) => ids.map((x) => [p, x] as const))) {
  const i = at(id),
    k = KNOBS[i]!;
  const el = document.createElement("div");
  el.className = "knob";
  el.tabIndex = 0;
  el.setAttribute("role", "slider");
  el.setAttribute("aria-label", name(i));
  el.setAttribute("aria-valuemin", "0");
  el.setAttribute("aria-valuemax", "100");
  el.innerHTML = `<svg viewBox="0 0 46 46"><path class="t" d="${arc(-A, A)}"/><path class="v"/><circle class="bead" cx="23" cy="23" r="15"/><ellipse cx="18" cy="14.5" rx="4.6" ry="2.4" transform="rotate(-32 18 14.5)" fill="#fff" opacity=".6"/><circle class="d" r="2.3"/></svg><span></span>`;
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
  const once = (n: number) => move(i, n, "set");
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
  $(place).append(el);
  dials.set(i, el);
}
let naming = 0;
function paint(i: number) {
  naming ||= requestAnimationFrame(() => ((naming = 0), showName()));
  const n = values[i]!;
  const el = dials.get(i);
  if (el) {
    const zero = KNOBS[i]!.min < 0 ? 0 : -A,
      t = -A + 2 * A * n;
    el.querySelector(".v")!.setAttribute("d", Math.abs(t - zero) < 0.01 ? "" : arc(Math.min(zero, t), Math.max(zero, t)));
    const d = el.querySelector(".d")!;
    d.setAttribute("cx", String(23 + 10 * Math.sin(t)));
    d.setAttribute("cy", String(23 - 10 * Math.cos(t)));
    const live = el.classList.contains("on") || el.classList.contains("hover");
    el.querySelector("span")!.textContent = live ? shown(i, n) : name(i);
    el.setAttribute("aria-valuenow", String(Math.round(n * 100)));
    el.setAttribute("aria-valuetext", shown(i, n));
  }
  if (i === SOUND) {
    const s = toValue(KNOBS[i]!, n);
    snacks.forEach(({ b }, k) => b.setAttribute("aria-pressed", String(k === s)));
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
for (let n = 60; n <= 84; n++) {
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
  take: (data: Float32Array, rate: number) => {
    setRec(false);
    void eat(() => readTake(data, rate, `${T.take} ${++takes}`), middle(rec), T.again);
  },
  own: (name: string, peaks: number[]) => {
    ownName = name;
    if (peaks.length) rabbit.own = peaks;
    const y = snacks[YOURS]!;
    y.label.textContent = y.b.title = name;
    picture(y.g, YOURS);
  },
  level: (p: number) => (rabbit.level = p),
  notes: (list: number[]) => {
    keys.forEach((el, n) => el.classList.toggle("on", list.includes(n)));
    rabbit.notes(list);
  },
};
KNOBS.forEach((_, i) => paint(i));
setRec(false);
host = PLUGIN ? pluginHost(events) : webHost(KNOBS, events);
if (!PLUGIN) (window as any).mochi = { host, rabbit, values, KNOBS };
