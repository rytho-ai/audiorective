// The rabbit's page: an app in a browser, and the plugin's window in a DAW. What only the app has is in web.ts and i18n.
import { openPlugin, type PluginHold } from "@audiorective/plugin";
import type { Param } from "@audiorective/core";
import { language } from "./i18n";
import plugin from "./plugin";
import { FLAVOURS, shake, type Flavour } from "./presets";
import { FEET, Rabbit, SNACK_COLORS, TALL, WIDE } from "./rabbit";
import { phoneControls, utilityBar } from "./controls";
import { addDownload } from "./download";
import { drawSnack } from "./snacks";
import { OWN_MAX, peaksOf, readSound, readTake, type Own } from "./sound";
import { asApp, type Did } from "./web";

const mochi = openPlugin(plugin);
const app = mochi.where === "browser";
/** English to the language of the page. It translates the page's own text by itself; this is for what the rabbit says. */
const t = app ? language() : (text: string) => text;
/** What the hands have done so far, for the guide. */
const did: Did = { note: false, place: false, shake: false };
const { sound: snack, position, spray, size, density } = mochi.params;
type Id = keyof typeof mochi.params;
const IDS = Object.keys(mochi.params) as Id[];
type Values = Record<Id, number | string>;
const now = (): Values => Object.fromEntries(IDS.map((k) => [k, mochi.params[k].value])) as Values;
const put = (v: Partial<Values>) => mochi.set(v as Parameters<typeof mochi.set>[0]);

const T = {
  mallets: "Mallets",
  choir: "Choir",
  bells: "Bells",
  strings: "Strings",
  bubbles: "Bubbles",
  yours: "Yours",
  hint: !app ? "Pick a sound file to feed it" : "Drop a sound file on Mochi, or click to pick one",
  eating: "Munch, munch…",
  yum: "Yum! With Tune at 0, C4 is its own pitch",
  cut: "Big bite: it ate the first 21 seconds",
  bad: "Can't chew that. Try a WAV or an MP3",
  silent: "Nothing to taste in there",
  short: "Too small to chew. Try a longer sound",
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
const shown = (id: Id) => {
  const p = mochi.params[id] as Param<number>;
  const v = p.value;
  if (p.unit === "s") return v < 1 ? `${Math.round(v * 1000)} ms` : `${v.toFixed(2)} s`;
  if (p.unit === "st") return `${v > 0 ? "+" : ""}${v.toFixed(1)}`;
  if (id === "density") return `${v.toFixed(v < 10 ? 1 : 0)}/s`;
  return `${Math.round(v * 100)}%`;
};

const $ = (id: string) => document.getElementById(id)!;
const stage = $("stage");

const holds = new Map<string, PluginHold>();
const rabbit = new Rabbit($("c") as HTMLCanvasElement, {
  begin: (what) => holds.set(what, what === "body" ? mochi.hold("position", "spray") : mochi.hold(what === "left" ? "size" : "density")),
  end: (what) => {
    holds.get(what)?.release();
    holds.delete(what);
    if (what === "body") did.place = true;
  },
  body: (p, s) => mochi.set({ position: p, spray: s }),
  ear: (which, n) => ((which === "left" ? size : density).position = n),
  shaken: () => shakeIt(),
  t,
  paw: () => t(T.paw),
  text: (what) => {
    const say = (id: Id) => `${t(T[id as keyof typeof T])} ${shown(id)}`;
    return what === "body" ? `${say("position")}   ${say("spray")}` : say(what === "left" ? "size" : "density");
  },
});
$("c").setAttribute("aria-label", T.rabbit);
// the desk is one picture of 860 by 600 that grows with the window; a phone held upright has a layout of its own, in style.css
const upright = matchMedia("(max-width: 640px) and (orientation: portrait)");
const fit = () => {
  const phone = app && upright.matches;
  document.documentElement.classList.toggle("phone", phone);
  const canvas = $("c").style;
  if (!phone) {
    const k = Math.max(0.05, Math.min(innerWidth / 860, innerHeight / 600));
    // the table goes on to the edges of the window
    const w = innerWidth / k,
      h = innerHeight / k;
    stage.style.transform = `scale(${k})`;
    Object.assign(canvas, { left: `${(860 - w) / 2}px`, top: `${(600 - h) / 2}px`, width: `${w}px`, height: `${h}px` });
    rabbit.view = { w, h, x: 412 + (w - 860) / 2, y: 296 + (h - 600) / 2, z: 1, top: 84 + (h - 600) / 2 };
    return;
  }
  stage.style.transform = canvas.cssText = "";
  const s = stage.getBoundingClientRect(),
    room = $("room").getBoundingClientRect(),
    z = Math.max(0.05, Math.min(room.height / TALL, room.width / WIDE));
  rabbit.view = {
    w: s.width,
    h: s.height,
    x: room.left - s.left + room.width / 2,
    y: room.bottom - s.top - FEET * z - (room.height - TALL * z) * 0.35,
    z,
    top: room.top - s.top + 16,
  };
};
// A browser makes no click for a second finger. Here one hand holds a key while the other wants a button.
const pressed = new Map<number, HTMLElement>();
addEventListener("pointerdown", (e) => {
  const b = (e.target as HTMLElement).closest?.("button");
  if (!e.isPrimary && b) pressed.set(e.pointerId, b);
});
addEventListener("pointerup", (e) => {
  const b = pressed.get(e.pointerId);
  pressed.delete(e.pointerId);
  if (b && document.elementFromPoint(e.clientX, e.clientY)?.closest("button") === b) b.click();
});
addEventListener("pointercancel", (e) => pressed.delete(e.pointerId));
// its menu has nothing for an instrument, and takes away the end of the press
stage.oncontextmenu = (e) => e.preventDefault();
new ResizeObserver(fit).observe($("room"));
addEventListener("resize", fit);
fit();
position.subscribe((v) => (rabbit.position = v), { immediate: true });
spray.subscribe((v) => (rabbit.spray = v), { immediate: true });
size.subscribe((v) => ((rabbit.size = size.position), (rabbit.seconds = v)), { immediate: true });
density.subscribe(() => (rabbit.density = density.position), { immediate: true });
mochi.level.subscribe((v) => {
  rabbit.level = v;
  if (v > 0.01) did.note = true;
});
// a grain is reported as slot -> count * 4 + octave * 2 + place
const seen = new Map<string, unknown>();
mochi.reports.grains.subscribe((slots) => {
  for (const [slot, v] of Object.entries(slots) as [string, number][])
    if (seen.get(slot) !== v) {
      seen.set(slot, v);
      rabbit.grain(v - Math.floor(v), Math.floor(v / 2) % 2 === 1);
    }
});

// snacks: five of its own, and yours
const SNACKS = snack.choices!;
const YOURS = SNACKS.indexOf("yours");
const eating = () => SNACKS.indexOf(snack.value);
const picture = (g: CanvasRenderingContext2D, i: number) => {
  g.setTransform(2, 0, 0, 2, 44, 44);
  g.clearRect(-22, -22, 44, 44);
  drawSnack(g, i === YOURS && !mochi.data.own.value ? 6 : i, 15);
};
/** A point of the window on the stage, whatever its scale. */
const onStage = (x: number, y: number): [number, number] => {
  const s = stage.getBoundingClientRect(),
    z = s.width / stage.offsetWidth;
  return [(x - s.left) / z, (y - s.top) / z];
};
const middle = (b: HTMLElement): [number, number] => {
  const r = b.getBoundingClientRect();
  return onStage(r.left + r.width / 2, r.top + r.height * 0.4);
};
const file = $("file") as HTMLInputElement;
const snacks = SNACKS.map((c, i) => {
  const b = document.createElement("button");
  b.className = "snack";
  b.title = i === YOURS ? T.hint : `${T.feed}: ${T[c]}`;
  const p = document.createElement("canvas");
  p.width = p.height = 88;
  Object.assign(p.style, { width: "38px", height: "38px" });
  const g = p.getContext("2d")!;
  picture(g, i);
  const label = document.createElement("span");
  label.textContent = T[c];
  b.append(p, label);
  b.onclick = () => {
    // yours: the first click picks it, a click on the one it is eating picks another file
    if (i === YOURS && (!mochi.data.own.value || eating() === YOURS)) return file.click();
    rabbit.feed(i, ...middle(b));
    snack.value = c;
  };
  if (c === "mallets") $("snacks").prepend(b);
  else $("snacks").append(b);
  return { b, g, label };
});
snack.subscribe(
  () => {
    const i = eating();
    snacks.forEach(({ b }, k) => b.setAttribute("aria-pressed", String(k === i)));
    rabbit.sound = i;
    document.documentElement.style.setProperty("--jelly", SNACK_COLORS[i]!.join(" "));
  },
  { immediate: true },
);
// a sound of yours: fed here, or found in the DAW's project
let ownTake = false; // it is a recording of the rabbit
mochi.data.own.subscribe((own) => {
  if (!own) return;
  rabbit.own = peaksOf(own.samples);
  const y = snacks[YOURS]!;
  y.b.toggleAttribute("data-language-ignore", !ownTake); // a name of yours is not translated, that of a take is
  y.label.textContent = y.b.title = own.name;
  picture(y.g, YOURS);
});
const eat = async (cook: () => Promise<Own>, from: [number, number], yum = T.yum) => {
  rabbit.say(T.eating, 30);
  try {
    const sound = await cook();
    ownTake = yum === T.again;
    mochi.data.own.set(sound.data, { name: sound.name });
    rabbit.feed(YOURS, ...from);
    snack.value = "yours";
    rabbit.say(sound.cut ? T.cut : yum);
  } catch (e) {
    console.warn(e);
    rabbit.refuse();
    const why = e instanceof Error ? e.message : "";
    rabbit.say(why === "silent" ? T.silent : why === "too short" ? T.short : T.bad);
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
  eatFile(e.dataTransfer?.files[0], onStage(e.clientX, e.clientY));
});

// flavours
let label = "";
let settled = now(); // the knobs as the flavour left them
const past: { label: string; values: Values; settled: Values }[] = [];
const close = (id: Id, a: number | string, b: number | string) => {
  if (id === "volume" || a === b) return true;
  if (typeof a === "string" || typeof b === "string") return false;
  const p = mochi.params[id] as Param<number>;
  const at = (x: number) => (p.scale === "log" ? Math.log(x / p.min!) / Math.log(p.max! / p.min!) : (x - p.min!) / (p.max! - p.min!));
  return Math.abs(at(a) - at(b)) < 2e-3;
};
const same = (a: Partial<Values>) => {
  const b = now();
  return IDS.every((k) => a[k] === undefined || close(k, a[k], b[k]));
};
const showName = () => {
  if (!label || !same(settled)) {
    // the DAW opened a project, or a hand turned a knob
    const known = Object.entries(FLAVOURS).find(([, f]) => same(f));
    if (known) ((label = known[0]), (settled = now()));
  }
  const text = !label ? T.mine : same(settled) ? label : `${label} *`;
  if (named !== text) $("name").textContent = named = text;
};
let named = "";
let naming = 0;
for (const k of IDS) mochi.params[k].subscribe(() => (naming ||= requestAnimationFrame(() => ((naming = 0), showName()))), { immediate: true });
const back = $("back") as HTMLButtonElement;
const taste = (name: string, to: Flavour) => {
  past.push({ label, values: now(), settled });
  if (past.length > 40) past.shift();
  const before = snack.value;
  put(to);
  label = name;
  settled = now();
  showName();
  back.disabled = false;
  if (snack.value !== before) rabbit.gulp();
};
const flavours = Object.keys(FLAVOURS);
const along = (d: number) => {
  const i = flavours.indexOf(label);
  const n = flavours[i < 0 ? (d > 0 ? 0 : flavours.length - 1) : (i + d + flavours.length) % flavours.length]!;
  taste(n, FLAVOURS[n]!);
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
  drawSnack(g, SNACKS.indexOf(FLAVOURS[n]!.sound as (typeof SNACKS)[number]), 14);
  b.append(p, n);
  b.onclick = () => (taste(n, FLAVOURS[n]!), openMenu(false));
  menu.append(b);
}
$("name").onclick = () => openMenu(menu.hidden);
addEventListener("pointerdown", (e) => !menu.hidden && !(e.target as HTMLElement).closest("#menu, #name") && openMenu(false));
addEventListener("keydown", (e) => e.key === "Escape" && openMenu(false));
const shakeIt = () => {
  const s = shake(snack.value === "yours" && mochi.data.own.value ? "yours" : undefined);
  taste(s.name, s.flavour);
  did.shake = true;
  rabbit.say(`${s.name}!`, 2.2);
};
$("shake").title = T.shake;
$("shake").onclick = () => (rabbit.rattle(), shakeIt());
back.title = T.back;
back.onclick = () => {
  const p = past.pop();
  if (!p) return;
  rabbit.say("", 0);
  const { volume: _, ...rest } = p.values;
  put(rest);
  label = p.label;
  settled = p.settled;
  showName();
  back.disabled = !past.length;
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
let recording: ReturnType<typeof mochi.record> | undefined;
rec.onclick = async () => {
  if (recording) return recording.stop();
  recording = mochi.record({ maxSeconds: LONGEST });
  setRec(true);
  const { samples, sampleRate } = await recording.done;
  recording = undefined;
  setRec(false);
  void eat(() => readTake(samples, sampleRate, `${T.take} ${++takes}`), middle(rec), T.again);
};
setRec(false);

// knobs
const arc = (a: number, b: number) => {
  const p = (t: number) => `${(23 + 20.5 * Math.sin(t)).toFixed(2)} ${(23 - 20.5 * Math.cos(t)).toFixed(2)}`;
  return `M${p(a)}A20.5 20.5 0 ${b - a > Math.PI ? 1 : 0} 1 ${p(b)}`;
};
const A = 2.36;
const PLACES: Record<string, Id[]> = { grains: ["tune", "sparkle", "spread"], shape: ["attack", "release", "space"], master: ["volume"] };
for (const [place, id] of Object.entries(PLACES).flatMap(([p, ids]) => ids.map((x) => [p, x] as const))) {
  const p = mochi.params[id] as Param<number>;
  const title = T[id as keyof typeof T];
  const el = document.createElement("div");
  el.className = "knob";
  el.tabIndex = 0;
  el.setAttribute("role", "slider");
  el.setAttribute("aria-label", title);
  el.setAttribute("aria-valuemin", "0");
  el.setAttribute("aria-valuemax", "100");
  el.innerHTML = `<svg viewBox="0 0 46 46"><path class="t" d="${arc(-A, A)}"/><path class="v"/><circle class="bead" cx="23" cy="23" r="15"/><ellipse cx="18" cy="14.5" rx="4.6" ry="2.4" transform="rotate(-32 18 14.5)" fill="#fff" opacity=".6"/><circle class="d" r="2.3"/></svg><span></span>`;
  const paint = () => {
    const zero = p.min! < 0 ? 0 : -A;
    const t = -A + 2 * A * p.position;
    el.querySelector(".v")!.setAttribute("d", Math.abs(t - zero) < 0.01 ? "" : arc(Math.min(zero, t), Math.max(zero, t)));
    const d = el.querySelector(".d")!;
    d.setAttribute("cx", String(23 + 10 * Math.sin(t)));
    d.setAttribute("cy", String(23 - 10 * Math.cos(t)));
    const live = el.classList.contains("on") || el.classList.contains("hover");
    el.querySelector("span")!.textContent = live ? shown(id) : title;
    el.setAttribute("aria-valuenow", String(Math.round(p.position * 100)));
    el.setAttribute("aria-valuetext", shown(id));
  };
  const to = (n: number) => (p.position = Math.min(1, Math.max(0, n)));
  let grip: { hold: PluginHold; y: number; from: number } | undefined;
  el.onpointerdown = (e) => {
    el.setPointerCapture(e.pointerId);
    el.classList.add("on");
    grip = { hold: mochi.hold(id), y: e.clientY, from: p.position };
    paint();
  };
  el.onpointermove = (e) => grip && to(grip.from + (grip.y - e.clientY) / (e.shiftKey ? 900 : 170));
  el.onpointerup = el.onpointercancel = () => {
    grip?.hold.release();
    grip = undefined;
    el.classList.remove("on");
    paint();
  };
  el.ondblclick = () => p.reset();
  el.onpointerenter = el.onpointerleave = (e) => {
    el.classList.toggle("hover", e.type === "pointerenter");
    paint();
  };
  el.addEventListener("wheel", (e) => (e.preventDefault(), to(p.position - Math.sign(e.deltaY) * 0.03)), { passive: false });
  el.onkeydown = (e) => {
    const d = { ArrowUp: 0.02, ArrowRight: 0.02, ArrowDown: -0.02, ArrowLeft: -0.02 }[e.key];
    if (d) (e.preventDefault(), to(p.position + d));
  };
  $(place).append(el);
  p.subscribe(paint, { immediate: true });
}

// keys: the mouse, and the usual computer-keyboard row
const row = "awsedftgyhujkolp;'";
const keys = new Map<number, HTMLElement>();
const fingers = new Map<number, number>(); // which key each finger, or the mouse, is on
const play = (n: number, v: number) => {
  if (v > 0) mochi.noteOn(n, v);
  else mochi.noteOff(n);
};
for (let n = 60; n <= 84; n++) {
  const el = document.createElement("div");
  el.className = "key" + ([1, 3, 6, 8, 10].includes(n % 12) ? " b" : "") + (n > 76 ? " far" : "");
  el.dataset.n = String(n);
  $("keys").append(el);
  keys.set(n, el);
}
const under = (e: PointerEvent) => Number((document.elementFromPoint(e.clientX, e.clientY) as HTMLElement | null)?.dataset?.n ?? -1);
$("keys").onpointerdown = (e) => {
  const n = under(e);
  if (n < 0 || e.button) return;
  fingers.set(e.pointerId, n);
  play(n, 0.8);
};
addEventListener("pointermove", (e) => {
  const was = fingers.get(e.pointerId);
  if (was === undefined) return;
  const n = under(e);
  if (n === was || n < 0) return;
  leave(e.pointerId);
  fingers.set(e.pointerId, n);
  play(n, 0.8);
});
const leave = (finger: number) => {
  const n = fingers.get(finger);
  if (n === undefined) return;
  fingers.delete(finger);
  if (![...fingers.values()].includes(n)) play(n, 0);
};
addEventListener("pointerup", (e) => leave(e.pointerId));
addEventListener("pointercancel", (e) => leave(e.pointerId));
const typed = new Map<string, number>();
// on their way down to the page: a control that has the focus may keep its keys to itself
addEventListener(
  "keydown",
  (e) => {
    if (document.querySelector(".plugin-download[open]")) return;
    const i = row.indexOf(e.key.toLowerCase());
    if (e.repeat || e.metaKey || e.ctrlKey || e.altKey || i < 0) return;
    typed.set(e.code, 60 + i);
    play(60 + i, 0.8);
  },
  true,
);
addEventListener(
  "keyup",
  (e) => {
    const n = typed.get(e.code);
    if (n !== undefined) (typed.delete(e.code), play(n, 0));
  },
  true,
);
addEventListener("blur", () => (typed.forEach((n) => play(n, 0)), typed.clear(), [...fingers.keys()].forEach(leave)));
mochi.notes.subscribe((list) => {
  keys.forEach((el, n) => el.classList.toggle("on", list.includes(n)));
  rabbit.notes([...list]);
});
document.documentElement.classList.add("synth");
const title = document.createElement("small");
title.textContent = "synth";
document.querySelector("h1")!.append(title);
if (app) {
  upright.addEventListener("change", phoneControls());
  asApp({ noteOn: (n, v) => play(n, v), noteOff: (n) => play(n, 0), say: (text) => rabbit.say(text), body: () => rabbit.bodyOnPage(), did });
  utilityBar();
  addDownload("synth");
  Object.assign(window, { mochi: { plugin: mochi, rabbit } }); // for the tests and the curious
}
