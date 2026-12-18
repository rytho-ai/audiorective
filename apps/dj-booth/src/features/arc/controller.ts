import type { Mount } from "../../core/features";
import type { DeckCtl } from "../../state/deckctl";
import angleImage from "./angle.webp";
import topImage from "./top.webp";
import "./controller.css";

type Draw = () => void;
type Change = (v: number) => void;
type Hit = { b: HTMLButtonElement; x: number; y: number; z: number; w: number; h: number };
type Drag = (event: PointerEvent, button: HTMLButtonElement) => void;

export const mount: Mount = (root, app) => {
  root.classList.add("arc");
  root.innerHTML = `
<div id="stage">
<img alt="" draggable="false">
<canvas></canvas><div id="hotspots"></div>
<output hidden></output>
</div>
<div id="focus"><button data-x="-390">Deck A</button><button data-x="0">Mixer</button><button data-x="390">Deck B</button></div>
<footer><div id="lesson"><b></b><span role="status"></span><button aria-label="Hide guide">×</button></div>
<button id="angle">Top view</button><button id="help">How to play</button></footer>`;
  const $ = (s: string) => root.querySelector<HTMLElement>(s)!;
  const all = (s: string) => Array.from(root.querySelectorAll<HTMLButtonElement>(s));
  const stage = $("#stage"),
    plate = root.querySelector("img")!,
    lcd = root.querySelector("canvas")!,
    g = lcd.getContext("2d")!;
  const hits: Hit[] = [],
    controls: Draw[] = [],
    overlays: Draw[] = [],
    release = new Set<Draw>();
  let project: { w: number; h: number; s: number; angle: number; x: number; center: number; ratio: number };
  let focus = -390,
    topView = false,
    lesson = 0,
    lastLesson = -1,
    timeout: number | undefined,
    xfMoved = false,
    zoom = 1,
    mode = [0, 0];
  const PI = Math.PI,
    colors = ["#53d7ff", "#ff9b40"],
    sides = ["A", "B"];
  const clamp = (x: number, min: number, max: number) => Math.max(min, Math.min(max, x));
  function text(g: CanvasRenderingContext2D, label: string, x: number, z: number, size = 11, color = "#ddd", align: CanvasTextAlign = "center") {
    g.fillStyle = color;
    g.font = "bold " + size + "px Arial";
    g.textAlign = align;
    g.textBaseline = "middle";
    g.fillText(label, x, z);
  }
  const small = matchMedia("(max-width:700px) and (orientation:portrait)");
  function tip(msg: string) {
    const o = $("output");
    o.hidden = false;
    o.textContent = msg;
    clearTimeout(timeout);
    timeout = setTimeout(() => (o.hidden = true), 1200);
  }
  function wake() {
    if (app.ctx.state !== "running") void app.engine.core.resume();
  }
  function hit(id: string, x: number, y: number, z: number, w: number, h: number, style: string, fn: Drag, round = false) {
    const b = document.createElement("button");
    b.setAttribute("aria-label", id);
    b.title = id;
    b.style.cursor = style;
    if (round) {
      b.style.borderRadius = "50%";
      b.classList.add("round");
    }
    $("#hotspots").append(b);
    hits.push({ b, x, y, z, w, h });
    if (style === "pointer")
      b.onclick = (e) => {
        wake();
        fn(e, b);
      };
    else
      b.onpointerdown = (e) => {
        if (e.button !== 0) return;
        e.preventDefault();
        b.setPointerCapture(e.pointerId);
        wake();
        fn(e, b);
      };
    return b;
  }
  function resize() {
    const w = stage.clientWidth,
      h = stage.clientHeight;
    if (!w || !h) return;
    lastLesson = -1;
    const x = small.matches ? focus : 0,
      angle = topView || small.matches ? 0.025 : 0.315;
    const width = Math.max(small.matches ? (Math.abs(x) ? 446 : 450) : 1255, ((small.matches ? (x ? 620 : 708) : topView ? 734 : 716) * w) / h);

    const center = small.matches && x ? 40 : 0,
      s = w / width,
      ratio = Math.min(devicePixelRatio, 1.75);
    // Both images use the same 1280 × 740 world coordinates. Project each raised control onto its face.
    plate.src = small.matches || topView ? topImage : angleImage;
    Object.assign(plate.style, {
      width: 1280 * s + "px",
      height: 740 * s + "px",
      left: w / 2 - (640 + x) * s + "px",
      top: h / 2 - (370 + center * Math.cos(angle)) * s + "px",
    });
    for (const t of hits) {
      const left = w / 2 + (t.x - x) * s,
        top = h / 2 + ((t.z - center) * Math.cos(angle) - t.y * Math.sin(angle)) * s;
      t.b.hidden = left < 0 || left > w || top < 0 || top > h;
      Object.assign(t.b.style, {
        left: left + "px",
        top: top + "px",
        width: (t.w * w) / width + "px",
        height: t.h * s * Math.cos(angle) + "px",
      });
    }
    all("#focus button").forEach((b) => b.setAttribute("aria-pressed", String(Number(b.dataset.x) === focus)));

    project = { w, h, x, center, angle, s, ratio };
    lcd.width = Math.round(w * ratio);
    lcd.height = Math.round(h * ratio);
  }
  function fader(
    id: string,
    x: number,
    z: number,
    span: number,
    vertical: boolean,
    get: () => number,
    set: Change,
    label: () => string,
    home: number,
  ) {
    const adjust = (v: number) => {
      v = clamp(v, 0, 1);
      set(v);
      tip(id + "   " + label());
    };
    const node = hit(id, x, 17, z, vertical ? 43 : span + 20, vertical ? span + 18 : 34, vertical ? "ns-resize" : "ew-resize", (e, b) => {
      const r = b.getBoundingClientRect(),
        v = get();
      b.onpointermove = (m) => adjust(v + ((vertical ? (m.clientY - e.clientY) / r.height : (m.clientX - e.clientX) / r.width) * (span + 18)) / span);
      b.onlostpointercapture = () => (b.onpointermove = null);
    });
    node.ondblclick = () => adjust(home);
    node.onkeydown = (e) => {
      if (e.key.startsWith("Arrow")) {
        e.preventDefault();
        adjust(get() + (["ArrowRight", "ArrowDown"].includes(e.key) ? 0.02 : -0.02));
      }
    };

    overlays.push(() =>
      layer(17, () => {
        const pos = span * (get() - 0.5);
        g.save();
        g.translate(x + (vertical ? 0 : pos), z + (vertical ? pos : 0));
        if (!vertical) g.rotate(Math.PI / 2);
        rect(0, 2, 41, 22, 3, "#090a0c");
        const grad = g.createLinearGradient(0, -10, 0, 10);
        grad.addColorStop(0, "#777a80");
        grad.addColorStop(0.15, "#404247");
        grad.addColorStop(1, "#191b20");
        rect(0, 0, 39, 19, 2, grad);
        rect(0, 0, 37, 2, 0, "#ececea");
        g.restore();
      }),
    );
    controls.push(() => set(home));
  }
  const playing = (c: DeckCtl) => c.deck.cells.playing.value;
  const setMix = (v: number) => {
    app.commands.run("xfader.set", "down", { position: v });
  };
  const clock = (t: number) => String(Math.floor(t / 60)).padStart(2, "0") + ":" + String(Math.floor(t % 60)).padStart(2, "0");
  const modes = ["HOT CUE", "LOOP", "JUMP", "PITCH"],
    padColors = ["#278cff", "#ffad22", "#3fe6b8", "#c684ff"];
  const labelColor = "#e3e4e6",
    orange = "#ff9d37",
    lime = "#c4ed57",
    blue = "#43acff";

  function layer(y: number, draw: Draw) {
    const { w, h, s, angle, x, center, ratio } = project;
    g.setTransform(
      s * ratio,
      0,
      0,
      s * ratio * Math.cos(angle),
      ratio * (w / 2 - s * x),
      ratio * (h / 2 - s * (y * Math.sin(angle) + center * Math.cos(angle))),
    );
    draw();
  }
  function rect(x: number, z: number, w: number, h: number, r: number, fill: string | CanvasGradient) {
    g.fillStyle = fill;
    g.beginPath();
    g.roundRect(x - w / 2, z - h / 2, w, h, r);
    g.fill();
  }
  function illuminate(x: number, z: number, w: number, h: number, color: string, alpha = 0.82) {
    g.save();
    g.globalAlpha = alpha;
    g.shadowColor = color;
    g.shadowBlur = 16;
    rect(x, z, w, h, Math.min(3, h / 2), color);
    g.restore();
  }
  function press(
    id: string,
    x: number,
    z: number,
    w: number,
    h: number,
    title: string | (() => string),
    action: Draw,
    lit = () => false,
    color = "#c5ed67",
    height = 0,
  ) {
    const b = hit(id, x, height + 10, z, w + 2, h + 3, "pointer", action);
    overlays.push(() =>
      layer(height + 9.5, () => {
        const on = lit();
        if (on) illuminate(x, z, w - 2, h - 2, color, 0.88);
        else {
          rect(x, z, w - 1, h - 2, 3, "#212327");
          rect(x, z - h / 2 + 1, w - 5, 1, 0.4, "#73777a");
        }
        text(g, typeof title === "function" ? title() : title, x, z, Math.min(11, h * 0.5), on ? "#0d1117" : labelColor);
      }),
    );
    return b;
  }
  function ringKey(id: string, x: number, z: number, r: number, title: string, action: Draw, lit: () => boolean, color: string) {
    hit(id, x, 11, z, r * 2 + 4, r * 2 + 4, "pointer", action, true);
    overlays.push(() =>
      layer(11, () => {
        const on = lit();
        g.save();
        g.beginPath();
        g.arc(x, z, r - 2, 0, 2 * PI);
        g.lineWidth = on ? 3 : 1.5;
        g.strokeStyle = color;
        if (on) {
          g.shadowColor = color;
          g.shadowBlur = 12;
        }
        g.stroke();
        g.restore();
        {
          g.beginPath();
          g.arc(x, z, r - 4, 0, 2 * PI);
          g.fillStyle = on ? color : r < 18 ? "#191b20" : "#36383d";
          g.fill();
        }
        text(g, title, x, z, r < 18 ? 10 : 15, on ? "#151515" : r < 18 ? color : "#fff");
      }),
    );
  }
  function jog(x: number, z: number, i: number, ctl: () => DeckCtl) {
    const side = sides[i];
    overlays.push(() =>
      layer(34, () => {
        const t = ctl().deck.positionAt(),
          a = (t * 2 * PI) / 1.8;
        g.save();
        g.translate(x, z);
        for (const [r, c] of [
          [53, "#16171a"],
          [50, "#05070b"],
          [30, "#27292f"],
          [29, "#090b0f"],
        ] as const) {
          g.fillStyle = c;
          g.beginPath();
          g.arc(0, 0, r, 0, 2 * PI);
          g.fill();
        }
        for (let j = 0; j < 60; j++) {
          g.rotate(PI / 30);
          g.fillStyle = j === Math.floor((t * 60) / 1.8) % 60 ? "white" : j % 5 ? "#525862" : "#d7dee5";
          g.fillRect(-1, -45, 2, j % 5 ? 7 : 11);
        }
        g.rotate(a);
        illuminate(0, -39, 6, 16, colors[i]);
        g.rotate(-a);
        text(g, side, 0, -7, 18, colors[i]);
        text(g, clock(t), 0, 10, 11);
        g.restore();
      }),
    );
    const btn = hit(
      side + " scratch",
      x,
      33,
      z,
      254,
      254,
      "grab",
      (e, b) => {
        const d = ctl().deck;
        if (!d.cells.stretchReady.value) return tip("Scratch is loading");
        const rect = b.getBoundingClientRect(),
          angle = (ev: PointerEvent) => Math.atan2((ev.clientY - rect.top) / rect.height - 0.5, (ev.clientX - rect.left) / rect.width - 0.5);
        let prev = angle(e),
          at = e.timeStamp,
          timer: number | undefined;
        d.scrub(0);
        b.style.cursor = "grabbing";
        b.onpointermove = (m) => {
          const now = m.timeStamp,
            next = angle(m),
            delta = next - prev;
          prev = next;
          // One revolution moves 1.8 seconds of audio. Use event time even when moves arrive in batches.
          const rate = clamp((Math.atan2(Math.sin(delta), Math.cos(delta)) * (1800 / (2 * PI))) / Math.max(8, now - at), -3.5, 3.5);
          at = now;
          d.scrub(rate);
          clearTimeout(timer);
          timer = setTimeout(() => d.scrub(0), 70);
        };
        const finish = () => {
          release.delete(finish);
          b.onlostpointercapture = null;
          b.style.cursor = "grab";
          clearTimeout(timer);
          b.onpointermove = null;
          d.scrub(null);
        };
        release.add(finish);
        b.onlostpointercapture = finish;
      },
      true,
    );
    btn.onkeydown = (e) => {
      if (e.key === "ArrowRight" || e.key === "ArrowLeft") ctl().beatJump(e.key === "ArrowRight" ? 1 : -1);
    };
  }
  function knob(id: string, x: number, z: number, get: () => number, set: Change, home = 0, format = () => Math.round(get() * 100) + "%") {
    const change = (v: number) => {
      set(clamp(v, -1, 1));
      tip(id + " · " + format());
    };
    const b = hit(
      id,
      x,
      19,
      z,
      42,
      44,
      "ns-resize",
      (e, b) => {
        const start = get();
        b.onpointermove = (m) => change(start + (e.clientY - m.clientY) / 85);
        b.onlostpointercapture = () => (b.onpointermove = null);
      },
      true,
    );
    b.ondblclick = () => change(home);
    b.onkeydown = (e) => {
      if (e.key.startsWith("Arrow")) {
        e.preventDefault();
        change(get() + (["ArrowRight", "ArrowUp"].includes(e.key) ? 0.05 : -0.05));
      }
    };

    overlays.push(() =>
      layer(25, () => {
        g.save();
        g.translate(x, z);
        g.rotate(2.36 * get());
        rect(0, -9, 2, 10, 0.4, "#efeee7");
        g.restore();
      }),
    );
    controls.push(() => set(home));
  }
  function deck(i: number, x: number) {
    const c = () => app.decks[i],
      p = (s: string) => sides[i] + " " + s;
    const run = (name: string, args?: Record<string, number>) => app.commands.run("deck." + sides[i] + "." + name, "down", args);
    jog(x, 60, i, c);
    const trim = () => c().strip.params.trimDb;
    knob(
      p("trim"),
      x + 151,
      -192,
      () => trim().value / 12,
      (v) => (trim().value = v * 12),
      0,
      () => trim().value.toFixed(1) + " dB",
    );
    for (const d of [-1, 1]) {
      press(p("key " + d), x + 76 + d * 21, -192, 36, 25, d < 0 ? "−" : "+", () => run(d < 0 ? "keyshift.down" : "keyshift.up"));
      press(p("jump " + d), x - 167, 76 + d * 20, 44, 27, d < 0 ? "−4" : "+4", () => run("jump", { beats: 4 * d }));
      press(p("loop scale " + d), x + 87 + d * 23, -83, 40, 23, d < 0 ? "½" : "×2", () => run(d < 0 ? "loop.half" : "loop.double"));
    }
    const looping = () => !!c().deck.cells.loop.value;
    ringKey(
      p("loop in"),
      x - 162,
      -83,
      15,
      "IN",
      () => run("loop.in"),
      () => c().loopIn.value != null,
      orange,
    );
    ringKey(p("loop out"), x - 119, -83, 15, "OUT", () => run("loop.out"), looping, orange);
    press(
      p("loop"),
      x - 51,
      -83,
      54,
      23,
      () => (looping() ? String(c().loopBeats.value ?? "ON") : "4 BEAT"),
      () => (looping() ? run("loop.exit") : run("loop.4")),
      looping,
      orange,
    );
    press(p("exit"), x + 8, -83, 47, 23, "EXIT", () => run("loop.exit"));
    press(
      p("quantize"),
      x + 166,
      -83,
      44,
      23,
      "Q",
      () => run("quantize"),
      () => c().quantize.value,
      orange,
    );
    press(
      p("key lock"),
      x - 167,
      -11,
      45,
      24,
      "MT",
      () => {
        run("keylock");
        tip("Master tempo " + (c().keylock.value ? "on" : "off"));
      },
      () => c().keylock.value,
      blue,
    );
    press(
      p("sync"),
      x + 168,
      -12,
      48,
      23,
      "SYNC",
      () => run("sync"),
      () => c().sync.value,
    );
    press(p("reset tempo"), x + 168, 20, 46, 20, "±0", () => run("tempo.reset"));
    ringKey(
      p("cue"),
      x - 165,
      208,
      25,
      "CUE",
      () => {
        c().deck.pause();
        run("loop.exit");
        c().deck.seek(c().cuePoint.value);
      },
      () => !playing(c()),
      orange,
    );
    ringKey(
      p("play"),
      x - 165,
      288,
      25,
      "▶ Ⅱ",
      () => {
        if (!c().track.value || c().loading.value) return tip("Load a track in Library");
        if (!app.decks.some(playing) && app.engine.xf.pos === (i ? 0 : 1)) setMix(i);
        run("play");
      },
      () => playing(c()),
      "#76f79e",
    );
    fader(
      p("tempo"),
      x + 168,
      179,
      211,
      true,
      () => 0.5 + c().fader.value / 2,
      (v) => c().setFader(2 * v - 1),
      () => c().effectiveBpm?.toFixed(1) + " BPM",
      0.5,
    );
    modes.forEach((name, j) => {
      const px = x - 90 + j * 60;
      press(
        p(name),
        px,
        235,
        54,
        18,
        name,
        () => {
          mode[i] = j;
          tip(["Tap to set or jump · Right-click to clear", "Tap a loop length · Tap again to exit", "Jump by beats", "Shift pitch in semitones"][j]);
        },
        () => mode[i] === j,
        lime,
      );
      const value = () => [j + 1, 2 ** j, [-16, -4, 4, 16][j], [-3, -1, 0, 3][j]][mode[i]];
      const b = hit(p("pad " + (j + 1)), px, 12, 284, 55, 39, "pointer", () => {
        const v = value();
        if (mode[i] === 0) {
          run("hotcue." + (j + 1));
          tip("Cue " + v + " · " + clock(c().hotcues.value[j] ?? 0));
        }
        if (mode[i] === 1) run("loop." + v);
        if (mode[i] === 2) run("jump", { beats: v });
        if (mode[i] === 3) run("keyshift", { semitones: v });
      });
      b.oncontextmenu = (e) => {
        e.preventDefault();
        if (mode[i] === 0) run("hotcue.delete." + (j + 1));
      };
      overlays.push(() =>
        layer(12, () => {
          const active = [c().hotcues.value[j] != null, c().loopBeats.value === value(), false, c().keyShift.value === value()][mode[i]];
          illuminate(px, 284, 50, 32, padColors[mode[i]], active ? 1 : 0.65);
          rect(px, 274, 46, 10, 2, "#ffffff23");
          text(g, String(value()), px, 284, 14, active ? "#101419" : "white");
        }),
      );
    });
    overlays.push(() =>
      layer(1, () => {
        const sx = x - 57;
        rect(sx, -190, 196, 53, 4, "#07090d");
        g.save();
        g.beginPath();
        g.rect(sx - 93, -214, 186, 46);
        g.clip();
        text(g, c().track.value?.title || "Load in Library", sx - 89, -199, 15, "white", "left");
        text(
          g,
          (c().effectiveBpm || 0).toFixed(1) + " BPM    " + clock(c().deck.positionAt()) + "    KEY " + c().keyShift.value,
          sx - 89,
          -180,
          11,
          colors[i],
          "left",
        );
        g.restore();
      }),
    );
  }
  deck(0, -390);
  deck(1, 390);
  const fx = () => app.engine.fx.state;
  function updateFx(values: Partial<ReturnType<typeof fx>>) {
    Object.assign(fx(), values);
    app.refreshFx();
  }
  for (let i = 0; i < 2; i++) {
    const x = i ? 75 : -75,
      c = () => app.decks[i],
      gain = () => c().strip.channel.params.gain;
    (["high", "mid", "low", "color"] as const).forEach((band, j) => {
      const p = () => c().strip.params[band],
        scale = (v: number) => (j === 3 ? 1 : v > 0 ? 6 : 26);
      knob(
        sides[i] + " " + band,
        x,
        -66 + j * 55,
        () => p().value / scale(p().value),
        (v) => (p().value = v * scale(v)),
        0,
        () => (j === 3 ? Math.round(p().value * 100) + "%" : p().value.toFixed(1) + " dB"),
      );
    });
    fader(
      sides[i] + " volume",
      x,
      202,
      106,
      true,
      () => 1 - 0.85 * Math.sqrt(gain().value),
      (v) => (gain().value = ((1 - v) / 0.85) ** 2),
      () => Math.round(gain().value * 100) + "%",
      0.15,
    );
    press(
      "Cut to " + sides[i],
      -143,
      130 + 34 * i,
      45,
      22,
      sides[i],
      () => setMix(i),
      () => app.engine.xf.pos === i,
      colors[i],
    );
    overlays.push(() =>
      layer(1, () => {
        const db = c().strip.channel.cells.level.value;
        for (let j = 0; j < 20; j++) {
          const col = j < 14 ? "#8ef56a" : j < 18 ? "#f3bf42" : "#ff533e";
          rect(i ? 12 : -12, 246 - 6 * j, 13, 4, 1, db > -48 + j * 2.7 ? col : "#292c26");
        }
      }),
    );
  }
  fader(
    "Crossfader",
    0,
    301,
    176,
    false,
    () => app.engine.xf.pos,
    setMix,
    () => Math.round(app.engine.xf.pos * 100) + "% B",
    0,
  );
  const master = () => app.engine.master.params.gain;
  knob(
    "Master",
    0,
    -61,
    () => master().value * 2 - 1,
    (v) => (master().value = (v + 1) / 2),
    0.6,
    () => Math.round(master().value * 100) + "%",
  );
  knob(
    "FX level",
    143,
    149,
    () => fx().wet * 2 - 1,
    (v) => updateFx({ wet: (v + 1) / 2 }),
    0,
    () => Math.round(fx().wet * 100) + "%",
  );
  (["echo", "reverb", "sweep"] as const).forEach((kind, j) => {
    const z = -58 + j * 38,
      target = (["A", "B", "M"] as const)[j];
    press(
      kind,
      143,
      z,
      54,
      23,
      kind.toUpperCase(),
      () => updateFx({ kind, on: true }),
      () => fx().kind === kind && fx().on,
      orange,
    );
    press(
      "Route " + target,
      -143,
      z,
      54,
      23,
      ["A", "B", "MAIN"][j],
      () => updateFx({ target: new Set([target]) }),
      () => fx().target.has(target),
      blue,
    );
  });
  press(
    "FX beats",
    143,
    75,
    48,
    24,
    () => String(fx().beats),
    () => updateFx({ beats: fx().beats >= 4 ? 0.25 : fx().beats * 2 }),
  );
  ringKey(
    "FX power",
    143,
    234,
    19,
    "FX",
    () => updateFx({ on: !fx().on }),
    () => fx().on,
    orange,
  );
  press("Reset mix", -143, 229, 48, 26, "RESET", () => {
    for (const c of app.decks) {
      c.deck.pause();
      c.loopExit();
      if (c.sync.value) app.syncPress(c);
      c.deck.seek(0);
      c.setKeyShift(0);
      c.quantize.value = true;
      c.keylock.value = true;
    }
    mode = [0, 0];
    zoom = 1;
    xfMoved = false;
    controls.forEach((fn) => fn());
    updateFx({ on: false, kind: "echo", beats: 1, target: new Set(["M"]) });
    tip("Mix reset · Cues kept");
  });
  overlays.push(() =>
    layer(1, () => {
      rect(0, 39, 73, 98, 4, "#07090c");
      text(g, Math.round((1 - app.engine.xf.pos) * 100) + " / " + Math.round(app.engine.xf.pos * 100), 0, 5, 13);
      text(g, fx().kind.toUpperCase(), 0, 30, 12, fx().on ? orange : "#78797f");
      text(g, fx().on ? "ON" : "OFF", 0, 48, 10);
      text(g, "VU", 0, 74, 10, "#969aa0");
    }),
  );
  for (const d of [-1, 1])
    press(
      "Zoom " + d,
      -192,
      -221 - d * 24,
      39,
      29,
      d > 0 ? "+" : "−",
      () => (zoom = clamp(zoom * 2 ** d, 0.25, 4)),
      () => false,
      blue,
      30,
    );
  press(
    "Open library",
    192,
    -245,
    42,
    26,
    "LOAD",
    () => (app.route.value = "library"),
    () => false,
    blue,
    30,
  );
  press(
    "Guide",
    192,
    -197,
    42,
    26,
    "HELP",
    () => help($("#lesson").hidden),
    () => false,
    blue,
    30,
  );
  overlays.push(() =>
    layer(30, () => {
      text(g, "A U D I O R E C T I V E", 0, -312, 12, "#f9fafc");
      text(g, "ZOOM", -192, -275, 10);
      rect(0, -221, 331, 158, 4, "#04060a");
      app.decks.forEach((c, i) => {
        const t = c.deck.positionAt(),
          p = c.peaks?.fine,
          s = (324 * zoom) / (6 * c.tempo),
          y = -258 + i * 76,
          mid = y + 9;
        text(g, sides[i] + "   " + (c.track.value?.title || "Empty").slice(0, 20), -156, y - 25, 13, colors[i], "left");
        text(g, (c.effectiveBpm || 0).toFixed(1) + " BPM     " + clock(t), 155, y - 25, 12, "#ffffff", "right");
        g.save();
        g.beginPath();
        g.rect(-162, y - 15, 324, 49);
        g.clip();
        rect(0, mid, 324, 49, 0, "#101620");
        if (c.grid && c.grid.period > 0) {
          const step = c.grid.period;
          for (let j = Math.floor((t - 92 / s - c.grid.t0) / step); j < (t + 232 / s - c.grid.t0) / step; j++) {
            const bx = -70 + (c.grid.t0 + j * step - t) * s;
            rect(bx, mid, 1, 48, 0, j % 4 ? "#344152" : "#8092a4");
          }
        }
        const loop = c.deck.cells.loop.value;
        if (loop) {
          g.fillStyle = "#ffcd4244";
          g.fillRect(-70 + (loop.start - t) * s, y - 15, (loop.end - loop.start) * s, 49);
        }
        if (p) {
          const rate = p.sampleRate / p.framesPerPeak;
          for (let x = -162; x < 162; x++) {
            const k = Math.floor((t + (x + 70) / s) * rate);
            let a = 0;
            for (let n = Math.max(0, k); n < Math.min(k + rate / s, p.max.length); n++) a = Math.max(a, p.max[n] - p.min[n]);
            const h = Math.min(23, Math.sqrt(a) * 16);
            g.fillStyle = colors[i];
            g.fillRect(x, mid - h, 1, 2 * h);
            g.fillStyle = "#ffffff70";
            g.fillRect(x, mid - h * 0.3, 1, h * 0.6);
          }
        }
        rect(-70, mid, 2, 49, 0, "#fff");
        g.restore();
      });
    }),
  );
  function guide() {
    if ($("#lesson").hidden) return;
    const [a, b] = app.decks;
    if (playing(a) && playing(b) && app.engine.xf.pos > 0.6) xfMoved = true;
    lesson =
      b.sync.value && b.tempoClamped.value
        ? 7
        : !a.track.value || !b.track.value
          ? 6
          : !playing(a) && !playing(b)
            ? 0
            : !playing(a)
              ? 5
              : !b.sync.value
                ? 1
                : !playing(b)
                  ? 2
                  : !xfMoved
                    ? 3
                    : 4;
    if (lesson === lastLesson) return;
    lastLesson = lesson;
    const [target, txt] = [
      ["A play", "Press ▶ on A to start the first record. Press again to pause."],
      ["B sync", "Press SYNC on B to match A’s tempo. MT keeps the pitch steady."],
      ["B play", "Start B. Watch the two waveforms move in time."],
      ["Crossfader", "Slide the crossfader toward B to bring in the second record."],
      ["B scratch", "Drag a wheel to scratch. Try a blue pad to save a cue, then tap again to jump back."],
      ["A play", "Play A to mix back in. Move the crossfader to the left."],
      ["", "Open Library to load a track on each deck."],
      ["A tempo", "B is at its speed limit. Move A’s TEMPO fader back toward the centre."],
    ][lesson];
    $("#lesson b").textContent = lesson < 4 ? "0" + (lesson + 1) + " / 04" : "MIX TIP";
    const tab = target.startsWith("A ") ? -390 : target.startsWith("B ") ? 390 : 0;
    const outside = target && small.matches && tab !== focus;
    const choice = all("#focus button").find((b) => Number(b.dataset.x) === tab);
    all("#focus button").forEach((b) => b.toggleAttribute("data-hint", !!outside && b === choice));
    $("#lesson span").textContent = outside ? "Select " + choice?.textContent + ". " + txt : txt;
    hits.forEach(({ b }) => b.toggleAttribute("data-hint", b.title === target));
  }
  function help(show: boolean) {
    $("#lesson").hidden = !show;
    $("#help").setAttribute("aria-expanded", String(show));
    lastLesson = -1;
    if (!show) all("[data-hint]").forEach((b) => b.removeAttribute("data-hint"));
  }
  $("#help").onclick = () => help($("#lesson").hidden);
  $("#lesson button").onclick = () => help(false);
  $("#angle").onclick = () => {
    topView = !topView;
    $("#angle").textContent = topView ? "Angle view" : "Top view";
    resize();
  };
  all("#focus button").forEach(
    (b) =>
      (b.onclick = () => {
        focus = Number(b.dataset.x);
        resize();
      }),
  );

  const observer = new ResizeObserver(resize);
  observer.observe(stage);
  help(true);
  resize();
  const off = app.onFrame(() => {
    if (!project) return;
    g.resetTransform();
    g.clearRect(0, 0, lcd.width, lcd.height);
    for (const draw of overlays) draw();
    guide();
  });
  return () => {
    off();
    observer.disconnect();
    clearTimeout(timeout);
    for (const finish of release) finish();
  };
};
