// The two effect pages share the instrument frame, transport, gesture bindings and preset history.
import type { Plugin } from "@audiorective/plugin";
import { track } from "./track";
import { menusSupported, toggleMenu } from "../../instrument-menu";
import "../../instrument-language.css";
import { helpMenu, phoneControls, utilityBar } from "../../mochi/src/controls";
import { drawSnack } from "../../mochi/src/snacks";
import { clamp, icon, rabbit } from "./rabbit";
import { deck } from "./audio";
import { copy } from "./i18n";
import panel from "./panel.html?raw";
import "./style.css";

type Pair = readonly [string, string];
type Preset = [name: string, choice: number, number, number, number, number, number, number];
interface App {
  plugin?: Plugin;
  kind: "color" | "play";
  url: string;
  labels: Record<"knobs" | "groups" | "choices" | "note", Pair>;
  presets: Preset[];
}
const $ = <T extends HTMLElement = HTMLElement>(s: string) => document.querySelector<T>(s)!;
const $$ = (s: string) => Array.from(document.querySelectorAll<HTMLElement>(s));
const pct = (v: number) => Math.round(v * 100);
const scale = [1, 2, 4];

export function mount({ kind, url, labels, presets, plugin }: App) {
  const host = plugin ? track(plugin) : undefined;
  let receiving = true;
  document.documentElement.classList.toggle("track", !!host);
  document.documentElement.classList.add(kind);
  document.body.insertAdjacentHTML("afterbegin", panel);
  $("h1 small").textContent = kind;
  const color = kind === "color",
    audio = deck(kind, url);
  let lang = 0,
    flavor = 0,
    choice = presets[0][1],
    knobs = presets[0].slice(2) as number[];
  let notice: number,
    token: object | null = null;
  const historyStack: number[][] = [];
  let curves: { time?: number[]; level?: number[] } = {};
  let onDisplay: (() => void) | undefined;
  const titles = () => labels.knobs[lang].split(" ");
  const snackLabels = () => copy.sources[lang].split(" ");
  let playing = false,
    part = 0,
    bpm = 88,
    bend = 0,
    pulse = 0,
    activeFX = "",
    volume = 0.72,
    upload = 0,
    recording = false,
    enabled = true;
  function sync() {
    if (host) {
      if (!receiving)
        host.write([
          ...knobs,
          choice,
          volume,
          Number(enabled),
          bend,
          ["", "freeze", "repeat", "reverse"].indexOf(activeFX),
          Number(!!curves.time),
          Number(!!curves.level),
          bpm,
        ]);
      return;
    }
    const [a, b, c, d, e, m] = knobs;
    audio.sync(
      volume,
      color
        ? { warm: a, wow: b, air: c, hiss: d, wear: e, mix: enabled ? m : 0, tone: choice }
        : {
            bpm,
            beats: scale[choice],
            bend: enabled ? bend * a : 0,
            release: b,
            grain: c,
            tone: d,
            echo: e,
            mix: enabled ? m : 0,
            fx: enabled ? activeFX : "",
            ...(playing ? curves : {}),
            pulse,
          },
    );
  }
  async function transport(go: boolean) {
    if (host) return;
    playing = go;
    drawTransport();
    if (!go) {
      upload++;
      audio.stop();
      clearPlay();
      return;
    }
    try {
      await audio.boot();
      if (playing) {
        sync();
        audio.play(part, bpm);
      }
    } catch {
      playing = false;
      drawTransport();
      say(copy.audioError[lang]);
    }
  }
  function choose(n: number) {
    ++upload;
    if (n !== part) {
      audio.stop();
      clearPlay();
      part = n;
    }
    paint();
    transport(true);
  }
  async function loadFile(input?: File) {
    if (!input || host) return;
    const id = ++upload;
    try {
      if (input.size > 80 * 1024 * 1024) throw Error();
      const data = await audio.decode(input);
      if (id !== upload) return;
      audio.stop();
      clearPlay();
      audio.load(data);
      choose(4);
      $("#snacks button:last-child").title = input.name;
      say(input.name);
    } catch {
      if (id === upload) say(copy.fileError[lang]);
    }
  }
  async function record() {
    if (host) return;
    const button = $<HTMLButtonElement>("#rec");
    button.disabled = true;
    if (recording) {
      await audio.finish()?.catch(() => {});
      return;
    }
    try {
      await audio.boot();
      await audio.record(() => {
        recording = true;
        button.disabled = false;
        paintRecord();
        transport(true);
        say(copy.saving[lang]);
      });
      say(copy.saved[lang]);
    } catch {
      say(copy.recordError[lang]);
    } finally {
      recording = false;
      button.disabled = false;
      paintRecord();
    }
  }
  const $stage = $("#stage"),
    room = $(".stage"),
    phone = matchMedia("(max-width:640px) and (orientation:portrait)");
  function fit() {
    document.documentElement.classList.toggle("phone", phone.matches);
    $stage.style.transform = phone.matches ? "" : "scale(" + Math.min(innerWidth / 860, innerHeight / 600) + ")";
  }
  addEventListener("resize", fit);
  fit();
  const pull = rabbit(room, color, () => ({
    analyser: audio.analyser,
    meter: host?.level(),
    enabled,
    warm: knobs[0],
    wobble: knobs[1],
    activeFX,
    choice,
    mix: knobs[5],
    wear: knobs[4],
    playing,
    bpm,
    beats: scale[choice],
  }));
  const say = (s: string, d = 1650) => {
    clearTimeout(notice);
    $("#tip").textContent = s;
    notice = window.setTimeout(() => ($("#tip").textContent = ""), d);
  };
  function bind(el: HTMLElement, start: (e: PointerEvent) => void, move: (e: PointerEvent) => void, end: () => void) {
    let pid: number | null = null;
    el.onpointerdown = (e) => {
      if (e.button !== 0 || pid != null) return;
      e.preventDefault();
      pid = e.pointerId;
      el.setPointerCapture(pid);
      start(e);
    };
    el.onpointermove = (e) => {
      if (pid === e.pointerId) move(e);
    };
    el.onlostpointercapture =
      el.onpointercancel =
      el.onpointerup =
        (e) => {
          if (pid === e.pointerId) {
            pid = null;
            end();
          }
        };
    el.oncontextmenu = (e) => e.preventDefault();
  }
  for (let n = 0; n < 5; n++) {
    const el = document.createElement("button");
    el.className = "snack";
    el.innerHTML = '<canvas width="114" height="114"></canvas><span></span>';
    el.onclick = () => (n === 4 ? $("#file").click() : choose(n));
    const g = el.querySelector("canvas")!.getContext("2d")!;
    g.translate(57, 57);
    drawSnack(g, n, 38);
    $("#snacks").append(el);
  }
  function paintSnacks() {
    $$(".snack").forEach((s, i) => {
      s.setAttribute("aria-pressed", String(part === i));
      s.lastChild!.textContent = snackLabels()[i];
    });
  }
  const file = $<HTMLInputElement>("#file");
  file.onchange = () => {
    loadFile(file.files?.[0]);
    file.value = "";
  };
  document.ondragover = (e) => e.preventDefault();
  document.ondrop = (e) => {
    e.preventDefault();
    loadFile(e.dataTransfer?.files[0]);
  };
  function state() {
    return [flavor, choice, ...knobs];
  }
  function snapshot() {
    const s = state();
    if (historyStack.at(-1)?.join() !== s.join()) historyStack.push(s);
    if (historyStack.length > 60) historyStack.shift();
    $<HTMLButtonElement>("#back").disabled = false;
  }
  function showName() {
    const p = presets[flavor];
    const dirty = p[1] !== choice || knobs.some((v, j) => Math.abs(v - Number(p[j + 2])) > 0.001);
    $("#name").textContent = p[0] + (dirty ? " ·" : "");
  }
  function apply(n: number) {
    snapshot();
    flavor = (n + presets.length) % presets.length;
    host?.saved.set(flavor);
    const p = presets[flavor];
    choice = p[1];
    knobs = p.slice(2) as number[];
    enabled = true;
    paint();
    $("#menu").hidden = true;
    $("#name").setAttribute("aria-expanded", "false");
    transport(true);
  }
  $("#prev").onclick = () => apply(flavor - 1);
  $("#next").onclick = () => apply(flavor + 1);
  $<HTMLButtonElement>("#back").onclick = () => {
    const s = historyStack.pop();
    if (!s) return;
    [flavor, choice, ...knobs] = s;
    $<HTMLButtonElement>("#back").disabled = !historyStack.length;
    paint();
  };
  $("#name").onclick = () => {
    const menu = $("#menu");
    menu.hidden = !menu.hidden;
    $("#name").setAttribute("aria-expanded", String(!menu.hidden));
    menu.replaceChildren();
    presets.forEach((p, i) => {
      const b = document.createElement("button");
      b.textContent = p[0];
      b.setAttribute("role", "menuitemradio");
      b.setAttribute("aria-checked", String(flavor === i));
      b.onclick = () => apply(i);
      menu.append(b);
    });
  };
  document.addEventListener("pointerdown", (e) => {
    if (!(e.target as Element).closest("#menu,#name")) {
      $("#menu").hidden = true;
      $("#name").setAttribute("aria-expanded", "false");
    }
  });
  $("#shake").onclick = () => {
    snapshot();
    knobs = knobs.map((v, j) => (j === 5 ? 0.68 + 0.32 * Math.random() : Math.random() * (color && j === 3 ? 0.44 : 1)));
    choice = Math.floor(Math.random() * 3);
    enabled = true;
    paint();
    transport(true);
    $("#room").classList.remove("shaking");
    void room.offsetWidth;
    $("#room").classList.add("shaking");
  };
  utilityBar();
  const language = $("#lang");
  if (menusSupported) {
    language.setAttribute("aria-haspopup", "listbox");
    language.setAttribute("aria-expanded", "false");
  }
  language.onclick = () => {
    const choose = () => {
      lang = lang ? 0 : 1;
      paint();
    };
    if (!menusSupported) return choose();
    toggleMenu(language, copy.languageName[lang], [
      { label: copy.other[1], selected: !lang, choose },
      { label: copy.other[0], selected: !!lang, choose },
    ]);
  };
  const openGuide = () => {
    $("#guide h2").textContent = color ? "Mochi Color" : "Mochi Play";
    $("#guide p").textContent = host ? copy.track[lang] + labels.note[lang] : copy.intro[lang] + labels.note[lang] + copy.guide[lang];
    $<HTMLDialogElement>("#guide").showModal();
  };
  if (host) $("#help").onclick = openGuide;
  else helpMenu($("#help"), kind, openGuide);
  $("#guide button").onclick = () => $<HTMLDialogElement>("#guide").close();
  $("#bypass").onclick = () => {
    enabled = !enabled;
    clearPlay();
    paint();
    say(enabled ? copy.effectOn[lang] : copy.originalSound[lang]);
  };
  const arc = (a: number, b: number) => {
    const p = (t: number) => 23 + 20.5 * Math.sin(t) + " " + (23 - 20.5 * Math.cos(t));
    return "M" + p(a) + "A20.5 20.5 0 " + (b - a > Math.PI ? 1 : 0) + " 1 " + p(b);
  };
  const knobEls: HTMLElement[] = [];
  function paintKnob(i: number) {
    const el = knobEls[i],
      v = i === 6 ? volume : knobs[i],
      a = (v - 0.5) * 4.72;
    const label = titles()[i],
      value = !color && i === 2 ? Math.round(24 + 232 * v) + " ms" : !color && i === 1 ? Math.round(25 + 450 * v) + " ms" : pct(v) + "%";
    el.querySelector(".v")!.setAttribute("d", v > 0.001 ? arc(-2.36, a) : "");
    const dot = el.querySelector(".d")!;
    dot.setAttribute("cx", String(23 + 10 * Math.sin(a)));
    dot.setAttribute("cy", String(23 - 10 * Math.cos(a)));
    el.querySelector("span")!.textContent = el.classList.contains("on") ? value : label;
    el.setAttribute("aria-valuenow", String(pct(v)));
    el.setAttribute("aria-valuetext", String(value));
    el.setAttribute("aria-label", String(label));
  }
  for (let i = 0; i < 7; i++) {
    const el = document.createElement("div");
    el.className = "knob";
    el.tabIndex = 0;
    el.setAttribute("role", "slider");
    el.setAttribute("aria-valuemin", "0");
    el.setAttribute("aria-valuemax", "100");
    el.innerHTML =
      '<svg viewBox="0 0 46 46"><path class="t" d="' +
      arc(-2.36, 2.36) +
      '"/><path class="v"/><circle class="bead" cx="23" cy="23" r="15"/><ellipse cx="18" cy="14.5" rx="4.6" ry="2.4" transform="rotate(-32 18 14.5)" fill="#fff" opacity=".6"/><circle class="d" r="2.3"/></svg><span></span>';
    $(i < 3 ? "#grains" : i < 6 ? "#shape" : "#master").append(el);
    knobEls.push(el);
    const value = () => (i === 6 ? volume : knobs[i]);
    const set = (v: number) => {
      if (i === 6) volume = clamp(v);
      else knobs[i] = clamp(v);
      paintKnob(i);
      showName();
      sync();
    };
    let y: number, start: number;
    bind(
      el,
      (e) => {
        if (i !== 6) snapshot();
        y = e.clientY;
        start = value();
        el.classList.add("on");
        paintKnob(i);
      },
      (e) => set(start + (y - e.clientY) / (e.shiftKey ? 800 : 150)),
      () => {
        el.classList.remove("on");
        paintKnob(i);
      },
    );
    el.ondblclick = () => {
      set(i === 6 ? 0.72 : Number(presets[flavor][i + 2]));
    };
    el.onkeydown = (e) => {
      if (!e.key.startsWith("Arrow")) return;
      if (i !== 6 && !e.repeat) snapshot();
      e.preventDefault();
      set(value() + (["ArrowUp", "ArrowRight"].includes(e.key) ? 0.02 : -0.02));
    };
  }
  let startX: number, startY: number, a: number, b: number;
  bind(
    room,
    (e) => {
      startX = e.clientX;
      startY = e.clientY;
      if (color) snapshot();
      a = knobs[0];
      b = knobs[1];
      enabled = true;
      paint();
      transport(true);
    },
    (e) => {
      const box = room.getBoundingClientRect();
      const x = (e.clientX - startX) / box.width,
        y = (e.clientY - startY) / box.height;
      if (color) {
        knobs[0] = clamp(a + y * 1.8);
        knobs[1] = clamp(b + x * 1.8);
        paintKnob(0);
        paintKnob(1);
        showName();
        say(titles()[0] + " " + pct(knobs[0]) + "%   ·   " + titles()[1] + " " + pct(knobs[1]) + "%", 500);
      } else {
        Object.assign(pull, { x: clamp(2.7 * x, -1), y: clamp(2.4 * y, -0.7, 1) });
        bend = clamp(2.25 * Math.hypot(x, y));
        say(titles()[0] + " " + pct(bend * knobs[0]) + "%", 400);
      }
      sync();
    },
    () => {
      bend = 0;
      Object.assign(pull, { x: 0, y: 0 });
      sync();
    },
  );
  const pads = ["Freeze", "Repeat", "Reverse"];
  const designs = [
    "M16 2V30M4 9L28 23M4 23L28 9M12 5L16 9L20 5 M12 27L16 23L20 27 M5 14L10 13L9 7 M23 25L22 19L27 18 M5 18L10 19L9 25 M23 7L22 13L27 14",
    "M5 15a11 11 0 0 1 20-5L27 13M27 6V13H20M27 17a11 11 0 0 1-20 5L5 19M5 26V19H12",
    "M15 6L3 16L15 26ZM28 6L16 16L28 26Z",
  ];
  const media = [
    "M3 6H29V26H3Z M8 26L10 21H22L24 26 M12 13A2.5 2.5 0 1 1 7 13A2.5 2.5 0 1 1 12 13 M25 13A2.5 2.5 0 1 1 20 13A2.5 2.5 0 1 1 25 13",
    "M29 16A13 13 0 1 1 3 16A13 13 0 1 1 29 16M21 16A5 5 0 1 1 11 16A5 5 0 1 1 21 16M7 16Q7 10 13 7",
    "M2 15H8V6H14V25H20V12H26V17H30",
  ];
  $("#keys").innerHTML =
    '<button id="run"></button>' +
    [0, 1, 2].map(() => '<button class="choice"></button>').join("") +
    (color ? "" : pads.map(() => '<button class="pad"></button>').join("")) +
    '<label class="tempo"><input type="number" aria-label="BPM" value="88" min="50" max="190"><small>BPM</small></label>';
  function drawTransport() {
    $("#run").innerHTML = icon(playing ? "M8 8H24V24H8Z" : "M9 5L26 16L9 27Z", 2) + (playing ? copy.stop[lang] : copy.play[lang]);
    $("#run").setAttribute("aria-pressed", String(playing));
    onDisplay?.();
  }
  $("#run").onclick = () => transport(!playing);
  // Reuse the actual controls, keeping the current tempo and bar length on rotation.
  const closeSources = phoneControls();
  const timing = document.createElement("div");
  timing.id = "timing";
  const lengthButtons = color ? [] : $$(".choice");
  const tempoControl = $(".tempo");
  function placeTiming() {
    closeSources();
    if (phone.matches) {
      timing.append(...lengthButtons, tempoControl);
      $("#more").prepend(timing);
    } else {
      $("#run").after(...lengthButtons);
      $("#keys").append(tempoControl);
      timing.remove();
    }
  }
  phone.addEventListener("change", placeTiming);
  placeTiming();
  const tempo = $<HTMLInputElement>(".tempo input");
  tempo.onchange = () => {
    bpm = Math.round(clamp(Number(tempo.value) || 88, 50, 190));
    tempo.value = String(bpm);
    if (playing && part !== 4) {
      audio.stop();
      clearPlay();
      transport(true);
    }
    sync();
  };
  function selectChoice(i: number) {
    snapshot();
    choice = i;
    enabled = true;
    paint();
    transport(true);
  }
  $$(".choice").forEach((el, i) => (el.onclick = () => selectChoice(i)));
  function clearPlay() {
    activeFX = "";
    bend = 0;
    token = null;
    Object.assign(pull, { x: 0, y: 0 });
    $$(".pad").forEach((p) => p.setAttribute("aria-pressed", "false"));
    sync();
  }
  async function press(i: number) {
    clearPlay();
    const key = (token = {});
    enabled = true;
    paint();
    $$(".pad")[i].setAttribute("aria-pressed", "true");
    await transport(true);
    if (token !== key || (!host && !playing)) return;
    activeFX = pads[i].toLowerCase();
    pulse++;
    sync();
  }
  $$(".pad").forEach((el, i) => {
    const end = () => {
      if (el.getAttribute("aria-pressed") === "true") clearPlay();
    };
    bind(
      el,
      () => press(i),
      () => {},
      end,
    );
    el.onkeydown = (e) => {
      if (e.key === " " || e.key === "Enter") {
        e.preventDefault();
        if (!e.repeat) press(i);
      }
    };
    el.onblur = end;
    el.onkeyup = (e) => {
      if (e.key === " " || e.key === "Enter") end();
    };
  });
  addEventListener("blur", clearPlay);
  addEventListener("keydown", (e) => {
    if (e.repeat || e.ctrlKey || e.metaKey || e.altKey || (e.target as Element).matches("input") || document.querySelector("dialog[open]")) return;
    if (e.key === "Escape") {
      transport(false);
      $("#menu").hidden = true;
      $("#name").setAttribute("aria-expanded", "false");
    }
    if (e.key === " " && !(e.target as Element).closest("button")) {
      e.preventDefault();
      transport(!playing);
    }
    if (!color && ["1", "2", "3"].includes(e.key)) press(+e.key - 1);
  });
  addEventListener("keyup", (e) => {
    if (!color && ["1", "2", "3"].includes(e.key) && $$(".pad")[+e.key - 1].getAttribute("aria-pressed") === "true") clearPlay();
  });
  $("#rec").onclick = record;
  function paintRecord() {
    $("#rec").setAttribute("aria-pressed", String(recording));
    $("#rec span").textContent = recording ? copy.save[lang] : copy.record[lang];
  }
  function paint() {
    document.documentElement.lang = copy.en[lang];
    $("#lang").textContent = copy.language[lang];
    language.title = copy.languageName[lang];
    language.setAttribute("aria-label", language.title + " " + copy.language[lang]);
    $("#help").setAttribute("aria-label", copy.howToPlay[lang]);
    $("#help").title = copy.howToPlay[lang];
    $("#bypass").setAttribute("aria-pressed", String(!enabled));
    $("#bypass").title = enabled ? copy.bypass[lang] : copy.enableEffect[lang];
    $("#bypass").setAttribute("aria-label", String($("#bypass").title));
    $stage.dataset.bypassed = String(!enabled);
    $("#grains h2").textContent = labels.groups[lang].split(" ")[0];
    $("#shape h2").textContent = labels.groups[lang].split(" ")[1];
    $("#shake span").textContent = copy.shake[lang];
    $<HTMLButtonElement>("#back").title = copy.undo[lang];
    $("#knobs span").textContent = copy.controls[lang];
    $("#knobs .done").textContent = copy.done[lang];
    $(".tempo").hidden = color && part === 4;
    $$(".choice").forEach((el, i) => {
      el.innerHTML = color
        ? icon(media[i], 2.4) + labels.choices[lang].split(" ")[i]
        : '<b class="pace">' + ["1/4", "1/2", "1"][i] + "</b>" + copy.bar[lang];
      el.setAttribute("aria-pressed", String(choice === i));
    });
    $$(".pad").forEach((p, i) => {
      p.innerHTML = icon(designs[i], 2.4) + labels.choices[lang].split(" ")[i];
      p.dataset.gesture = pads[i].toLowerCase();
      p.title = copy.holdToPlay[lang] + (i + 1);
    });
    knobEls.forEach((_, i) => paintKnob(i));
    paintSnacks();
    showName();
    drawTransport();
    paintRecord();
    sync();
  }
  if (host) {
    playing = true;
    host.saved.subscribe((n) => {
      if (Number.isInteger(n) && presets[n]) {
        flavor = n;
        showName();
      }
    });
    host.watch((values) => {
      receiving = true;
      knobs = values.slice(0, 6);
      choice = values[6];
      volume = values[7];
      enabled = !!values[8];
      bend = values[9] || 0;
      activeFX = ["", "freeze", "repeat", "reverse"][values[10]] || "";
      if (!color) {
        bpm = values[13];
        curves = {
          time: values[11] ? Array.from(host.data.time.value!.samples) : undefined,
          level: values[12] ? Array.from(host.data.level.value!.samples) : undefined,
        };
        $$(".pad").forEach((button, j) => button.setAttribute("aria-pressed", String(values[10] === j + 1)));
      }
      paint();
      receiving = false;
    });
  }
  paint();
  receiving = false;
  // Pin the mobile table to the paws as the control drawer opens.
  function table() {
    if (!phone.matches) return;
    const box = room.getBoundingClientRect();
    const available = box.bottom - $("#room").getBoundingClientRect().top;
    if (!box.height) return;
    const factor = Math.min(color ? 1.09 : 1.18, available / box.height);
    room.style.setProperty("--scale", String(factor));
    $stage.style.setProperty("--table", box.bottom - $stage.getBoundingClientRect().top - box.height * factor * 0.17 + "px");
  }
  const layoutObserver = new ResizeObserver(table);
  layoutObserver.observe(room);
  layoutObserver.observe($("#room"));
  addEventListener("resize", table);
  return {
    transport,
    elapsed: audio.elapsed,
    host,
    getCurves: () => curves,
    status: () => ({ lang, playing, bpm, choice, enabled }),
    selectChoice,
    onDisplay(fn: () => void) {
      onDisplay = fn;
      fn();
    },
    setCurves(next: typeof curves) {
      curves = next;
      if (host) {
        for (const lane of ["time", "level"] as const) {
          const points = next[lane];
          if (points && points.some((v, i) => Math.abs(v - (host.data[lane].value?.samples[i] ?? -1)) > 1e-6)) host.data[lane].set(points);
        }
      }
      if (enabled || !(next.time || next.level)) return sync();
      enabled = true;
      paint();
    },
  };
}
