import {
  sin,
  clamp,
  round,
  min,
  abs,
  sqrt,
  floor,
  max,
  cos,
  source,
  nocturne,
  $,
  play,
  playing,
  stage,
  buffer,
  seq,
  ac,
  session,
  rev,
  button,
  T,
  bg,
  rect,
  line,
  dot,
  grad,
  c,
  PI,
  path,
  local,
  poly,
  glow,
  hypot,
  oval,
  info,
  mount,
  slide,
  hz,
  tone,
  random,
  txt,
} from "./stage.js";
import { textile, brass, engraving, workshopPaper, workshopTools } from "./paper.js";
import { registerWorklet, encodeWavBytes } from "@audiorective/core";
import { Clock } from "@audiorective/clock";
import platterUrl from "./platter.js?worker&url";
// Analyse the unprocessed source once. Looking up a groove works at any
// platter speed and makes a reversed phrase retrace the same musical events.
function loomScore(samples, sr) {
  const hop = Math.round(sr * 0.02),
    count = Math.ceil(samples.length / hop);
  const bass = new Float32Array(count),
    air = new Float32Array(count),
    energy = new Float32Array(count);
  const low = 1 - Math.exp((-2 * Math.PI * 190) / sr),
    high = 1 - Math.exp((-2 * Math.PI * 3200) / sr);
  let l = 0,
    ll = 0,
    b = 0,
    bb = 0,
    total = 0;
  for (let i = 0; i < count; i++) {
    let lo = 0,
      hi = 0,
      power = 0;
    const end = Math.min(samples.length, (i + 1) * hop);
    for (let j = i * hop; j < end; j++) {
      const x = samples[j];
      l += low * (x - l);
      ll += low * (l - ll);
      b += high * (x - b);
      bb += high * (x - b - bb);
      lo += ll * ll;
      hi += (x - b - bb) ** 2;
      power += x * x;
    }
    bass[i] = Math.sqrt(lo / hop);
    air[i] = Math.sqrt(hi / hop);
    energy[i] = Math.sqrt(power / hop);
    total += power;
  }
  const rms = Math.max(0.0001, Math.sqrt(total / samples.length));
  const hits = [];
  let mean = 0,
    prior = 0;
  for (let i = 0; i < count; i++) {
    const level = energy[i] + bass[i] * 0.7 + air[i] * 1.5;
    if (level > rms * 0.26 && level > mean * 1.42 && level - prior > rms * 0.12 && i - (hits.at(-1) ?? -100) >= 8) hits.push(i);
    prior = level;
    mean += 0.14 * (level - mean);
  }
  // Isolated attacks get an accent but do not impose a tempo on sustained sound.
  const score = [];
  let n = -1,
    body = 0,
    detail = 0;
  for (let i = 0; i < count; i++) {
    if (hits[n + 1] === i) n++;
    const age = n < 0 ? Infinity : i - hits[n],
      gap = hits[n + 1] - hits[n];
    const period = gap <= 60 ? gap : n > 0 ? hits[n] - hits[n - 1] : Infinity;
    const scale = energy[i] + rms * 0.45;
    body += 0.18 * (Math.min(1, (1.65 * bass[i]) / scale) - body);
    detail += 0.42 * (Math.min(1, (3.6 * air[i]) / scale) - detail);
    score.push({ bass: body, treble: detail, accent: Math.exp(-age / 2.1), interval: period <= 60 && age <= period ? (period * hop) / sr : 0 });
  }
  return (position) => score[Math.floor((((position % samples.length) + samples.length) % samples.length) / hop)];
}

// Knit a Fair Isle strip from the transport history. The worklet reports
// distance travelled even when the stylus runs backwards.
function knitStrip() {
  const cols = 72,
    cell = 8,
    course = 0.92;
  const yarns = [
    ["#371935", "#9c3042", "#f86749", "#ffbc74", "#ffefd1", "#2a797a"],
    ["#10273d", "#126071", "#40bea9", "#b8e7c8", "#fff4d7", "#e37355"],
    ["#392337", "#963e29", "#ed9829", "#ffd674", "#fff4de", "#467885"],
    ["#271e47", "#623e8d", "#a577cf", "#f5a4ba", "#ffebd6", "#429999"],
  ];
  // Cache lit, twisted pairs of yarn at print resolution.
  const tiles = new Map();
  function stitch(color, reverse, needle = 0) {
    const key = color + reverse + needle;
    if (tiles.has(key)) return tiles.get(key);
    const tile = document.createElement("canvas");
    tile.width = 36;
    tile.height = 44;
    const g = tile.getContext("2d");
    if (reverse) {
      g.translate(0, 44);
      g.scale(1, -1);
    }
    g.lineCap = "round";
    for (const side of [-1, 1]) {
      g.save();
      g.translate(18, 0);
      g.scale(side, 1);
      if (needle === 1) {
        // Wide, twisted roving with stray fibres along the edge.
        for (let f = 0; f < 25; f++) {
          const j = f * 1.6;
          g.strokeStyle = f % 3 ? color : "#efc99283";
          g.lineWidth = 1.6;
          g.beginPath();
          g.moveTo(2, j + 2);
          g.quadraticCurveTo(13, j - 5, 18, j + 3 * sin(f * 12));
          g.stroke();
        }
      }
      for (const [d, w, col] of [
        [1, 18, "#0f0613aa"],
        [0, 15, color],
        [4, 6, "#11041652"],
        [-2, 6, "#fff5dc4b"],
        [-3, 2, "#fff5d951"],
      ]) {
        if (d < 0) g.globalAlpha = [1, 0.22, 0.86, 1, 0.14][needle];
        g.strokeStyle = col;
        g.lineWidth = w * [1, 1.23, 0.8, 0.56, 1.06][needle];
        g.beginPath();
        if (needle === 2) {
          g.moveTo(1 + d, 37);
          g.lineTo(13 + d, 7);
          g.stroke();
          continue;
        }
        if (needle === 3) {
          g.moveTo(d, 39);
          g.quadraticCurveTo(27 + d, 20, d, 5);
          g.stroke();
          continue;
        }
        if (needle === 4) {
          g.moveTo(6 + d, 31);
          g.lineTo(10 + d, 14);
          g.stroke();
          continue;
        }
        g.moveTo(2 + d, 36);
        g.bezierCurveTo(9 + d, 27, 12 + d, 17, 10 + d, 8);
        g.stroke();
      }
      g.globalAlpha = 1;
      if (needle === 2 || needle === 3) {
        g.strokeStyle = needle === 2 ? "#ffe5a8be" : "#b7f6ffed";
        g.lineWidth = needle === 2 ? 4 : 2;
        g.beginPath();
        g.moveTo(4, 28);
        g.quadraticCurveTo(9, 21, 9, 11);
        g.stroke();
        if (needle === 3) {
          g.fillStyle = "white";
          g.fillRect(7, 12, 4, 4);
        }
      } else if (needle === 4) {
        for (let n = 0; n < 20; n++) {
          g.fillStyle = n % 2 ? "#39181966" : "#fff2c994";
          g.fillRect(3 + ((n * 7) % 11), 6 + ((n * 11) % 26), 2, 2);
        }
      } else if (needle === 1) {
        g.fillStyle = "#9c4b1c44";
        g.fillRect(3, 7, 10, 23);
      }
      for (let i = 0; i < 6; i++) {
        g.beginPath();
        g.moveTo(3, 9 + i * 4);
        g.lineTo(15 - i, 13 + i * 4);
        g.strokeStyle = i % 2 ? "#14061635" : "#fffadd40";
        g.lineWidth = 1.1;
        g.stroke();
      }
      g.restore();
    }
    tiles.set(key, tile);
    return tile;
  }
  function motif(x, y, h) {
    // Fit whole motifs across the scarf so adjacent courses line up.
    // Accents stay at the exact onset even when the repeat count is rounded.
    const repeats = h.interval ? clamp(round(course / h.interval), 1, 5) : 2;
    const folds = h.bass > 0.62 ? 3 : h.bass > 0.27 ? 2 : 1;
    const px = round((x * 24 * min(9, repeats * folds)) / cols);
    const r = y % 24,
      u = abs(((px + 12) % 24) - 12),
      v = abs(r - 12),
      d = u + v;
    const level = sqrt(h.amp);
    let shade = 1;
    if (x < 3 || x >= cols - 3) shade = [1, 4, 0][min(x, cols - 1 - x)];
    else if (r < 3 || r > 21) shade = r === 0 ? 3 : r === 1 || r === 21 ? (x % 2 ? 4 : 1) : 0;
    else if (d === 10 || d === 11) shade = d === 10 ? 4 : 2;
    else if (d > 11) shade = d === 15 || d === 16 ? 5 : d === 19 || d === 20 ? 3 : 0;
    else if (d < 3) shade = 3;
    else if (min(u, v) <= 1 || u === v || (abs(u - v) === 1 && u + v < 7)) shade = 4;
    else shade = d < 7 ? 1 : 2;
    // Give each material a repeat visible across several courses, even
    // when the yarn and performance stay the same.
    const m = h.needle;
    if (m === 1) {
      const rib = (px + round(2 * sin(y * 0.67))) % 12;
      shade = [0, 1, 2, 3, 4, 3, 2, 1, 2, 3, 2, 1][rib];
    } else if (m === 2) {
      const zig = (abs((px % 16) - 8) + y) % 8;
      shade = [0, 0, 2, 3, 4, 3, 1, 1][zig];
    } else if (m === 3) {
      const facet = abs((px % 12) - 6) + abs((y % 10) - 5);
      shade = facet === 5 ? 4 : facet < 5 ? (facet < 2 ? 3 : 5) : 0;
    } else if (m === 4) {
      const seed = (x * 17 + y * 13 + x * y * 7) % 31;
      shade = y % 6 === 0 ? 0 : seed < 4 ? 4 : seed < 10 ? 1 : (floor(px / 5) + floor(y / 3)) % 2 ? 2 : 3;
    }
    if (level > 0.52 && shade === 1) shade = 2;
    if (level < 0.23 && shade === 2) shade = 1;
    if (h.speed < -0.06) shade = [1, 5, 4, 2, 3, 0][shade];
    else if (h.speed > 1.35) shade = [0, 2, 3, 4, 4, 1][shade];
    if (h.accent > 0.55) shade = h.accent > 0.85 ? 4 : 5;
    if (h.treble > 0.22 && (x + 3 * y) % max(2, round(8 - 6 * h.treble)) === 0) return "#fff2c9";
    if (m === 2 && shade === 4) return "#ffe49c";
    if (m === 3 && shade === 4) return "#acf6ff";
    if (m === 3 && shade === 5) return yarns[h.pen][2];
    return yarns[h.pen][shade];
  }
  const number = (s, sr) => floor(((s.travel / sr) * cols) / course);
  const column = (n) => (floor(n / cols) % 2 ? cols - 1 - (n % cols) : n % cols);
  function render(g, history, idx, sr, limit = Infinity) {
    if (idx < 0) return { rows: 0, x: 0 };
    const top = number(history[idx], sr),
      row = floor(top / cols);
    const bottom = max(floor(number(history[0], sr) / cols), row - limit + 1);
    let prev = top + 1;
    for (let j = idx; j >= 0; j--) {
      const h = history[j],
        start = number(h, sr);
      if (prev <= bottom * cols) break;
      for (let n = max(start, bottom * cols); n < prev; n++) {
        const x = column(n),
          y = floor(n / cols),
          dy = (row - y) * cell;
        const tile = stitch(motif(x, y, h), h.speed < -0.06, h.needle);
        const dx = x * cell;
        g.drawImage(tile, dx - 0.6, dy - 1.5, 9.2, 11);
        if (h.treble > 0.35) {
          g.fillStyle = "rgba(244,252,255," + 0.8 * h.treble + ")";
          g.fillRect(dx + 1 + ((x * 3 + y) % 5), dy + 2, 1.5, 3);
        }
        const dim = 0.07 * (1 + cos(x * 0.52 + 0.12 * sin(y * 0.5))) + 0.12 * (1 - clamp(h.amp * 2));
        g.fillStyle = "rgba(19,4,24," + dim + ")";
        g.fillRect(dx, dy, 8, 8);
      }
      prev = start;
    }
    return { rows: row - bottom + 1, x: (column(top) + 0.5) / cols };
  }
  function size(history, idx, sr) {
    if (idx < 0) return 0;
    return 1 + floor(number(history[idx], sr) / cols) - floor(number(history[0], sr) / cols);
  }
  function print(history, idx, sr) {
    const height = size(history, idx, sr) * cell;
    if (!height) return;
    const cloth = document.createElement("canvas");
    cloth.width = 640 * 4;
    cloth.height = (height + 88) * 4;
    const g = cloth.getContext("2d");
    g.scale(4, 4);
    g.fillStyle = "#151420";
    g.fillRect(0, 0, 640, height + 88);
    g.translate(32, 32);
    // Bind the two open edges before laying the played stitches over them.
    for (const y of [0, height - 8]) {
      const palette = yarns[history[y === 0 ? idx : 0].pen];
      for (let j = 0; j < cols; j++)
        g.drawImage(stitch(palette[j % 4 === 1 ? 3 : 0], false, history[y === 0 ? idx : 0].needle), j * 8 - 0.6, y - 1.5, 9.2, 11);
    }
    render(g, history, idx, sr);
    for (let j = 0; j < cols; j++) {
      g.drawImage(stitch(yarns[history[idx].pen][j % 2 ? 3 : 1], true, history[idx].needle), j * 8 - 0.6, -8, 9.2, 11);
      const z = yarns[history[0].pen][j % 4 === 0 ? 3 : 2];
      for (let f = -2; f <= 2; f++) {
        const x = cell * j + 4 + f;
        g.beginPath();
        g.moveTo(x, height);
        g.quadraticCurveTo(x + sin(j) * 3, height + 12, x + f * 0.8, height + 23 + sin(j * 14 + f) * 2);
        g.strokeStyle = z;
        g.lineWidth = 0.8;
        g.stroke();
      }
    }
    cloth.toBlob((blob) => {
      if (!blob) return;
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = "thread-song.png";
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 30000);
    });
  }
  return { render, size, print };
}

// The worklet drives the turntable, rolling recording and knitted history.
function scratchLoom() {
  source(() => nocturne(true));
  const input = $("extra").querySelector("input[type=file]");
  input.parentNode.firstChild.textContent = "Load song";
  const transport = $("play"),
    standard = transport.onclick;
  let held = null;
  function release(e) {
    if (!held || (e?.type === "keyup" && held !== e.key)) return;
    held = null;
    post("key", { speed: 0 });
  }
  function shortcut(e) {
    if (e.altKey || e.ctrlKey || e.metaKey || e.target.matches("input,select,textarea,[contenteditable]")) return;
    const material = "qwert".indexOf(e.key.toLowerCase());
    if (material >= 0 && e.key.length === 1) {
      e.preventDefault();
      if (!e.repeat) pickNeedle(material);
      return;
    }
    if (!["ArrowLeft", "ArrowRight", "1", "2", "3", "4"].includes(e.key)) return;
    e.preventDefault();
    if (e.repeat || (hold && e.key.startsWith("Arrow"))) return;
    play();
    motor(true);
    if (e.key.startsWith("Arrow")) {
      held = e.key;
      post("key", { speed: held === "ArrowLeft" ? -1.5 : 2 });
    } else {
      selectYarn(Number(e.key) - 1);
    }
  }
  function attach() {
    window.addEventListener("keydown", shortcut);
    window.addEventListener("keyup", release);
    window.addEventListener("blur", release);
    const label = () => {
      transport.textContent = run && context.state === "running" ? "Ⅱ Pause song" : "▶ Play song";
    };
    context.onstatechange = label;
    label();
    transport.dataset.space = "song";
    transport.onclick = () => {
      if (!playing) {
        play();
        return;
      }
      if (context.state !== "running") {
        context.resume();
        motor(true);
        return;
      }
      motor(!run);
    };
    stage.ondragover = (e) => {
      e.preventDefault();
      e.dataTransfer.dropEffect = "copy";
    };
    stage.ondrop = (e) => {
      e.preventDefault();
      if (!e.dataTransfer.files.length) return;
      context.resume();
      input.files = e.dataTransfer.files;
      input.onchange();
    };
  }

  const sr = buffer.sampleRate,
    pcm = buffer.getChannelData(0).slice();
  if (buffer.numberOfChannels > 1) {
    const r = buffer.getChannelData(1);
    for (let i = 0; i < pcm.length; i++) pcm[i] = (pcm[i] + r[i]) * 0.5;
  }
  const colors = ["#ff6046", "#30e8cf", "#ffbf41", "#c797ff"];
  const left = 94,
    right = 666,
    wide = right - left,
    step = wide / 44;
  const limit = pcm.length - 2;

  const clock = (t) => floor(round(t * 100) / 6000) + ":" + ((round(t * 100) % 6000) / 100).toFixed(2).padStart(5, "0");
  function peaks(offset, span, n) {
    const levels = seq(n, (i) => {
      let a = 0;
      const end = offset + floor(((i + 1) * span) / n);
      for (let j = offset + floor((i * span) / n); j < end; j++) a = max(a, abs(pcm[j]));
      return sqrt(a);
    });
    const top = max(0.01, ...levels);
    return levels.map((a) => a / top);
  }
  const music = loomScore(pcm, sr);
  const overview = peaks(0, limit, 312);
  const context = ac,
    dest = session,
    rate = ac.sampleRate,
    token = rev;
  const yarns = ["Linen", "Silk", "Wool", "Velvet"];
  const effects = ["Clean", "Chorus", "Warm filter", "Echo"];
  function selectYarn(i) {
    pen = i;
    post("yarn", { index: i });
  }
  const needles = [
    ["Diamond", "Clear", ["#516581", "#90cbeb", "#ffffff", "#a2d7ff", "#edfaff"]],
    ["Wood", "Soft", ["#51210e", "#aa5325", "#edaa62", "#b67339", "#602913"]],
    ["Metal", "Bright ring", ["#4e3a1a", "#e8b251", "#fff9db", "#876028", "#ecc56d"]],
    ["Glass", "Shimmer", ["#41dacf", "#b5fffe", "#318ba388", "#b8fffb", "#40cad6"]],
    ["Ceramic", "Grain", ["#944737", "#df8173", "#f1b49a", "#d7846a", "#a45849"]],
  ];
  let needle = 0,
    shown = -1;
  const rack = document.createElement("select");
  rack.setAttribute("aria-label", "Needle material");
  needles.forEach(([name, quality], i) => rack.add(new Option(name + " · " + quality + " (" + "QWERT"[i] + ")")));
  rack.onchange = () => {
    pickNeedle(rack.selectedIndex);
    rack.blur();
  };
  const label = document.createElement("label");
  label.append("Needle", rack);
  label.className = "needles";
  $("extra").prepend(label);
  function pickNeedle(i) {
    play();
    motor(true);
    needle = i;
    post("needle", { index: i });
  }
  const cues = seq(4, (i) => round((i * limit) / 4));
  let node,
    pen = 0,
    cache,
    hold,
    run = false,
    player,
    epoch,
    history = [],
    pending = [];
  let state = { pos: 0, travel: 0, amp: 0, speed: 0, written: 0 };
  function post(type, data = {}) {
    if (node) node.port.postMessage({ type, ...data });
    else pending.push({ type, ...data });
  }
  registerWorklet(context, "platter", `import ${JSON.stringify(new URL(platterUrl, document.baseURI).href)};`)
    .then(() => {
      if (rev !== token) return;
      node = new AudioWorkletNode(context, "platter", { numberOfInputs: 0, outputChannelCount: [1], processorOptions: { samples: pcm, rate: sr } });
      node.connect(dest);
      node.port.onmessage = ({ data }) => {
        if (data.audio) {
          receive(data);
          return;
        }
        if (data.written !== state.written) {
          Object.assign(data, music(data.pos));
          history.push(data);
          while (history.length && history[0].written < data.written - rate * 60) history.shift();
        }
        state = data;
      };
      pending.forEach((d) => node.port.postMessage(d));
      pending = [];
    })
    .catch(() => {
      if (rev === token) $("notice").textContent = "AudioWorklet needs localhost or HTTPS in a current browser.";
    });
  function stopReplay() {
    if (player) {
      player.onended = null;
      player.stop();
      player = null;
    }
    replay.textContent = "Replay take";
  }
  function motor(on) {
    stopReplay();
    if (!on) release();
    run = on;
    post("run", { on });
    transport.textContent = on && context.state === "running" ? "Ⅱ Pause song" : "▶ Play song";
  }
  attach();
  button("Jump to cue", () => {
    post("seek", { pos: cues[pen] });
    motor(true);
  });
  button("Restart song", () => {
    post("seek", { pos: 0 });
    motor(true);
  });
  const replay = button("Replay take", () => {
    if (player) {
      stopReplay();
      return;
    }
    motor(false);
    post("take", { action: "listen" });
  });
  const download = button("Save WAV", () => post("take", { action: "save" }));
  const knit = knitStrip();
  let large = false;
  const expand = button("View cloth", () => {
    large = !large;
    expand.textContent = large ? "Back to loom" : "View cloth";
  });
  const saveArt = button("Save cloth", () => knit.print(history, history.length - 1, sr));
  button("New take", () => {
    large = false;
    expand.textContent = "View cloth";
    stopReplay();
    history = [];
    post("clear");
  });
  function receive({ audio, action }) {
    if (!audio.length || rev !== token) return;
    if (action === "save") {
      const bytes = encodeWavBytes({ channels: [audio], sampleRate: rate });
      const a = document.createElement("a");
      a.href = URL.createObjectURL(new Blob([bytes], { type: "audio/wav" }));
      a.download = "thread-song.wav";
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 30000);
      return;
    }
    stopReplay();
    const b = context.createBuffer(1, audio.length, rate);
    b.copyToChannel(audio, 0);
    player = context.createBufferSource();
    player.buffer = b;
    player.connect(dest);
    player.onended = () => {
      player = null;
      replay.textContent = "Replay take";
    };
    epoch = context.currentTime;
    player.start(epoch);
    replay.textContent = "Stop replay";
  }
  function seek(p) {
    cues[pen] = round(clamp((p.x - 68) / 624) * limit);
    post("seek", { pos: cues[pen] });
  }
  function down(p) {
    release();
    stopReplay();
    if (p.x <= 728 && p.y <= 84) {
      hold = { seeking: true };
      seek(p);
      motor(true);
      return;
    }
    if (p.x > 728 && p.y > 322) {
      selectYarn(clamp(floor((p.x - 742) / 59), 0, 3));
      motor(true);
      return;
    }
    hold = { disc: p.x > 728, angle: Math.atan2(p.y - 182, p.x - 855), x: p.x };
    post("touch", { on: true });
    motor(true);
  }
  function move(p) {
    if (!hold) return;
    if (hold.seeking) {
      seek(p);
      return;
    }
    let delta;
    if (hold.disc) {
      const angle = Math.atan2(p.y - 182, p.x - 855),
        d = angle - hold.angle;
      hold.angle = angle;
      delta = (Math.atan2(sin(d), cos(d)) * 1.8) / T;
    } else {
      delta = ((p.x - hold.x) * 1.25) / wide;
      hold.x = p.x;
    }
    post("drag", { delta: delta * sr });
  }
  function board() {
    bg("#30293d", "#080e1b", "#201e33");
    rect(24, 14, 688, 468, 25, "#101320", "#57495a", 1.4);
    rect(34, 86, 666, 382, 12, "#060914", "#393649");
    for (let j = 0; j < 44; j++) {
      const x = left + (j + 0.5) * step;
      textile(x, 90, x, 448, 3.7, j % 4 ? "#343449" : "#686279");
      line(x + 4, 90, x + 4, 444, "#766581", 0.65);
      dot(x, 91, 3, "#ce9261");
    }
    for (const x of [47, 693]) {
      rect(x - 8, 86, 14, 374, 6, grad(x - 8, 0, x + 6, 0, "#57382f", "#fac997", "#714636", "#331f22"));
      for (const y of [95, 449]) brass(x - 1, y, 6);
    }
    for (let i = 0; i < 312; i++) {
      const h = 1 + overview[i] * 16;
      line(68 + i * 2, 56 - h, 68 + i * 2, 56 + h, "#938da7", 1.2);
    }
    for (const y of [436]) {
      rect(61, y, 618, 9, 4, grad(0, y, 0, y + 9, "#e2b78b", "#674030", "#2a1519"));
    }
    rect(725, 14, 259, 468, 25, "#171928", "#595467", 1.2);

    for (let j = 0; j < 120; j++) {
      const a = (j * T) / 120;
      line(855 + 119 * cos(a), 182 + 119 * sin(a), 855 + 123 * cos(a), 182 + 123 * sin(a), j % 5 ? "#958a9c" : "#ffe2af", 2);
    }
    dot(855, 182, 116, "#06070d", "#d3a37a", 2);
    for (let r = 41; r < 113; r += 2) dot(855, 182, r, null, r % 7 ? "#353235" : "#726958", 0.85);
    for (const a of [0.52, 3.66]) {
      for (let j = -24; j <= 24; j++) {
        const u = a + j * 0.012;
        c.globalAlpha = 0.19 * (1 - abs(j) / 25);
        line(855 + 42 * cos(u), 182 + 42 * sin(u), 855 + 108 * cos(u), 182 + 108 * sin(u), "#e7dfce", 1);
      }
    }
    c.globalAlpha = 1;
    for (let k = 0; k < 4; k++) {
      const x = 770 + k * 59;
      rect(x - 21, 348, 42, 78, 7, "#996741");

      engraving(yarns[k], x, 449, "#ffe7c9", 13);
      engraving(String(k + 1), x, 465, colors[k], 11);
    }
    spools(shown, needles[shown][2]);
  }
  // Curved strands follow the nearby audio envelope. Each crossing leaves
  // a coloured stitch in the rolling strip below.
  function spools(m, finish) {
    const count = [17, 9, 13, 11, 12][m],
      width = [4, 9, 5, 3, 6][m];
    for (let i = 0; i < 4; i++) {
      const x = 770 + i * 59,
        z = colors[i],
        r = [18, 23, 19, 17, 20][m];
      rect(x - r, 354, r * 2, 65, 6, grad(x - r, 0, x + r, 0, "#20121d", z, z, "#2b1722"));
      for (let j = 0; j < count; j++) {
        const y = 356 + (j * 60) / (count - 1),
          slant = m === 2 ? 3 : m === 3 ? 4 * cos(j * PI) : 0;
        textile(x - r, y - slant, x + r, y + slant, width, z);
        if (m === 1) {
          for (let f = 0; f < 14; f++) {
            const a = x - r + f * 3.4;
            line(a, y + sin(j * f) * 5, a + 4, y + cos(f * j) * 6, z + "af", 1.4);
          }
        } else if (m === 4) {
          for (let f = 0; f < 9; f++) dot(x + 18 * sin(j + f * 13), y + 2 * cos(f * 7 + j), 1, f % 2 ? "#4c2320a8" : "#fff2d9c9");
        } else {
          line(x - r + 1, y - slant - 1, x + r - 1, y + slant - 1, finish[1] + (m === 0 ? "66" : "cc"), 1.3);
        }
      }
      const gloss = grad(x - r, 0, x + r, 0, "#13091688", "#ffffff00", finish[1] + (m === 1 || m === 4 ? "21" : "bf"), "#ffffff00", "#150d2380");
      rect(x - r, 353, 2 * r, 66, 6, gloss);
    }
  }
  function silk(s, k, m, finish) {
    const phase = s.pos / sr,
      energy = sqrt(s.amp),
      z = colors[k];
    const g = grad(left, 0, right, 0, finish[1], z, m === 0 ? colors[(k + 3) % 4] : finish[2], z, finish[1]);
    const profile = seq(115, (j) => {
      const ix = ((floor(s.pos + (sr * (j - 57)) / 90) % pcm.length) + pcm.length) % pcm.length;
      let a = 0;
      for (let l = 0; l < 360; l += 9) a += abs(pcm[(ix + l) % pcm.length]);
      return sqrt(a / 40);
    });
    c.save();
    c.globalCompositeOperation = "lighter";
    const strands = [74, 26, 38, 42, 33][m];
    for (let j = 0; j < strands; j++) {
      const u = j / (strands - 1) - 0.5;
      c.beginPath();
      for (let l = 0; l < 115; l++) {
        const v = l / 114,
          a = v * T;
        const width = sin(v * PI);
        const ripple = sin(phase * 2.4 + a * 1.6 + u * 4) * 42 + cos(a * 2.6 - u * 3 - phase) * 24;
        const y = 218 + width * (ripple + u * (54 + energy * 43 + profile[l] * 145)) + u * 18;
        c.lineTo(left + wide * v, y + (m === 1 ? 2 * sin(l * 2 + j) : m === 4 ? 3 * cos(l * j) : 0));
      }
      c.globalAlpha = j % 8 ? 0.43 : 0.9;
      if (m === 4) c.setLineDash([2, 4]);
      path(null, g, [0.8, 2.7, 1.7, 1.1, 2.3][m] * (j % 8 ? 1 : 1.6));
    }
    c.restore();
  }
  function draw() {
    let s = state,
      idx = history.length - 1;
    if (player) {
      const t = state.written - player.buffer.length + (context.currentTime - epoch) * rate;
      idx = max(
        0,
        history.findIndex((h) => h.written >= t),
      );
      s = history[idx] || state;
    }
    const k = player ? (s.pen ?? pen) : pen,
      z = colors[k],
      sec = (((s.pos % pcm.length) + pcm.length) % pcm.length) / sr;
    const material = player ? (s.needle ?? needle) : needle;
    if (material !== shown) {
      shown = material;
      cache = workshopPaper(board);
      rack.selectedIndex = material;
    }
    c.drawImage(cache, 0, 0, 1000, 500);
    const [name, quality, finish] = needles[material];
    const x = 68 + (624 * sec) / buffer.duration;
    cues.forEach((cue, i) => dot(68 + (624 * cue) / limit, 78, 3, colors[i]));
    line(x, 37, x, 75, z, 2.8);
    engraving(yarns[k] + " / " + effects[k], 68, 27, z, 14, "left");
    engraving(clock(sec) + "  /  " + clock(buffer.duration), 380, 27, "#fff1db", 14);
    const signal = music(s.pos);
    for (const [i, value] of [signal.bass, signal.treble, signal.accent].entries()) {
      const bx = 513 + i * 36;
      engraving(["LOW", "HIGH", "HIT"][i], bx, 21, "#c4bbcd", 10);
      rect(bx - 14, 29, 28, 4, 2, "#383545");
      if (value > 0.02) rect(bx - 14, 29, 28 * value, 4, 2, i === 2 ? "#ffe4a1" : z);
    }
    engraving(s.speed.toFixed(2) + "×", 690, 27, z, 14, "right");
    const rows = knit.size(history, idx, sr);
    const liveRows = min(large ? 40 : 27, rows);
    const needleY = large ? 100 : 342 - max(0, liveRows - 10) * 8;
    const pitch = large ? min(12, 328 / max(1, liveRows)) : 8;
    if (!large) {
      c.save();
      c.translate(0, 98);
      c.scale(1, (needleY - 98) / 244);
      c.translate(0, -98);
      silk(s, k, material, finish);
      c.restore();
    } else {
      rect(58, 88, 623, 345, 4, "#12121b");
    }
    c.save();
    c.translate(left, large ? 260 - (liveRows * pitch) / 2 : needleY);
    c.scale(wide / 576, pitch / 8);
    const fabric = knit.render(c, history, idx, sr, large ? 40 : 27);
    c.restore();
    const sx = left + wide * fabric.x;
    saveArt.disabled = expand.disabled = !rows;
    if (large && !rows) {
      large = false;
      expand.textContent = "View cloth";
    }
    local(855, 182, ((s.pos / sr) * T) / 1.8, () => {
      dot(0, 0, 42, z, "#131113", 3);
      dot(0, 0, 32, null, "#391d1f", 1);
      engraving("0" + (k + 1), 0, -19, "#301e17", 14);
      line(0, -50, 0, -103, "#fff3d2", 4);
      brass(0, 0, 6);
    });
    // One thread runs from the stylus contact to the crossing needle tips.
    const nx = 790 + (36 * sec) / buffer.duration,
      ny = 232;
    const stroke = sin((s.pos / sr) * T * 6),
      lift = stroke * 7;
    c.save();
    c.shadowColor = "#000";
    c.shadowBlur = 9;
    c.shadowOffsetY = 5;
    for (const [w, col] of [
      [13, "#101116"],
      [9, "#787985"],
      [5, "#e5e5eb"],
      [2, "#747581"],
    ]) {
      c.beginPath();
      c.moveTo(948, 62);
      c.bezierCurveTo(854, 48, nx + 76, 134, nx + 8, ny - 32);
      path(null, col, w);
    }
    dot(948, 62, 20, "#29262a", "#d5b080", 2);
    brass(948, 62, 12);
    engraving(name.toUpperCase() + " / " + quality.toUpperCase(), 855, 36, finish[1], 14);
    local(nx, ny, -0.02, () => {
      rect(-20, -47, 40, 32, 4, grad(-20, 0, 20, 0, "#655f60", "#121117", "#25252c", "#0c0d10"), "#989799");
      rect(-23, -50, 46, 10, 2, "#434049", "#b4afb1");
      for (const u of [-14, 14]) brass(u, -45, 3);
      engraving(name, 0, -28, "#efebe0", 8);
      poly(
        [
          [-18, -18],
          [18, -18],
          [16, -6],
          [5, -6],
          [0, -11],
          [-5, -6],
          [-16, -6],
        ],
        grad(-18, -16, 18, -6, ...finish),
      );
      line(0, -8, 0, 0, "#ff4d33", 3);
    });
    c.restore();
    glow(nx, ny, 16, z + "af");
    if (!large) {
      c.save();
      c.translate(0, needleY);
      const scaleY = min(1, (needleY - 94) / 160);
      c.scale(1, scaleY);
      c.translate(0, -342);
      c.save();
      c.shadowColor = z;
      c.shadowBlur = 7;
      c.beginPath();
      c.moveTo(nx, 342 + (ny - needleY) / scaleY);
      c.bezierCurveTo(nx - 24, 342 + (300 - needleY) / scaleY, sx + 74, 245 + lift, sx, 328);
      const diameter = [2.1, 7, 4.2, 5.4, 6][material];
      c.strokeStyle = z;
      c.lineWidth = diameter;
      c.stroke();
      if (material === 4) c.setLineDash([1, 6]);
      c.strokeStyle = finish[1];
      c.lineWidth = diameter * 0.4;
      c.stroke();
      if (material === 3) {
        c.strokeStyle = "#0e2531";
        c.lineWidth = 1.3;
        c.stroke();
      }
      c.restore();
      glow(sx, 329, 32, z + "88");
      c.beginPath();
      c.moveTo(sx - 62, 249);
      c.bezierCurveTo(sx - 76, 185, sx + 76, 185, sx + 62, 249);
      path(null, "#dfd3bd99", 2);
      for (const sign of [-1, 1]) {
        const x1 = sx + sign * 62,
          y1 = 249,
          x2 = sx - sign * (9 + stroke * 5),
          y2 = 339 + sign * lift;
        local(x1, y1, Math.atan2(y2 - y1, x2 - x1), () => {
          const len = hypot(x2 - x1, y2 - y1);
          poly(
            [
              [0, -4],
              [len - 21, -4],
              [len, 0],
              [len - 21, 4],
              [0, 4],
            ],
            grad(0, -4, 0, 4, ...finish),
            "#292532",
            0.7,
          );
          if (material === 1) line(6, 1, len - 26, 2, "#70220b88", 1);
          if (material === 4) for (let i = 3; i < len - 22; i += 4) dot(i, sin(i) * 2, 0.8, "#63241688");
          if (material === 3) glow(len - 20, 0, 11, "#a8ffefbb");
        });
        oval(sx + sign * 4, 332 + lift * sign * 0.4, 6, 10, null, z, 3);
      }
      c.restore();
    }
    rect(744 + k * 59, 337, 52, 98, 9, null, z, 2);
    engraving(effects[k].toUpperCase(), 858, 315, z, 15);
    engraving(
      large
        ? rows + " ROWS   /   SAVE CLOTH FOR FULL PRINT"
        : player
          ? "REPLAY   " + clock(context.currentTime - epoch)
          : run && context.state !== "running"
            ? "PRESS PLAY SONG TO ENABLE SOUND"
            : run
              ? "●   CAPTURING   /   " + clock(min(60, s.written / rate))
              : "DRAG THE THREADS   ↔   OR SPIN THE VINYL",
      380,
      461,
      "#ffe3bc",
      14,
    );
    replay.disabled = download.disabled = !state.written;
    info("Last " + min(60, state.written / rate).toFixed(1) + "s");
  }
  return {
    start() {
      attach();
      motor(true);
    },
    down,
    move,
    up() {
      hold = null;
      post("touch", { on: false });
    },
    draw,
    dispose() {
      hold = null;
      post("touch", { on: false });
      motor(false);
      window.removeEventListener("keydown", shortcut);
      window.removeEventListener("keyup", release);
      window.removeEventListener("blur", release);
      context.onstatechange = null;
      stage.ondragover = stage.ondrop = null;
      delete transport.dataset.space;
      transport.onclick = standard;
      transport.textContent = playing ? "Ⅱ Pause" : "▶ Start";
    },
  };
}

const scratchTip = "Load a song or press Space. Drag the record or hold ← or → to scratch. Open Take & textile to replay or save.";
mount({
  tip: scratchTip,
  make() {
    function arrangeTools() {
      const dock = $("extra");
      const layout = {
        Record: ["Load song", "Restore track"],
        Cue: ["Jump to cue", "Restart song"],
        Take: ["Replay take", "Save WAV", "New take"],
        Textile: ["View cloth", "Save cloth"],
      };
      const controls = Array.from(dock.children).filter((el) => !el.matches(".needles,.memoryShelf,.mode-switch"));
      const parts = Object.entries(layout).map(([name, tools]) => {
        const box = document.createElement("div");
        box.className = "tools";
        box.setAttribute("role", "group");
        box.setAttribute("aria-label", name);
        const parent = ["Take", "Textile", "Cue"].includes(name) ? $("options") : dock;
        parent.append(box);
        return { name, tools, box };
      });
      for (const el of controls) {
        const key = el.dataset.tool || el.getAttribute("aria-label") || el.querySelector("button,summary")?.textContent || el.textContent.trim();
        const part = parts.find((p) => p.tools.includes(key)) || parts[0];
        part.box.append(el);
      }
    }
    const views = [];
    let active;
    const toggle = button("Pattern loom", () => select(1 - active));
    toggle.classList.add("mode-switch");
    function select(i) {
      if (active !== undefined) {
        const old = views[active];
        (old.scene.leave ?? old.scene.dispose)();
        old.controls.forEach((el) => el.remove());
        $("options").replaceChildren();
      }
      active = i;
      toggle.textContent = i ? "Scratch loom" : "Pattern loom";
      $("tips").textContent = i ? "Draw notes on the grid. Choose a spool, cut knots or swap two strings." : scratchTip;
      stage.setAttribute("aria-label", $("tips").textContent);
      if (!views[i]) {
        const scene = i ? patternLoom() : scratchLoom();
        if (!i) arrangeTools();
        views[i] = { scene, options: [...$("options").children], controls: [...$("extra").children].filter((el) => el !== toggle) };
      } else {
        $("extra").append(...views[i].controls);
        $("options").append(...views[i].options);
      }
      $("settings").querySelector("summary").textContent = i ? "Session" : "Take & textile";
      if (playing) views[i].scene.start?.();
    }
    select(0);
    return {
      ...Object.fromEntries(["start", "down", "move", "up", "draw"].map((method) => [method, (...args) => views[active].scene[method]?.(...args)])),
      dispose: () => views.forEach(({ scene }) => scene.dispose()),
    };
  },
});
function patternLoom() {
  const colors = ["#f08053", "#58c3ba", "#ffc35c", "#e6abc6"];
  const yarn = ["Linen", "Silk", "Wool", "Velvet"];
  const tuning = seq(15, (i) => i);
  const names = ["C", "D", "E", "G", "A"];
  const x = (i) => 159 + i * 43,
    y = (j) => 93 + j * 21;
  const blank = () => seq(16, () => Array(15).fill(-1));
  let cloth = blank(),
    pen = 0,
    tool = 0,
    from = -1,
    prior = null,
    bpm = 94,
    cache,
    dirty = true;
  const history = [];
  // The clock owns tempo and position. A row lasts half a beat, so the sound and the shuttle both read the same axis.
  const transport = new Clock({ context: ac, bpm });
  transport.attach({
    schedule(window) {
      for (const { when, bar, pulse, pulses } of transport.clicks(window, { pulse: 0.5 })) weave((bar * pulses + pulse) % 16, when);
    },
  });
  function pattern() {
    cloth = blank();
    for (let j = 0; j < 16; j++) {
      const d = abs((j % 8) - 4);
      for (const i of [7 - d, 7 + d]) cloth[j][i] = j < 8 ? 0 : 1;
      if (j % 2 === 0) cloth[j][j % 4 === 0 ? 0 : 2] = 2;
      if (j % 4 === 1) cloth[j][12] = 3;
      if (j % 4 === 3) cloth[j][14] = 3;
    }
  }
  pattern();
  function snapshot() {
    history.push({ cloth: cloth.map((r) => r.slice()), notes: tuning.slice() });
    if (history.length > 40) history.shift();
    undo.disabled = false;
    dirty = true;
  }
  const mark = workshopTools(["Weave", "Cut", "Swap"], (i) => {
    tool = i;
    from = -1;
  });
  const undo = button("Undo", () => {
    const h = history.pop();
    if (!h) return;
    cloth = h.cloth;
    tuning.splice(0, 15, ...h.notes);
    dirty = true;
    from = -1;
    undo.disabled = !history.length;
  });
  undo.disabled = true;
  button("Clear cloth", () => {
    snapshot();
    cloth = blank();
    from = -1;
  });
  button("Pattern", () => {
    snapshot();
    pattern();
    from = -1;
  });
  slide("Tempo", 55, 158, bpm, (v) => (transport.bpm.value = bpm = v));
  function pluck(i, k, gain, delay = 0) {
    const f = hz(tuning[i]),
      pan = (i - 7) / 10,
      life = [0.62, 1.74, 0.87, 1.28][k];
    const v = gain * [0.135, 0.15, 0.19, 0.128][k];
    tone(f, life, v, k === 0 ? "triangle" : "sine", pan, 0, delay);
    tone(f * [2.01, 3.005, 0.5, 1.5][k], life * 0.79, v * 0.49, "sine", pan, 0, delay);
    tone(f * 4.02, 0.095, v * 0.18, "sine", pan, 0, delay);
  }
  function weave(row, when) {
    const notes = cloth[row],
      n = notes.filter((v) => v >= 0).length;
    notes.forEach((v, i) => {
      if (v >= 0) pluck(i, v, 1.35 / sqrt(n), max(0, when - ac.currentTime));
    });
  }
  function cell(p) {
    return [clamp(round((p.x - 159) / 43), 0, 14), clamp(round((p.y - 93) / 21), 0, 15)];
  }
  function stitch(i, j) {
    const k = tool === 1 ? -1 : pen;
    if (cloth[j][i] === k) return;
    cloth[j][i] = k;
    dirty = true;
    if (k >= 0) pluck(i, k, 0.54);
  }
  function move(p) {
    if (!prior) return;
    const [i, j] = cell(p),
      [a, b] = prior,
      n = max(abs(i - a), abs(j - b));
    for (let s = 1; s <= n; s++) stitch(round(a + ((i - a) * s) / n), round(b + ((j - b) * s) / n));
    prior = [i, j];
  }
  function down(p) {
    if (p.x > 820) {
      pen = clamp(floor((p.y - 58) / 100), 0, 3);
      tool = 0;
      mark(0);
      from = -1;
      pluck(7, pen, 1);
      return;
    }
    if (p.x < 130 || p.y < 45 || p.y > 453) return;
    const [i, j] = cell(p);
    if (tool === 2) {
      if (from < 0) from = i;
      else {
        snapshot();
        [tuning[from], tuning[i]] = [tuning[i], tuning[from]];
        from = -1;
      }
      pluck(i, pen, 1);
      return;
    }
    if (p.y < 80) {
      pluck(i, pen, 1);
      return;
    }
    snapshot();
    stitch(i, j);
    prior = [i, j];
  }
  function board() {
    bg("#7c4934", "#3b241e", "#754129");
    for (let j = 0; j < 340; j++) {
      const h = random() * 500;
      line(0, h, 1000, h + sin(j) * 5, j % 3 ? "#30150f24" : "#ffdda11c", random() * 2);
    }
    rect(34, 21, 786, 472, 22, "#1f110dc9");
    rect(46, 23, 756, 452, 12, "#251f22", "#be8656", 2);
    for (const i of [58, 771]) rect(i, 27, 24, 440, 5, grad(i, 0, i + 24, 0, "#67402b", "#efb975", "#8f4c2f", "#532d22"));
    for (const h of [16, 441]) {
      rect(29, h, 796, 44, 10, grad(0, h, 0, h + 44, "#ffe2a5", "#b66e3e", "#78432d", "#3d2019"));
      for (const a of [51, 800]) brass(a, h + 20, 10);
    }
    for (let i = 0; i < 15; i++) {
      const a = x(i);
      for (let k = -2; k <= 2; k++) textile(a + k * 6, 53, a + k * 6, 448, 3.6, k === 0 ? "#f7dbad" : "#867360");
      for (const h of [38, 459]) brass(a, h, 8.5);
      rect(a - 17, 58, 34, 21, 3, "#2b211d");
      engraving(names[tuning[i] % 5] + (3 + floor(tuning[i] / 5)), a, 69, "#f6d19d", 13);
    }
    for (let j = 0; j < 16; j++) {
      const h = y(j);
      engraving(String(j + 1).padStart(2, "0"), 107, h, j % 4 ? "#ba9a76" : "#ffdea3", 12);
      for (let n = -2; n <= 2; n++) textile(136, h + n * 3.9, 783, h + n * 3.9, 3.7, j % 4 ? "#6a4a42" : "#90634d");
      for (let i = 0; i < 15; i++) {
        const a = x(i),
          k = cloth[j][i];
        for (let n = -2; n <= 2; n++) if ((i + j + n) % 2 === 0) textile(a + n * 6, h - 10, a + n * 6, h + 10, 3.7, "#af9576");
        if (k < 0) continue;
        for (let n = -2; n <= 2; n++) textile(a - 20, h + n * 3.7, a + 20, h + n * 3.7, 4.8, colors[k]);
        textile(a - 6, h + 7, a + 3, h - 7, 6, colors[k]);
        textile(a + 2, h + 7, a + 11, h - 7, 6, colors[k]);
      }
    }
    engraving("Y A R N", 911, 36, "#ffe2bd", 14);
    for (let k = 0; k < 4; k++) {
      const h = 106 + k * 100;
      rect(852, h - 29, 124, 64, 16, "#1e0f0c70");
      rect(850, h - 10, 126, 21, 9, "#ac7947");
      for (let i = 0; i < 29; i++) textile(872 + i * 3, h - 24, 872 + i * 3, h + 24, 6, colors[k]);
      for (const a of [857, 960]) rect(a, h - 29, 10, 58, 4, grad(0, h - 29, 0, h + 29, "#ffe2a1", "#854124", "#49261f"));
      txt(yarn[k], 912, h + 42, "#ffe7c6", 14);
    }
  }
  return {
    start() {
      transport.play();
    },
    // The scratch loom takes over: hold the row until this view starts again.
    leave() {
      transport.pause();
    },
    dispose() {
      transport.dispose();
    },
    down,
    move,
    up() {
      prior = null;
    },
    draw() {
      if (dirty) {
        cache = workshopPaper(board);
        dirty = false;
      } else c.drawImage(cache, 0, 0, 1000, 500);
      const position = max(0, transport.beat * 2),
        row = floor(position) % 16,
        h = y(row),
        u = position % 1;
      if (from >= 0) rect(x(from) - 19, 59, 38, 375, 6, "#fff9c532", "#ffefa2", 2);
      rect(839, 69 + pen * 100, 144, 89, 13, null, "#ffe097", 2);
      line(120, h, 795, h, "#ffde9a", 1.2);
      cloth[row].forEach((v, i) => {
        if (v >= 0) glow(x(i), h, 32, "#ffecaaac");
      });
      const a = 125 + 670 * (row % 2 ? 1 - u : u);
      local(a, h, 0, () => {
        poly(
          [
            [-33, 0],
            [-11, -8],
            [11, -8],
            [33, 0],
            [11, 8],
            [-11, 8],
          ],
          "#f5c483",
          "#5e3822",
          1.7,
        );
        rect(-11, -4, 22, 8, 4, colors[pen]);
      });
      info((from >= 0 ? "Choose a second string" : yarn[pen]) + " · Row " + (row + 1) + " / 16 · " + bpm + " BPM");
    },
  };
}
