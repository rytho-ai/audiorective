import { playSound } from "@audiorective/core";
import {
  mount,
  source,
  nocturne,
  min,
  buffer,
  floor,
  ac,
  seq,
  abs,
  max,
  sqrt,
  session,
  button,
  $,
  round,
  clamp,
  T,
  playing,
  bus,
  sin,
  slide,
  bg,
  stars,
  dot,
  glow,
  local,
  PI,
  c,
  path,
  line,
  rect,
  cos,
  hypot,
  exp,
  poly,
  grad,
  txt,
  info,
} from "@audiorective/sound-atlas/stage";
import { workshopTools, workshopPaper, engraving } from "@audiorective/sound-atlas/paper";
// A moving sample window folded into mirror pairs, in sound and in glass.
// Keep only short cuts so changing recordings can leave the collection intact.
const shardBox = [];
mount({
  id: "prism",
  type: "Kaleidoscope",
  title: "Sonic Kaleidoscope",
  tip: "Turn the glass to scan the recording. Each pair of mirrors plays a grain forward and backward. Drag the waveform to jump. Collect up to six cuts across recordings. Tap gems to mute or restore them. Drag one onto another to swap cuts.",
  make() {
    source(() => nocturne(false));
    const span = min(buffer.duration, 32),
      sr = buffer.sampleRate;
    const samples = buffer.getChannelData(0),
      n = floor(sr * span);
    const reverse = ac.createBuffer(min(2, buffer.numberOfChannels), n, sr);
    for (let ch = 0; ch < reverse.numberOfChannels; ch++) {
      const channel = reverse.getChannelData(ch);
      channel.set(buffer.getChannelData(ch).subarray(0, n));
      channel.reverse();
    }
    const bins = seq(420, (i) => {
      let sum = 0,
        hi = 0;
      const end = floor((n * (i + 1)) / 420);
      for (let j = floor((n * i) / 420); j < end; j++) {
        sum += samples[j] ** 2;
        hi += abs(samples[j] - samples[max(0, j - 1)]);
      }
      return [sqrt((sum * 420) / n), (hi * 420) / n];
    });
    const top = max(0.0001, ...bins.map((v) => v[0])),
      brightness = max(0.0001, ...bins.map((v) => v[1]));
    let mirrors = 6,
      size = 0.18,
      spin = 0.033,
      angle = 0.09,
      held = null,
      freeze = false,
      due = 0,
      tick = 0,
      timer,
      flash = -1,
      lit = 0;
    const echo = ac.createDelay(),
      trail = ac.createGain();
    echo.delayTime.value = 0.27;
    trail.gain.value = 0.26;
    echo.connect(trail).connect(session);
    trail.connect(echo);
    const normal = (v) => v - floor(v);
    function position() {
      return normal(angle);
    }
    const active = () => shardBox.filter((a) => a.on);
    button("Collect", () => {
      if (shardBox.length >= 6) {
        $("notice").textContent = "Six shards collected. Undo a cut or clear the box.";
        return;
      }
      const len = min(n, round(size * sr)),
        start = clamp(round(position() * n), 0, n - len);
      const cut = ac.createBuffer(reverse.numberOfChannels, len, sr),
        rev = ac.createBuffer(reverse.numberOfChannels, len, sr);
      for (let ch = 0; ch < cut.numberOfChannels; ch++) {
        const data = cut.getChannelData(ch);
        data.set(buffer.getChannelData(ch).subarray(start, start + len));
        rev.getChannelData(ch).set(data);
        rev.getChannelData(ch).reverse();
      }
      let energy = 0,
        edge = 0;
      const data = cut.getChannelData(0);
      for (let i = 1; i < len; i++) {
        energy += data[i] ** 2;
        edge += (data[i] - data[i - 1]) ** 2;
      }
      const bright = (sr * sqrt(edge / (energy + 1e-8))) / T;
      const material =
        bright > 1800
          ? ["Crystal", "#90eeff"]
          : bright > 850
            ? ["Opal", "#dda1ff"]
            : energy / len > 0.005
              ? ["Amber", "#ffa850"]
              : ["Frost", "#8eb6ff"];
      glass(angle * T * 2.7, clamp(sqrt(energy / len) / top), clamp(bright / 3000));
      const texture = document.createElement("canvas");
      texture.width = texture.height = 420;
      texture.getContext("2d").drawImage(tile, 0, 0, 420, 420);
      shardBox.push({ cut, rev, texture, on: true, material, facets: 3 + round(clamp(bright / 3000) * 6) });
      tick = 0;
    });
    button("Undo cut", () => {
      shardBox.pop();
      $("notice").textContent = "";
    });
    button("Clear shards", () => {
      shardBox.length = 0;
      $("notice").textContent = "";
    });
    const gemX = (i) => 92 + floor(i / 3) * 692 + (i % 3) * 62;
    let cycle = 0;
    function grains() {
      if (!playing) return;
      due = max(due, ac.currentTime);
      while (due < ac.currentTime + 0.075) {
        const u = tick++ % mirrors,
          back = u >= mirrors / 2;
        const i = back ? mirrors - u - 1 : u;
        const rate = [1, 1.5, 2, 0.75, 1.25, 1.5][i];
        const parts = active();
        if (!u) cycle = (floor((tick - 1) / mirrors) * mirrors) / 2;
        const part = parts[(cycle + i) % parts.length];
        const length = part ? part.cut.duration / rate : min(size, (span * 0.42) / rate);
        const at = clamp(position() * span + (i - (mirrors / 2 - 1) / 2) * size * 0.55, 0, span - length * rate);
        const pan = bus(0.72 * sin((T * u) / mirrors + 0.5));
        const sound = part ? (back ? part.rev : part.cut) : back ? reverse : buffer;
        pan.connect(echo);
        const offset = part ? 0 : back ? max(0, n / sr - at - length * rate) : at;
        playSound(
          ac,
          sound,
          pan,
          {
            when: due,
            velocity: 0.54,
            pitch: 12 * Math.log2(rate),
            duration: Infinity,
            expression: {
              gain: [
                { time: 0, value: 0 },
                { time: length * 0.33, value: 1 },
                { time: length, value: 0 },
              ],
            },
          },
          { offset, span: length * rate },
        );
        flash = due;
        lit = u;
        due += 0.75 / mirrors;
      }
    }
    const mark = workshopTools(["4 mirrors", "6 mirrors", "8 mirrors", "12 mirrors"], (i) => {
      mirrors = [4, 6, 8, 12][i];
      tick = 0;
    });
    mark(1);
    button("Freeze scan", (b) => {
      freeze = !freeze;
      b.textContent = freeze ? "Resume scan" : "Freeze scan";
      b.classList.toggle("selected", freeze);
    });
    slide("Grain", 55, 405, 180, (v) => (size = v / 1000));
    slide("Drift", -90, 90, 33, (v) => (spin = v / 1000));
    let backplate;
    function background() {
      bg("#120e21", "#070917", "#151022");
      for (const [x, y, r] of stars) dot(x, y, r * 0.45, "#cfc6ec90");
      glow(500, 230, 500, "#4e316658");
      for (let j = 0; j < 2; j++)
        local(500, 225, j * PI, () => {
          for (let k = 0; k < 12; k++) {
            c.beginPath();
            c.moveTo(130, -175 + k * 14);
            c.bezierCurveTo(286, -115 + k * 13, 340, 130 - k * 6, 510, -61 + k * 8);
            path(null, k % 3 ? "#79689e59" : "#cabe9e66", 0.8);
          }
        });
      for (const r of [207, 214, 221, 240, 266, 320]) dot(500, 226, r, null, r === 221 ? "#dab686" : "#998bb445", r === 221 ? 1.6 : 0.7);
      for (let i = 0; i < 180; i++) local(500, 226, (i * T) / 180, () => line(0, 209, 0, i % 5 ? 212 : 219, i % 5 ? "#dcb48977" : "#dcb489", 1));
      for (const side of [-1, 1]) {
        const x = 500 + side * 346;
        dot(x, 219, 63, "#0b0a16", "#ad927766", 1);
        dot(x, 219, 54, null, "#ad927744", 1);
      }
      rect(53, 446, 894, 44, 9, "#100f1fee", "#504362");
      bins.forEach(([v, h], i) => {
        const a = (v / top) * 16;
        line(80 + 2 * i, 468 - a, 80 + 2 * i, 468 + a, h > brightness * 0.34 ? "#e8b398" : "#a38ed1", 1.35);
      });
    }
    // One triangular optical field is painted once, then reflected in every facet.
    const tile = document.createElement("canvas");
    tile.width = tile.height = 840;
    const g = tile.getContext("2d");
    const points = seq(62, (i) => [sin(i * 32.91), cos(i * 54.41), 0.14 + 0.86 * abs(sin(i * 6.7))]);
    function glass(phase, power, detail) {
      g.setTransform(2, 0, 0, 2, 420, 420);
      g.fillStyle = "#060b20";
      g.fillRect(-210, -210, 420, 420);
      g.globalCompositeOperation = "screen";
      // Faceted bands fill the gaps between the larger moving shards.
      for (let j = 0; j < 24; j++) {
        const r = 45 + j * 7,
          h = 0.08 + 0.09 * cos(phase + j / 4);
        g.save();
        g.rotate(phase * 0.25 + j * 0.22);
        g.beginPath();
        for (let i = 0; i <= 12; i++) {
          const a = (T * i) / 12;
          g.lineTo(r * cos(a), r * sin(a));
        }
        g.strokeStyle = "hsla(" + (200 + 110 * sin(j * 0.38 + phase)) + ",90%,67%," + max(0.03, h) + ")";
        g.lineWidth = 1 + (j % 4) * 0.45;
        g.stroke();
        g.restore();
      }
      for (const [i, [a, b, d]] of points.entries()) {
        const x = cos(phase * 0.82 + i * 2.47) * (38 + a * 145),
          y = sin(phase * 0.67 + i * 1.12) * (111 + b * 93);
        const r = (12 + size * 75 + power * 22) * d;
        const hue = [175, 252, 327, 26, 212, 151][i % 6] + detail * 36 + 45 * sin(phase + i * 0.34);
        g.save();
        g.translate(x, y);
        g.rotate(phase * (a + 0.5) + i);
        for (let j = 0; j < 5; j++) {
          const gradient = g.createLinearGradient(0, 0, r * 1.35, 0);
          gradient.addColorStop(0, "hsla(" + hue + ",90%,64%,.06)");
          gradient.addColorStop(0.73, "hsla(" + hue + ",90%," + (22 + 36 * d) + "%,.88)");
          gradient.addColorStop(1, "hsla(" + (hue + 50) + ",99%,84%,.8)");
          g.fillStyle = gradient;
          g.beginPath();
          g.moveTo(-r * 0.22, 0);
          g.lineTo(r * 1.35, 0);
          g.lineTo(0.36 * r, r * 0.89);
          g.closePath();
          g.fill();
          g.strokeStyle = "#f4ffff59";
          g.lineWidth = 0.55;
          g.stroke();
          g.rotate(T / 5);
        }
        g.restore();
      }
      g.globalCompositeOperation = "source-over";
    }
    function move(p) {
      if (!held) return;
      if (held.gem) {
        held.p = p;
        return;
      }
      if (held.scrub) angle = clamp((p.x - 80) / 840, 0, 0.99999);
      else {
        const a = Math.atan2(p.y - 226, p.x - 500),
          delta = a - held.a;
        angle += Math.atan2(sin(delta), cos(delta)) / T;
        held.a = a;
      }
    }
    return {
      start() {
        grains();
        timer = setInterval(grains, 23);
      },
      dispose() {
        clearInterval(timer);
      },
      down(p) {
        const a = shardBox.find((_, i) => hypot(p.x - gemX(i), p.y - 330) < 32);
        if (a) {
          held = { gem: a, p };
          return;
        }
        held = { a: Math.atan2(p.y - 226, p.x - 500), scrub: p.y > 439 };
        move(p);
      },
      move,
      up() {
        if (held?.gem) {
          const i = shardBox.indexOf(held.gem),
            p = held.p;
          const j = shardBox.findIndex((_, k) => hypot(p.x - gemX(k), p.y - 330) < 32);
          if (i === j) held.gem.on = !held.gem.on;
          else if (i >= 0 && j >= 0) [shardBox[i], shardBox[j]] = [shardBox[j], shardBox[i]];
        }
        held = null;
      },
      draw(dt) {
        if (!held && !freeze) angle += dt * spin;
        if (!backplate) backplate = workshopPaper(background);
        else c.drawImage(backplate, 0, 0, 1000, 500);
        const p = position(),
          [v, h] = bins[floor(p * bins.length)];
        const beat = exp(-14 * max(0, ac.currentTime - flash));
        const parts = active();
        if (!parts.length) glass(angle * T * 2.7, v / top, h / brightness);
        local(500, 226, angle * T, () => {
          dot(0, 0, 204, "#090819", "#e6c993", 2);
          c.save();
          c.beginPath();
          c.arc(0, 0, 201, 0, T);
          c.clip();
          for (let j = 0; j < mirrors; j++) {
            const s = T / mirrors;
            c.save();
            c.rotate((j + (j % 2)) * s);
            if (j % 2) c.scale(1, -1);
            c.beginPath();
            c.moveTo(0, 0);
            c.arc(0, 0, 205, -0.003, s + 0.003);
            c.closePath();
            c.clip();
            c.rotate(-s / 2);
            const a = parts[(cycle + min(j, mirrors - 1 - j)) % parts.length];
            c.drawImage(a?.texture || tile, -210, -210, 420, 420);
            if (a) {
              c.fillStyle = a.material[1] + "59";
              c.fillRect(-210, -210, 420, 420);
              for (let k = 0; k < a.facets; k++) line(0, 0, 210, 180 * sin(k * 4), a.material[1] + "80", 1.6);
            }
            const light = c.createLinearGradient(0, 0, 205, 0);
            light.addColorStop(0, "#b6f0ff42");
            light.addColorStop(0.44, "#6836cb12");
            light.addColorStop(1, "#edc2ff38");
            c.fillStyle = light;
            c.fillRect(-210, -210, 420, 420);
            if (j === lit) {
              c.fillStyle = "rgba(255,240,210," + beat * 0.17 + ")";
              c.fillRect(-210, -210, 420, 420);
            }
            c.restore();
          }
          c.restore();
          for (let i = 0; i < mirrors; i++)
            local(0, 0, (i * T) / mirrors, () => {
              line(0, 0, 201, 0, "#fff4eb73", 0.8);
              dot(204, 0, 3, i === lit ? "#fff" : "#deb67b");
            });
          glow(0, 0, 25, "#fff8de");
          dot(0, 0, 4, "#fff");
        });
        for (const [x, label, value] of [
          [154, "MIRRORS", mirrors],
          [846, "GRAIN", round(size * 1000) + " ms"],
        ]) {
          engraving(label, x, 195, "#edc3a1", 12);
          c.font = "italic 28px Georgia";
          c.textAlign = "center";
          c.fillStyle = "#fff0d9";
          c.fillText(value, x, 234);
        }
        shardBox.forEach(({ on, material: [name, color], facets }, i) => {
          const x = gemX(i);
          c.save();
          c.globalAlpha = on ? 1 : 0.38;
          if (on) glow(x, 330, 46, color + "69");
          const pts = seq(facets, (j) => [x + 26 * sin((j * T) / facets), 330 - 29 * cos((j * T) / facets)]);
          poly(pts, grad(x - 22, 308, x + 20, 357, "#fff", color, "#211836"), "#ffe7c1");
          pts.forEach(([u, v]) => line(x + 5, 324, u, v, "#fff9"));
          txt(name, x, 376, color, 13);
          c.restore();
        });
        if (held?.gem) dot(held.p.x, held.p.y, 21, held.gem.material[1], "#fff");
        const w = max(4, (size * 840) / span),
          x = 80 + p * 840;
        rect(x - w / 2, 450, w, 36, 2, "#ffce8888", "#ffe1a7");
        info(
          (parts.length ? parts.length + " active · " : "") +
            (span < buffer.duration ? "First 32 s · " : "") +
            (p * span).toFixed(2) +
            " s · " +
            (lit >= mirrors / 2 ? "Reverse" : "Forward"),
        );
      },
    };
  },
});
