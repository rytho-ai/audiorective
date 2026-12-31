import { timeMapOf } from "@audiorective/core";
import { Clock } from "@audiorective/clock";
import {
  ac,
  mount,
  button,
  slide,
  clamp,
  hypot,
  dist,
  max,
  sin,
  T,
  sqrt,
  cos,
  seq,
  random,
  abs,
  round,
  chime,
  c,
  dot,
  line,
  min,
  floor,
  tone,
  hz,
  info,
} from "./stage.js";
mount({
  tip: "Draw higher for higher notes. Erase a gap for a rest. Open Paper & editing to move a shape or start fresh.",
  make() {
    const paper = document.createElement("canvas"),
      g = paper.getContext("2d");
    paper.width = 2000;
    paper.height = 1000;
    g.scale(2, 2);
    let ink = false,
      color = 0,
      tracks = [],
      cur,
      width = 14,
      dirty = true,
      seed = 1;
    const pigments = ["#cc482d", "#245790", "#e39a18", "#24745d", "#593e67"];
    function rnd() {
      seed = (seed * 16807) % 2147483647;
      return seed / 2147483647;
    }
    let erasing = false,
      rubber = null,
      moving = false,
      grab = null;
    const history = [];
    const pens = ["Crayon", "Ink"].map((name, i) =>
      button(name, () => {
        erasing = false;
        erase.classList.remove("selected");
        moving = false;
        lift.classList.remove("selected");
        ink = !!i;
        pens.forEach((b, j) => b.classList.toggle("selected", i === j));
      }),
    );
    pens[0].classList.add("selected");
    const colors = pigments.map((z, i) => {
      const b = button("", () => {
        color = i;
        pens[0].click();
        colors.forEach((b, j) => (b.style.outline = j === i ? "2px solid white" : ""));
      });
      b.setAttribute("aria-label", ["Vermilion", "Ocean", "Gold", "Pine", "Violet"][i]);
      b.style.cssText = "background:" + z + ";width:32px;height:32px;padding:0";
      return b;
    });
    colors[0].style.outline = "2px solid white";
    slide("Width", 4, 36, 14, (v) => (width = v));
    const lift = button("Move", () => {
      erasing = false;
      erase.classList.remove("selected");
      moving = true;
      lift.classList.add("selected");
      pens.forEach((b) => b.classList.remove("selected"));
    });
    const erase = button("Erase", () => {
      moving = false;
      erasing = true;
      lift.classList.remove("selected");
      erase.classList.add("selected");
      pens.forEach((b) => b.classList.remove("selected"));
    });
    // Clip the centerline against a swept eraser. Keep the two sides separate
    // so neither the paint nor the playhead bridges an erased interval.
    function rub(p) {
      const a = rubber || p,
        dx = p.x - a.x,
        dy = p.y - a.y;
      rubber = p;
      tracks = tracks.flatMap((s) => {
        const radius = width + s.w / 2;
        function near(q, r) {
          const u = clamp(((q.x - a.x) * dx + (q.y - a.y) * dy) / (dx * dx + dy * dy || 1));
          return hypot(q.x - a.x - u * dx, q.y - a.y - u * dy) <= r;
        }
        if (!s.points.some((q, i) => near(q, radius + (i ? dist(q, s.points[i - 1]) : 0)))) return [s];
        const parts = [];
        let run = null,
          cut = false;
        for (let i = 0; i < s.points.length; i++) {
          const q = s.points[i],
            b = s.points[i - 1] || q;
          const count = Math.max(1, Math.ceil(dist(b, q) / 3));
          for (let j = 1; j <= count; j++) {
            const v = j === count ? q : pt(b.x + ((q.x - b.x) * j) / count, b.y + ((q.y - b.y) * j) / count);
            if (near(v, radius)) {
              cut = true;
              run = null;
              continue;
            }
            if (!run) {
              run = [];
              parts.push({ ...s, points: run });
            }
            run.push(v);
          }
        }
        if (cut) dirty = true;
        return cut ? parts : [s];
      });
    }
    function save() {
      history.push(tracks.slice());
      if (history.length > 40) history.shift();
    }
    button("Undo", () => {
      if (history.length) tracks = history.pop();
      dirty = true;
    });
    button("New sheet", () => {
      save();
      tracks = [];
      dirty = true;
      head = 0;
    });
    function stroke(points, col, w, brush = false) {
      const s = { points, col, w, brush, seed: tracks.length * 317 + 7 };
      tracks.push(s);
      dirty = true;
      return s;
    }
    function paint(s, start = 0) {
      const { points: p, col, w, brush } = s;
      seed = s.seed + start;
      g.fillStyle = col;
      for (let i = start; i < p.length; i++) {
        const a = p[i - 1] || p[i],
          b = p[i],
          len = max(1, Math.ceil(dist(a, b) / 1.3));
        for (let j = 1; j <= len; j++) {
          const x = a.x + ((b.x - a.x) * j) / len,
            y = a.y + ((b.y - a.y) * j) / len;
          const r = w * (brush ? 0.16 + 0.56 / (1 + len * 0.11) + 0.13 * sin(i * 0.3) : 0.51);
          if (brush) {
            for (let k = 0; k < 4; k++) {
              g.globalAlpha = k ? 0.19 : 0.039;
              g.beginPath();
              g.ellipse(x + rnd() * 1.3, y + rnd() * 1.2, r * (k ? 0.8 : 1.5), r * (k ? 1.12 : 1.8), 0.48, 0, T);
              g.fill();
            }
          } else {
            g.globalAlpha = 0.23 + rnd() * 0.61;
            for (let k = 0; k < r * 2.1; k++) {
              const a = rnd() * T,
                d = sqrt(rnd()) * r;
              g.fillRect(x + d * cos(a), y + d * sin(a), 0.6 + rnd() * 1.4, 0.6 + rnd() * 1.6);
            }
          }
        }
      }
      g.globalAlpha = 1;
    }
    function redraw() {
      seed = 98;
      g.fillStyle = "#faf2db";
      g.fillRect(0, 0, 1000, 500);
      g.fillStyle = "#ad875632";
      for (let i = 0; i < 28000; i++) g.fillRect(rnd() * 1000, rnd() * 500, 0.6 + rnd() * 2, 0.54);
      tracks.forEach((s) => {
        if (!grab?.items.includes(s)) paint(s);
      });
      dirty = false;
    }
    const pt = (x, y) => ({ x, y });
    // A hand-drawn sunrise. Each contour is also a playable stroke.
    for (let r = 5; r < 48; r += 7)
      stroke(
        seq(80, (i) => pt(716 + r * cos((T * i) / 79), 124 + r * sin((T * i) / 79))),
        pigments[0],
        10,
      ).sun = true;
    for (let j = 0; j < 3; j++)
      stroke(
        seq(166, (i) => pt(i * 6, 268 + j * 53 - 87 * sin(i * 0.045 + j * 2) - 28 * cos(i * 0.13 + j) + random() * 4)),
        ["#799084", "#455e68", "#1a3034"][j],
        20 + j * 6,
        true,
      );
    for (let j = 0; j < 9; j++)
      stroke(
        seq(25, (i) => pt(130 + ((j * 163) % 710) + i * 5, 388 + j * 10 + sin(i * 0.4 + j) * 3)),
        j % 2 ? pigments[1] : pigments[2],
        5,
      );
    for (let x of [365, 402, 440])
      stroke(
        seq(24, (i) => pt(x + i * 1.4, 119 + 0.24 * abs(12 - i) ** 1.6 + 22 * sin(x))),
        "#25272a",
        5,
        true,
      );
    // The scan line crosses the page in ten beats and plays every quarter beat. A stroke also sounds where it begins.
    const PAGE_BEATS = 10,
      STEP = 0.25,
      xOf = (beat) => ((beat % PAGE_BEATS) * 1000) / PAGE_BEATS;
    const transport = new Clock({ context: ac, bpm: (60 * 122 * PAGE_BEATS) / 1000, meter: [PAGE_BEATS, 4] });
    transport.attach({
      schedule(window, timing) {
        for (const { when, pulse } of transport.clicks(window, { pulse: STEP })) {
          const x = xOf(pulse * STEP);
          for (const hit of crossings(x)) play(hit, x, when);
        }
        const { start, end } = window.beat;
        for (const s of tracks) {
          const x = s.points[0].x,
            at = (x * PAGE_BEATS) / 1000;
          if (x < 0 || x >= 1000 || x % (xOf(STEP) || 1) === 0 || grab?.items.includes(s)) continue;
          for (let page = max(0, floor((start - at) / PAGE_BEATS)); page * PAGE_BEATS + at < end; page++) {
            const beat = page * PAGE_BEATS + at;
            if (beat >= start) play({ s, n: pitch(s.points[0].y) }, x, timing.beatToTime(beat));
          }
        }
      },
    });
    function play({ s, n }, x, when) {
      const vol = 0.078 + s.w * 0.002,
        pan = x / 650 - 0.77,
        delay = max(0, when - ac.currentTime);
      tone(hz(n), s.brush ? 1.6 : 0.51, vol, s.brush ? "sine" : "triangle", pan, 0, delay);
      tone(hz(n) * 2.002, 0.26, vol * 0.29, "sine", pan, 0, delay);
    }
    /** The strokes under the scan line at `x`, one for each pitch. */
    function crossings(x) {
      const hits = new Map();
      for (const s of tracks) {
        if (grab?.items.includes(s)) continue;
        s.points.forEach((b, i) => {
          const a = s.points[i - 1] || b;
          if (x < min(a.x, b.x) - 2 || x > max(a.x, b.x) + 2) return;
          const y = a.y + (b.y - a.y) * clamp((x - a.x) / (b.x - a.x || 1)),
            n = pitch(y);
          if (!hits.has(n)) hits.set(n, { s, n, y });
        });
      }
      return hits.values();
    }
    const piece = document.createElement("canvas");
    piece.width = paper.width;
    piece.height = paper.height;
    const pitch = (y) => clamp(round((500 - y) / 42), 0, 12);
    function pickup(p) {
      const hit = tracks
        .slice()
        .reverse()
        .find((s) =>
          s.points.some((b, i) => {
            const a = s.points[i - 1] || b,
              dx = b.x - a.x,
              dy = b.y - a.y;
            const u = clamp(((p.x - a.x) * dx + (p.y - a.y) * dy) / (dx * dx + dy * dy || 1));
            return hypot(p.x - a.x - u * dx, p.y - a.y - u * dy) < s.w / 2 + 12;
          }),
        );
      if (!hit) return;
      const items = hit.sun ? tracks.filter((s) => s.sun) : [hit];
      grab = { items, p, x: 0, y: 0, n: pitch(p.y) };
      g.clearRect(0, 0, 1000, 500);
      items.forEach((s) => paint(s));
      const ctx = piece.getContext("2d");
      ctx.clearRect(0, 0, 2000, 1000);
      ctx.drawImage(paper, 0, 0);
      dirty = true;
      chime(grab.n, 0.13);
    }
    function move(p) {
      if (rubber) return rub(p);
      if (grab) {
        grab.x = p.x - grab.p.x;
        grab.y = p.y - grab.p.y;
        const n = pitch(p.y);
        if (n !== grab.n) {
          grab.n = n;
          chime(n, 0.09);
        }
        return;
      }
      if (cur && dist(cur.points.at(-1), p) > 1) {
        cur.points.push(p);
        paint(cur, cur.points.length - 1);
      }
    }
    return {
      start() {
        transport.start(ac.currentTime + 0.05);
        transport.refresh();
      },
      dispose() {
        transport.dispose();
      },
      down(p) {
        if (erasing) {
          save();
          return rub(p);
        }
        if (moving) return pickup(p);
        save();
        cur = stroke([p], ink ? "#182328" : pigments[color], width, ink);
        chime(round((500 - p.y) / 42), 0.13);
      },
      move,
      up() {
        cur = null;
        rubber = null;
        if (!grab) return;
        const { items, x, y } = grab;
        if (x || y) {
          save();
          tracks = tracks.map((s) => (items.includes(s) ? { ...s, points: s.points.map((a) => pt(a.x + x, a.y + y)) } : s));
        }
        grab = null;
        dirty = true;
      },
      draw() {
        if (dirty) redraw();
        c.drawImage(paper, 0, 0, 1000, 500);
        if (grab) {
          c.save();
          c.shadowColor = "#4d291976";
          c.shadowBlur = 14;
          c.shadowOffsetY = 8;
          c.drawImage(piece, grab.x, grab.y, 1000, 500);
          c.restore();
        }
        if (rubber) dot(rubber.x, rubber.y, width, "#fffdf9aa", "#704938", 1.5);
        const head = xOf(max(0, transport.timeline.timeToBeat(timeMapOf(ac).heard)));
        line(head, 0, head, 500, "#be3c31", 1.3);
        for (const { s, y } of crossings(head)) dot(head, y, 6, "#fffbea", s.col, 2);
        info(grab ? Math.round(hz(grab.n)) + " Hz" : tracks.length + " strokes");
      },
    };
  },
});
