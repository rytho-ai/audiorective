// A compact editor over the live instrument. Closing it leaves both lanes running.
import type { mount } from "@audiorective/mochi-fx";
import { patterns, steps } from "./patterns";
import { edit } from "./i18n";
import "./curves.css";

type Lane = keyof typeof patterns;
function laneState(lane: Lane) {
  return { enabled: false, preset: 0, data: patterns[lane][0].slice() };
}
export function addCurves(app: ReturnType<typeof mount>) {
  const lanes = { time: laneState("time"), level: laneState("level") };
  const history: (typeof lanes)[] = [];
  let lane: Lane = "time",
    point = 0;
  const open = document.createElement("button");
  open.id = "curves";
  open.setAttribute("aria-haspopup", "dialog");
  open.innerHTML = '<svg viewBox="0 0 24 20" aria-hidden="true"><path d="M2 4Q8 4 9 11T22 16M2 13Q6 3 12 8T22 6"/></svg><span></span>';
  document.getElementById("more")!.append(open);
  const dialog = document.createElement("dialog");
  dialog.id = "editor";
  dialog.setAttribute("aria-labelledby", "curve-title");
  dialog.innerHTML = `
  <header><h2 id="curve-title"></h2><button id="curve-play"></button><button id="finish"></button></header>
  <div class="row">
    <div class="lanes"><button id="time"></button><button id="level"></button></div>
    <button id="power"></button>
  </div>
  <div class="presets"><button></button><button></button><button></button><button></button></div>
  <div id="graph" role="slider" tabindex="0" aria-valuemin="0" aria-valuemax="100" aria-describedby="curve-tip">
    <svg viewBox="0 0 480 180" preserveAspectRatio="none" aria-hidden="true">
      <defs><linearGradient id="wash" x2="0" y2="1"><stop stop-color="currentColor" stop-opacity=".4"/><stop offset="1" stop-color="currentColor" stop-opacity=".03"/></linearGradient></defs>
      <path fill="url(#wash)" id="fill"/><path id="line" stroke="currentColor" stroke-width="3" vector-effect="non-scaling-stroke" fill="none"/>
    </svg>
    <div id="cursor"></div><div id="point"></div>
  </div>
  <p id="curve-tip"></p>
  <footer><div class="lengths" role="group"><button>¼</button><button>½</button><button>1</button><span></span></div>
  <button id="undo"></button><button id="clear"></button></footer>`;
  document.body.append(dialog);
  const get = (s: string) => dialog.querySelector<HTMLElement>(s)!;
  const buttons = (s: string) => Array.from(dialog.querySelectorAll<HTMLButtonElement>(s + " button"));
  const graph = get("#graph"),
    cursor = get("#cursor"),
    dot = get("#point");
  const lengths = buttons(".lengths"),
    presets = buttons(".presets");
  const undo = dialog.querySelector<HTMLButtonElement>("#undo")!;
  function snapshot() {
    history.push(structuredClone(lanes));
    if (history.length > 48) history.shift();
  }
  function update() {
    const { lang, playing, choice, bpm, enabled } = app.status();
    open.querySelector("span")!.textContent = edit.curves[lang];
    open.classList.toggle("active", enabled && (lanes.time.enabled || lanes.level.enabled));
    if (!dialog.open) return;
    const current = lanes[lane];
    dialog.dataset.lane = lane;
    get("#curve-title").textContent = edit.curves[lang];
    get("#curve-play").textContent = (playing ? edit.stop : edit.play)[lang];
    get("#finish").textContent = edit.done[lang];
    for (const key of ["time", "level"] as const) {
      const tab = get("#" + key);
      tab.textContent = edit[key][lang];
      tab.setAttribute("aria-pressed", String(lane === key));
      tab.classList.toggle("active", lanes[key].enabled);
      tab.onclick = () => {
        lane = key;
        update();
      };
    }
    get("#power").textContent = (current.enabled ? edit.on : edit.off)[lang];
    get("#power").setAttribute("aria-pressed", String(current.enabled));
    get("#power").setAttribute("aria-label", edit[lane][lang]);
    get("#clear").textContent = edit.clear[lang];
    undo.textContent = edit.undo[lang];
    undo.disabled = !history.length;
    get("#curve-tip").textContent = edit.hint[lane][lang];
    get(".lengths").setAttribute("aria-label", edit.length[lang]);
    get(".lengths span").textContent = edit.bars[lang] + " · " + bpm;
    lengths.forEach((el, i) => el.setAttribute("aria-pressed", String(i === choice)));
    presets.forEach((el, i) => {
      el.textContent = edit.presets[lane][lang][i];
      el.setAttribute("aria-pressed", String(current.preset === i && current.enabled));
    });
    graph.setAttribute("aria-label", edit[lane][lang] + ". " + edit.keys[lang]);
    graph.classList.toggle("idle", !current.enabled);
    draw();
  }
  function draw() {
    const data = lanes[lane].data;
    const y = (n: number) => (lane === "time" ? n : 1 - n);
    const d = data.map((val, j) => (j ? "L" : "M") + (Math.ceil(j / 2) * 480) / steps + " " + y(val) * 180).join(" ");
    get("#line").setAttribute("d", d);
    get("#fill").setAttribute("d", d + " L480 180H0Z");
    const value = data[Math.min(2 * point, steps * 2 - 1)];
    dot.style.left = (point / steps) * 100 + "%";
    dot.style.top = y(value) * 100 + "%";
    graph.setAttribute("aria-valuenow", String(Math.round(value * 100)));
    graph.setAttribute("aria-valuetext", point + "/" + steps + " · " + Math.round(value * 100) + "%");
  }
  function commit(audition = true) {
    app.setCurves({ time: lanes.time.enabled ? lanes.time.data : undefined, level: lanes.level.enabled ? lanes.level.data : undefined });
    if (audition && !app.status().playing) void app.transport(true);
    update();
  }
  presets.forEach(
    (button, i) =>
      (button.onclick = () => {
        snapshot();
        lanes[lane] = { enabled: true, preset: i, data: patterns[lane][i].slice() };
        commit();
      }),
  );
  lengths.forEach((button, i) => (button.onclick = () => app.selectChoice(i)));
  get("#power").onclick = () => {
    snapshot();
    lanes[lane].enabled = !lanes[lane].enabled;
    commit(lanes[lane].enabled);
  };
  get("#clear").onclick = () => {
    snapshot();
    lanes[lane] = laneState(lane);
    commit(false);
  };
  undo.onclick = () => {
    Object.assign(lanes, history.pop());
    commit(false);
  };
  get("#curve-play").onclick = () => app.transport(!app.status().playing);
  get("#finish").onclick = () => dialog.close();
  function setPoint(index: number, value: number) {
    const target = lanes[lane];
    target.enabled = true;
    target.preset = -1;
    if (index > 0) target.data[2 * index - 1] = value;
    if (index < steps) target.data[2 * index] = value;
  }
  let last: number | undefined, pointer: number | undefined;
  function paint(e: PointerEvent) {
    if (pointer !== e.pointerId) return;
    const box = graph.getBoundingClientRect();
    const x = Math.round(steps * Math.min(1, Math.max(0, (e.clientX - box.left) / box.width)));
    const y = Math.min(1, Math.max(0, (e.clientY - box.top) / box.height));
    const value = lane === "time" ? y : 1 - y;
    // Interpolate crossed points even on a fast swipe.
    if (last !== undefined && point !== x) {
      const dir = Math.sign(x - point);
      for (let i = point + dir; i !== x; i += dir) setPoint(i, last + ((value - last) * (i - point)) / (x - point));
    }
    setPoint(x, value);
    point = x;
    last = value;
    commit();
  }
  graph.onpointerdown = (e) => {
    if (e.button !== 0 || pointer !== undefined) return;
    pointer = e.pointerId;
    graph.setPointerCapture(pointer);
    snapshot();
    paint(e);
  };
  graph.onpointermove = paint;
  graph.onlostpointercapture = () => {
    pointer = last = undefined;
  };
  graph.onkeydown = (e) => {
    if (!e.key.startsWith("Arrow")) return;
    e.preventDefault();
    if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
      point = Math.max(0, Math.min(steps, point + (e.key === "ArrowLeft" ? -1 : 1)));
      draw();
    } else {
      if (!e.repeat) snapshot();
      const value = lanes[lane].data[Math.min(2 * point, steps * 2 - 1)];
      const delta = (e.key === "ArrowUp" ? 1 : -1) * (lane === "time" ? -0.025 : 0.025);
      setPoint(point, Math.max(0, Math.min(1, value + delta)));
      commit();
    }
  };
  function tick() {
    if (!dialog.open) return;
    const { playing, bpm, choice } = app.status();
    if (app.host) {
      const clock = app.host.clock();
      cursor.hidden = clock?.pos === undefined;
      cursor.style.left = Number(clock?.pos ?? 0) * 100 + "%";
      get(".lengths span").textContent = edit.bars[app.status().lang] + " · " + Math.round(Number(clock?.bpm ?? bpm));
      requestAnimationFrame(tick);
      return;
    }
    cursor.hidden = !playing;
    if (playing) cursor.style.left = (((app.elapsed() * bpm) / (60 * 2 ** choice)) % 1) * 100 + "%";
    requestAnimationFrame(tick);
  }
  open.onclick = () => {
    dialog.showModal();
    update();
    tick();
  };
  function restore() {
    if (app.host) {
      for (const key of ["time", "level"] as const) {
        const data = app.host.data[key].value?.samples;
        if (!data) continue;
        lanes[key] = {
          data: Array.from(data),
          enabled: !!app.getCurves()[key],
          preset: patterns[key].findIndex((set) => set.every((v, i) => Math.abs(v - data[i]) < 1e-6)),
        };
      }
    }
    update();
  }
  app.host?.data.time.subscribe(restore);
  app.host?.data.level.subscribe(restore);
  app.onDisplay(restore);
}
