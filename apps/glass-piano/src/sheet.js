// The page on the music desk: the piece that is played, engraved from its score. Four bars a system, two systems a page.
const LINE = 11;
/** How many white keys a note lies above C0. */
const degree = (n) => Math.floor(n / 12) * 7 + [0, 0, 1, 1, 2, 3, 3, 4, 4, 5, 5, 6][n % 12] - 7;
/** The lowest line of each stave: E4 for the right hand, G2 for the left. */
const BASE = [degree(43), degree(64)];

function clef(g, x, y, treble) {
  g.lineWidth = 3;
  g.beginPath();
  if (treble) {
    // round the second line, up over the stave and straight down through it
    g.moveTo(x + 13, y - LINE * 1.7);
    g.bezierCurveTo(x + 3, y - LINE * 2, x + 2, y - LINE * 0.2, x + 14, y - LINE * 0.1);
    g.bezierCurveTo(x + 30, y - LINE * 0.1, x + 28, y - LINE * 2.5, x + 12, y - LINE * 2.4);
    g.bezierCurveTo(x - 8, y - LINE * 1.9, x - 3, y - LINE * 0.4, x + 3, y + 1);
    g.moveTo(x - 2, y - LINE * 1.3);
    g.bezierCurveTo(x - 1, y - LINE * 3.4, x + 24, y - LINE * 3.8, x + 18, y - LINE * 5.6);
    g.bezierCurveTo(x + 12, y - LINE * 6, x + 8, y - LINE * 4.4, x + 11, y - LINE * 3);
    g.lineTo(x + 17, y + LINE * 0.9);
    g.bezierCurveTo(x + 17, y + LINE * 1.9, x + 4, y + LINE * 1.8, x + 6, y + LINE);
    g.stroke();
  } else {
    g.arc(x + 5, y - LINE * 3, 3.5, 0, 7);
    g.fill();
    g.beginPath();
    g.moveTo(x + 2, y - LINE * 3);
    g.bezierCurveTo(x + 2, y - LINE * 4.4, x + 23, y - LINE * 4.4, x + 23, y - LINE * 2.6);
    g.bezierCurveTo(x + 23, y - LINE * 1.2, x + 10, y - LINE * 0.4, x, y - 1);
    g.stroke();
    for (const dy of [2.5, 3.5]) {
      g.beginPath();
      g.arc(x + 30, y - LINE * dy, 2.4, 0, 7);
      g.fill();
    }
  }
}

function sharpSign(g, x, y) {
  g.fillRect(x + 2, y - 13, 1.8, 26);
  g.fillRect(x + 7, y - 14, 1.8, 26);
  for (const dy of [-5, 4]) {
    g.beginPath();
    g.moveTo(x - 1, y + dy + 1.5);
    g.lineTo(x + 12, y + dy - 2);
    g.lineWidth = 3;
    g.stroke();
  }
}

/** One hand's notes of one bar: heads, stems, beams and the short lines above and below the stave. */
function bar(g, notes, h, x0, step, y) {
  const at = (n) => y - ((degree(n) - BASE[h]) * LINE) / 2,
    where = (a) => x0 + (a.start % 8) * step;
  // struck together they share a stem
  const chords = [...new Set(notes.map((a) => a.start))].map((start) => notes.filter((a) => a.start === start).sort((a, b) => a.n - b.n));
  const beams = new Map();
  for (const c of chords) {
    const eighth = c[0].len < 1,
      key = eighth ? `beam${Math.floor((c[0].start % 8) / 4)}` : `own${c[0].start}`;
    if (!beams.has(key)) beams.set(key, []);
    beams.get(key).push(c);
  }
  for (const group of beams.values()) {
    const all = group.flat(),
      eighths = all[0].len < 1,
      // stems go down from what lies above the middle line
      down = all.reduce((s, a) => s + degree(a.n) - BASE[h] - 4, 0) > 0,
      way = down ? 1 : -1,
      side = down ? -6.2 : 6.2;
    const first = group[0],
      last = group.at(-1),
      tip = (c) => (down ? at(c[0].n) : at(c.at(-1).n)) + way * LINE * 3.4;
    // a beam leans with its notes, gently, and stays clear of all of them
    const lean = eighths && group.length > 1 ? Math.max(-14, Math.min(14, tip(last) - tip(first))) / (where(last[0]) - where(first[0])) : 0,
      line = (c) => lean * (where(c[0]) - where(first[0])),
      base = down ? Math.max(...group.map((c) => tip(c) - line(c))) - LINE * 0.6 : Math.min(...group.map((c) => tip(c) - line(c))) + LINE * 0.6;
    for (const c of group) {
      const x = where(c[0]),
        end = eighths ? base + line(c) : tip(c),
        from = down ? at(c.at(-1).n) : at(c[0].n);
      for (const a of c) {
        const p = degree(a.n) - BASE[h];
        for (let l = -2; l >= p; l -= 2) g.fillRect(x - 12, y - (l * LINE) / 2 - 1, 24, 2);
        for (let l = 10; l <= p; l += 2) g.fillRect(x - 12, y - (l * LINE) / 2 - 1, 24, 2);
        g.beginPath();
        g.ellipse(x, at(a.n), 7.2, 4.9, -0.38, 0, Math.PI * 2);
        if (a.len > 3) {
          g.lineWidth = 2.6;
          g.stroke();
        } else g.fill();
      }
      g.fillRect(x + side - 1, Math.min(from, end), 2, Math.abs(end - from));
    }
    if (eighths && group.length > 1) {
      const [a, b] = [where(first[0]) + side - 1, where(last[0]) + side + 1];
      g.beginPath();
      g.moveTo(a, base);
      g.lineTo(b, base + line(last));
      g.lineTo(b, base + line(last) - way * 6);
      g.lineTo(a, base - way * 6);
      g.fill();
    }
  }
}

/** Draws the piece on an open sheet. `sharp`: it has an F sharp in its key. */
export function drawSheet(canvas, score, title, sharp) {
  const g = canvas.getContext("2d"),
    { width: w, height: h } = canvas;
  g.fillStyle = "#efe8d6";
  g.fillRect(0, 0, w, h);
  // the fold in the middle
  const fold = g.createLinearGradient(w / 2 - 90, 0, w / 2 + 90, 0);
  for (const [at, color] of [[0, "#6b5b4000"], [0.5, "#6b5b4066"], [0.52, "#6b5b4030"], [1, "#6b5b4000"]]) fold.addColorStop(at, color); // prettier-ignore
  g.fillStyle = fold;
  g.fillRect(w / 2 - 90, 0, 180, h);
  g.fillStyle = g.strokeStyle = "#26211c";
  g.lineCap = "round";
  g.textAlign = "center";
  g.font = "44px Georgia, serif";
  g.fillText(title, w / 4, 84);
  for (let system = 0; system < 4; system++) {
    const right = system >= 2,
      x = (right ? w / 2 : 0) + 76,
      long = w / 2 - 136,
      top = (system % 2) * 392 + (right ? 150 : 190),
      // the lowest line of the treble and of the bass stave
      lines = [top + LINE * 4 + 132, top + LINE * 4];
    for (const y of lines) for (let l = 0; l < 5; l++) g.fillRect(x, y - l * LINE - 0.8, long, 1.6);
    const height = lines[0] - top;
    g.fillRect(x - 1, top, 2, height);
    // the brace
    g.lineWidth = 5;
    g.beginPath();
    g.moveTo(x - 8, top);
    g.quadraticCurveTo(x - 22, top + height * 0.3, x - 20, top + height / 2);
    g.quadraticCurveTo(x - 22, top + height * 0.7, x - 8, top + height);
    g.stroke();
    clef(g, x + 12, lines[1], true);
    clef(g, x + 12, lines[0], false);
    let from = x + 58;
    if (sharp) {
      sharpSign(g, from, lines[1] - LINE * 4);
      sharpSign(g, from, lines[0] - LINE * 3);
      from += 20;
    }
    if (!system) {
      g.font = "bold 30px Georgia, serif";
      for (const y of lines) for (const dy of [0.05, 2.05]) g.fillText("4", from + 12, y - LINE * dy);
      from += 32;
    }
    const wide = (x + long - from) / 4;
    for (let b = 0; b < 4; b++) {
      const n = system * 4 + b,
        x0 = from + b * wide,
        step = (wide - 34) / 8;
      for (const hand of [0, 1])
        bar(
          g,
          score.filter((a) => a.h === hand && Math.floor(a.start / 8) === n),
          hand,
          x0 + 24,
          step,
          lines[hand],
        );
      const end = n === 15;
      g.fillRect(x0 + wide - (end ? 9 : 1), top, 2, height);
      if (end) g.fillRect(x0 + wide - 5, top, 5, height);
    }
  }
}
