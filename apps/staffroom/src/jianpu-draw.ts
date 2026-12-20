/**
 * Drawing numbered notation (jianpu): turns what `layoutJianpu` computed into SVG, in the same page VexFlow draws the staff in.
 * VexFlow cannot draw it, so this file does: digits, octave dots, underlines, dashes, augmentation dots, accidentals, tuplet brackets,
 * ties and slurs. It never lays anything out itself: the caller says where each element's column is (the x VexFlow gave the same note), so
 * the numbers stand exactly where the staff's notes would, and the playhead, selection and system breaks keep working.
 *
 * Reads: nothing but its arguments. Every mark it makes carries a `jp-*` class and `data-*` fields, which the browser tests read.
 */
import type { JianpuElement, JianpuMeasure, JianpuPitch } from "@audiorective/score";

const NS = "http://www.w3.org/2000/svg";
export const DIGIT_SIZE = 17;
/** Height of a digit above its baseline and the width one takes, in pixels (Inter numerals at DIGIT_SIZE). */
const CAP = 12.2;
export const DIGIT_W = 10;
/** One line of numbers under another: voice 2 sits this far below voice 1. */
export const VOICE_GAP = 36;
const UL_FIRST = 3.2;
const UL_STEP = 3.6;
const DOT_R = 1.45;
const DOT_STEP = 4.6;
const STACCATO_H = 7;
const TENUTO_H = 6;
const ACCENT_H = 8;
const FERMATA_H = 10;
const VIBRATO_H = 7;
const TEXT_H = 12;
const FONT = "Inter, 'Noto Sans TC', 'Helvetica Neue', Arial, sans-serif";

const el = <K extends keyof SVGElementTagNameMap>(name: K, attrs: Record<string, string | number>, parent: Element): SVGElementTagNameMap[K] => {
  const node = document.createElementNS(NS, name);
  // The page's SVG may carry a stroke from VexFlow's context: filled marks (text, dots) must not inherit it.
  if (name === "text" || name === "circle") node.setAttribute("stroke", "none");
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, String(v));
  parent.appendChild(node);
  return node;
};

const dotsAbove = (p: JianpuPitch) => Math.max(0, p.octave);
const dotsBelow = (p: JianpuPitch) => Math.max(0, -p.octave);
/** The gap from the digit above to the digit under it in a chord: room for the upper one's low dots and this one's high dots. */
const chordStep = (upper: JianpuPitch, lower: JianpuPitch) => 16 + DOT_STEP * (dotsBelow(upper) + dotsAbove(lower));

/**
 * The marks written on a note that a numbered line draws above its digit: the articulations the staff draws (staccato, tenuto, accent,
 * fermata), the guitar techniques (a bend, vibrato, a slide or legato to the next note, palm muting) and the text of any other mark.
 * The caller reads them from the song's marks; this file only draws them.
 */
export type JpMarks = {
  staccato?: boolean;
  tenuto?: boolean;
  accent?: boolean;
  fermata?: boolean;
  bend?: 1 | 2;
  vibrato?: boolean;
  slide?: boolean;
  legato?: boolean;
  pm?: boolean;
  /** The `describe` text of marks that have no drawing (a chord symbol, an ornament). */
  text?: string;
};

/** The height a stack of marks takes above a digit's top, in pixels. */
export function marksHeight(m: JpMarks | undefined): number {
  if (!m) return 0;
  let h = 0;
  if (m.staccato) h += STACCATO_H;
  if (m.tenuto) h += TENUTO_H;
  if (m.accent) h += ACCENT_H;
  if (m.fermata) h += FERMATA_H;
  if (m.bend) h += TEXT_H;
  if (m.vibrato) h += VIBRATO_H;
  if (m.pm) h += TEXT_H;
  if (m.text) h += TEXT_H;
  return h ? h + 2 : 0;
}

/** How far the numbers of one element rise above its baseline (a chord's upper digits and their dots; the top digit's own dots count). */
export function elementReach(e: JianpuElement): number {
  let up = 0;
  for (let i = 0; i < e.pitches.length - 1; i++) up += chordStep(e.pitches[i], e.pitches[i + 1]);
  return up;
}

/** How far the ink of one element reaches below its baseline: its underlines, or the octave dots under the lowest digit. */
export function elementDepth(e: JianpuElement): number {
  const low = e.pitches[e.pitches.length - 1];
  const underDepth = e.underlines ? UL_FIRST + (e.underlines - 1) * UL_STEP + 3.4 : 0;
  const dots = dotsBelow(low);
  return dots ? 3.4 + underDepth + (dots - 1) * DOT_STEP + DOT_R : e.underlines ? UL_FIRST + (e.underlines - 1) * UL_STEP + 1 : 0;
}

/**
 * The room a numbered line of these measures needs: above its baseline (chord stacks, and the marks over the tallest) and below the
 * first voice (a second voice), and `down`, how far the ink reaches under the lowest voice's baseline (underlines and dots below).
 * `marksOf` gives the marks of an element, to count their height.
 */
export function jianpuReach(
  measures: readonly JianpuMeasure[],
  marksOf?: (e: JianpuElement) => JpMarks | undefined,
): { up: number; two: boolean; down: number } {
  let up = 0;
  let down = 0;
  let two = false;
  for (const m of measures) {
    if (m.voices.length > 1) two = true;
    for (const v of m.voices)
      for (const e of v.elements) {
        up = Math.max(up, elementReach(e) + marksHeight(marksOf?.(e)));
        down = Math.max(down, elementDepth(e));
      }
  }
  return { up, two, down };
}

/** One drawn element, kept for the ties and slurs that are drawn once every system exists. */
export type Placed = {
  el: JianpuElement;
  /** The note IDs of the element's pitches, in the order its digits are drawn (highest first); empty for a rest. */
  ids: string[];
  /** Where each digit is (its vertical middle), same order as `ids`; a rest has one. */
  ys: number[];
  x: number;
  y0: number;
  /** The highest ink of the element: where an arc or bracket above it must clear. */
  top: number;
  /** The marks drawn on it that join it to a later element (a slide, legato, palm muting): the links pass reads them. */
  marks?: JpMarks;
  voice: number;
  system: number;
  /** The left and right end of the staff it is drawn on, for an arc that goes on past a system break. */
  left: number;
  right: number;
};

export type MeasureArgs = {
  svg: SVGElement;
  measure: JianpuMeasure;
  system: number;
  /** Column x of each element, by `JianpuElement.id`. */
  xs: ReadonlyMap<string, number>;
  /** Where the bar starts and ends in ticks, and the x of its two ends (for dashes and a rest of a bar). */
  bar: { start: number; ticks: number; left: number; right: number };
  /** The staff's own left and right ends on the page (for arcs that continue). */
  staff: { left: number; right: number };
  /** Baseline of voice 1; voice 2 is `VOICE_GAP` lower. */
  y0: number;
  ink: string;
  colorOf: (ids: readonly string[], rest: boolean) => string;
  /** The marks written on an element (by its note IDs), drawn above its digit. Absent: none. */
  marksOf?: (e: JianpuElement, ids: readonly string[]) => JpMarks | undefined;
  part: number;
  row: number;
};

/** Where a position in ticks falls on a line, by the columns of the voice's own elements (and the bar's two ends). */
function interpolate(points: readonly { t: number; x: number }[], t: number): number {
  for (let i = 0; i < points.length - 1; i++) {
    const a = points[i];
    const b = points[i + 1];
    if (t >= a.t && t <= b.t) return a.x + ((t - a.t) / (b.t - a.t || 1)) * (b.x - a.x);
  }
  return points[points.length - 1].x;
}

const TICKS_PER_QUARTER = 48;

/** Draw one measure of a numbered line (voice 1, and voice 2 under it) and return what was placed. */
export function drawJianpuMeasure(a: MeasureArgs): Placed[] {
  const placed: Placed[] = [];
  const g = el("g", { class: "jp-measure", "data-part": a.part, "data-measure": a.measure.index, "data-row": a.row }, a.svg);
  for (const voice of a.measure.voices) {
    const y0 = a.y0 + (voice.voice === 2 ? VOICE_GAP : 0);
    // A rest longer than a beat comes as one element per beat (`piece`); only the first has a column of its own from the staff.
    const span = new Map<string, number>();
    for (const e of voice.elements) if (e.piece) span.set(e.piece.of, (span.get(e.piece.of) ?? 0) + e.length);
    const els = voice.elements.filter((e) => a.xs.has(e.piece?.of ?? e.id));
    const barRest = (e: JianpuElement) => e.rest && (e.piece ? span.get(e.piece.of) : e.length) === a.bar.ticks;
    /** The pieces of a bar's rest are spread evenly along the bar, the first at its start. */
    const spread = (e: JianpuElement) => a.bar.left + ((a.bar.right - a.bar.left) * (e.start - a.bar.start)) / a.bar.ticks;
    const own = (e: JianpuElement) => (barRest(e) ? (e.piece ? spread(e) : a.bar.left) : a.xs.get(e.id)!);
    const owned = els.filter((e) => !e.piece || (e.piece.index === 0 && !barRest(e)));
    const points = [...owned.map((e) => ({ t: e.start, x: own(e) })), { t: a.bar.start + a.bar.ticks, x: a.bar.right }].sort((p, q) => p.t - q.t);
    const xOf = (e: JianpuElement) =>
      e.piece && (e.piece.index > 0 || barRest(e)) ? (barRest(e) ? spread(e) : interpolate(points, e.start)) : own(e);

    // Digits, accidentals, octave dots, dashes and augmentation dots, element by element.
    for (const e of els) {
      const x = xOf(e);
      const ids = e.pitches.map((p) => p.noteId).filter((id): id is string => !!id);
      const color = a.colorOf(ids, e.rest);
      const group = el(
        "g",
        {
          class: "jp-el",
          "data-id": e.id,
          "data-start": e.start,
          "data-voice": voice.voice,
          "data-x": x.toFixed(1),
          ...(e.rest ? { "data-rest": 1 } : {}),
        },
        g,
      );
      const ys: number[] = [];
      let base = y0;
      let top = y0 - CAP;
      const lowest = e.pitches.length - 1;
      // The lowest digit sits on the baseline; each one above it is a chord step higher.
      for (let i = lowest; i >= 0; i--) {
        const p = e.pitches[i];
        if (i < lowest) base -= chordStep(p, e.pitches[i + 1]);
        ys.unshift(base - CAP / 2);
        const t = el(
          "text",
          {
            class: "jp-digit",
            x,
            y: base,
            "text-anchor": "middle",
            fill: color,
            "font-family": FONT,
            "font-size": DIGIT_SIZE,
            "font-weight": 500,
            "data-degree": p.degree,
            "data-octave": p.octave,
          },
          group,
        );
        t.textContent = String(p.degree);
        if (p.accidental) {
          const mark =
            p.accidental === "sharp"
              ? "♯"
              : p.accidental === "flat"
                ? "♭"
                : p.accidental === "natural"
                  ? "♮"
                  : p.accidental === "double-sharp"
                    ? "𝄪"
                    : "𝄫";
          const acc = el(
            "text",
            {
              class: "jp-acc",
              x: x - DIGIT_W / 2 - 1.5,
              y: base - 3.5,
              "text-anchor": "end",
              fill: color,
              "font-family": FONT,
              "font-size": 11.5,
              "data-accidental": p.accidental,
            },
            group,
          );
          acc.textContent = mark;
        }
        // Octave dots: above the digit, or below its underlines (the lowest digit) or just under it (the others).
        const above = dotsAbove(p);
        for (let d = 0; d < above; d++)
          el("circle", { class: "jp-oct", cx: x, cy: base - CAP - 3.6 - d * DOT_STEP, r: DOT_R, fill: color, "data-dir": "up" }, group);
        const below = dotsBelow(p);
        const underDepth = i === lowest && e.underlines ? UL_FIRST + (e.underlines - 1) * UL_STEP + 3.4 : 0;
        for (let d = 0; d < below; d++)
          el("circle", { class: "jp-oct", cx: x, cy: base + 3.4 + underDepth + d * DOT_STEP, r: DOT_R, fill: color, "data-dir": "down" }, group);
        if (i === 0) top = base - CAP - (above ? 3.6 + (above - 1) * DOT_STEP + DOT_R : 0);
      }
      const marks = a.marksOf?.(e, ids);
      if (marks) top = drawMarks(group, marks, x, top, color);
      // Dashes sit where the next beats fall; an augmentation dot follows the number (or the last dash).
      let end = x + DIGIT_W / 2;
      for (let k = 1; k <= e.dashes; k++) {
        const dx = interpolate(points, e.start + k * TICKS_PER_QUARTER);
        end = dx + 4.5;
        el(
          "line",
          { class: "jp-dash", x1: dx - 4.5, x2: dx + 4.5, y1: y0 - CAP / 2 + 0.5, y2: y0 - CAP / 2 + 0.5, stroke: color, "stroke-width": 1.5 },
          group,
        );
      }
      for (let d = 0; d < e.dots; d++) el("circle", { class: "jp-aug", cx: end + 3.5 + d * 5, cy: y0 - 3.5, r: DOT_R + 0.1, fill: color }, group);
      placed.push({
        el: e,
        ids,
        ys,
        x,
        y0,
        top,
        ...(marks ? { marks } : {}),
        voice: voice.voice,
        system: a.system,
        left: a.staff.left,
        right: a.staff.right,
      });
    }

    // Underlines: the first runs under a whole group (a beat), the second under the stretch of it that has two, and so on.
    for (let level = 1; level <= 4; level++) {
      let from: JianpuElement | undefined;
      let last: JianpuElement | undefined;
      const flush = () => {
        if (!from || !last) return;
        const startX = xOf(from) - DIGIT_W / 2 - 0.6;
        const endX = xOf(last) + DIGIT_W / 2 + 0.6 + (last.dots && !last.dashes ? 5 : 0);
        el(
          "line",
          {
            class: "jp-ul",
            "data-level": level,
            "data-group": from.group ?? "",
            x1: startX,
            x2: endX,
            y1: y0 + UL_FIRST + (level - 1) * UL_STEP,
            y2: y0 + UL_FIRST + (level - 1) * UL_STEP,
            stroke: a.ink,
            "stroke-width": 1.2,
          },
          g,
        );
        from = last = undefined;
      };
      for (const e of els) {
        if (e.underlines >= level && e.group && from && last && from.group === e.group && last.start + last.length === e.start) last = e;
        else {
          flush();
          if (e.underlines >= level && e.group) from = last = e;
        }
      }
      flush();
    }

    // Tuplet brackets over the digits, with the number in a gap in the middle.
    for (const tuplet of voice.tuplets) {
      const members = voice.elements.slice(tuplet.from, tuplet.to + 1).filter((e) => a.xs.has(e.id));
      if (!members.length) continue;
      const mine = placed.filter((p) => members.includes(p.el));
      const x1 = Math.min(...mine.map((p) => p.x)) - DIGIT_W / 2;
      const x2 = Math.max(...mine.map((p) => p.x)) + DIGIT_W / 2;
      const y = Math.min(...mine.map((p) => p.top)) - 6;
      const mid = (x1 + x2) / 2;
      const label = String(tuplet.actual);
      const ink = a.ink;
      const gapHalf = 5;
      const d = `M${x1},${y + 4} V${y} H${mid - gapHalf} M${mid + gapHalf},${y} H${x2} V${y + 4}`;
      el("path", { class: "jp-tuplet", d, fill: "none", stroke: ink, "stroke-width": 1, "data-id": tuplet.id }, g);
      const text = el(
        "text",
        {
          class: "jp-tuplet-n",
          x: mid,
          y: y + 3.5,
          "text-anchor": "middle",
          fill: ink,
          "font-family": FONT,
          "font-size": 10.5,
          "font-style": "italic",
        },
        g,
      );
      text.textContent = label;
      // Whatever sits above the numbers (an arc) must clear the bracket.
      for (const p of mine) p.top = Math.min(p.top, y - 1);
    }
  }
  return placed;
}

/**
 * Draw the marks of one element above its digit, nearest first: staccato wedge, tenuto, accent, fermata, then the guitar marks and text.
 * `top` is the highest ink of the digit and its octave dots; returns the new top, so ties, slurs and brackets clear the marks.
 */
function drawMarks(g: Element, m: JpMarks, x: number, top: number, color: string): number {
  let y = top - 2;
  const path = (d: string, extra: Record<string, string | number>) => el("path", { class: "jp-mark", fill: "none", stroke: color, ...extra, d }, g);
  const text = (content: string, cls: string, size: number, style?: Record<string, string | number>) => {
    const t = el("text", { class: cls, x, y: y - 2.5, "text-anchor": "middle", fill: color, "font-family": FONT, "font-size": size, ...style }, g);
    t.textContent = content;
    y -= TEXT_H;
  };
  if (m.staccato) {
    // A small solid wedge, point down, over the digit: the jianpu staccato.
    path(`M${x - 2.6},${y - 5.5} L${x + 2.6},${y - 5.5} L${x},${y - 0.8} Z`, {
      class: "jp-mark jp-staccato",
      fill: color,
      stroke: "none",
      "data-mark": "staccato",
    });
    y -= STACCATO_H;
  }
  if (m.tenuto) {
    path(`M${x - 4},${y - 3} H${x + 4}`, { class: "jp-mark jp-tenuto", "stroke-width": 1.5, "data-mark": "tenuto" });
    y -= TENUTO_H;
  }
  if (m.accent) {
    path(`M${x - 4.5},${y - 7} L${x + 4.5},${y - 4} L${x - 4.5},${y - 1}`, {
      class: "jp-mark jp-accent",
      "stroke-width": 1.3,
      "data-mark": "accent",
    });
    y -= ACCENT_H;
  }
  if (m.fermata) {
    // The bird's eye: an arc with a dot under its crown, over everything else.
    path(`M${x - 7.5},${y - 1} A7.5,7.5 0 0 1 ${x + 7.5},${y - 1}`, { class: "jp-mark jp-fermata", "stroke-width": 1.3, "data-mark": "fermata" });
    el("circle", { class: "jp-mark jp-fermata-dot", cx: x, cy: y - 3, r: 1.4, fill: color, "data-mark": "fermata" }, g);
    y -= FERMATA_H;
  }
  if (m.bend) text(m.bend === 1 ? "↗ ½" : "↗ full", "jp-mark jp-bend", 10);
  if (m.vibrato) {
    path(`M${x - 7},${y - 2.5} q1.75,-3.5 3.5,0 t3.5,0 t3.5,0 t3.5,0`, { class: "jp-mark jp-vibrato", "stroke-width": 1.1, "data-mark": "vibrato" });
    y -= VIBRATO_H;
  }
  // Palm muting is one label and a dashed line over the whole run, drawn with the links; here only its room is kept.
  if (m.pm) y -= TEXT_H;
  if (m.text) text(m.text, "jp-mark jp-text", 10.5);
  return Math.min(top, y);
}

/** A curved line from one place to another, bowing up by `lift`. */
function arc(
  svg: SVGElement,
  x1: number,
  x2: number,
  y: number,
  lift: number,
  color: string,
  kind: "tie" | "slur",
  extra: Record<string, string | number> = {},
) {
  const w = x2 - x1;
  const k = Math.min(lift, Math.max(3, w * 0.28));
  el(
    "path",
    {
      class: `jp-${kind}`,
      d: `M${x1},${y} C${x1 + w * 0.2},${y - k * 1.35} ${x2 - w * 0.2},${y - k * 1.35} ${x2},${y}`,
      fill: "none",
      stroke: color,
      "stroke-width": 1.1,
      ...extra,
    },
    svg,
  );
}

/**
 * Draw the ties and slurs of the numbered lines, once every system is placed. A tie runs from an element to the next one that continues
 * it; a slur from the element holding its first note to the one holding its last. One that crosses a system break is drawn as two pieces.
 */
export function drawJianpuLinks(
  svg: SVGElement,
  rows: readonly (readonly Placed[])[],
  slurs: readonly { part: number; row: number; from: string; to: string }[],
  ink: string,
): void {
  const g = el("g", { class: "jp-links" }, svg);
  rows.forEach((list, row) => {
    const ordered = [...list].sort((p, q) => p.system - q.system || p.el.start - q.el.start || p.voice - q.voice);
    // Guitar marks that join notes: a legato or slide to the next note, and palm muting over a run. A note's mark leads to the next note of
    // its own voice; a voice with no note left leads to the next note of any voice (the sound does the same: the next note to start).
    // The mark stays with the voice of its first note, and one that crosses a system break is drawn in two pieces, as a tie is.
    const sounding = ordered.filter((q) => !q.el.rest && !q.el.tiedFrom);
    const nextOf = (p: Placed): Placed | undefined => {
      const after = sounding.slice(sounding.indexOf(p) + 1);
      return after.find((q) => q.voice === p.voice) ?? after.find((q) => q.system > p.system || q.el.start > p.el.start);
    };
    for (const p of sounding) {
      if (!p.marks || (!p.marks.legato && !p.marks.slide)) continue;
      const next = nextOf(p);
      if (!next) continue;
      const split = next.system !== p.system;
      if (p.marks.legato) {
        // The arc stands over the first note's voice, and over the second note too when it is in the same voice.
        const y = (q: Placed) => (next.voice === p.voice ? Math.min(p.top, next.top) : q === p ? p.top : next.top) - 3;
        if (!split) arc(g, p.x, next.x, y(p), 7, ink, "slur", { class: "jp-legato" });
        else {
          arc(g, p.x, p.right - 4, y(p), 6, ink, "slur", { class: "jp-legato", "data-system": p.system });
          arc(g, next.left + 4, next.x, y(next), 6, ink, "slur", { class: "jp-legato", "data-system": next.system });
        }
      }
      if (p.marks.slide) {
        const pitchOf = (q: Placed) => q.el.pitches[0]?.pitch ?? 0;
        const down = split ? pitchOf(next) < pitchOf(p) : next.ys[0] >= p.ys[0];
        const sign = down ? 1 : -1;
        const slide = (x1: number, y1: number, x2: number, y2: number, system: number) =>
          el("line", { class: "jp-slide", x1, y1, x2, y2, stroke: ink, "stroke-width": 1.2, "data-system": system }, g);
        if (!split) slide(p.x + 7, p.ys[0] + sign * 2, next.x - 7, next.ys[0] - sign * 2, p.system);
        else {
          // Each piece keeps the slope of a short slide: it leaves the digit toward the line's end, and arrives from the line's start.
          const rise = (from: number, to: number) => Math.min(6, Math.max(0, to - from) * 0.4);
          const r1 = rise(p.x + 7, p.right - 4);
          if (r1 >= 1) slide(p.x + 7, p.ys[0] + sign * 2, p.right - 4, p.ys[0] + sign * (2 + r1), p.system);
          const r2 = rise(next.left + 4, next.x - 7);
          if (r2 >= 1) slide(next.left + 4, next.ys[0] - sign * (2 + r2), next.x - 7, next.ys[0] - sign * 2, next.system);
        }
      }
    }
    // Palm muting: a run is the notes with the mark, each leading to the next note; it is written in the voice of its first note. A run
    // that crosses a system break goes on in the next system as a dashed line with no label, and the last piece ends in a hook.
    const inRun = new Set<Placed>();
    for (const first of sounding) {
      if (!first.marks?.pm || inRun.has(first)) continue;
      const run = [first];
      inRun.add(first);
      for (let q = nextOf(first); q?.marks?.pm && !inRun.has(q); q = nextOf(q)) (run.push(q), inRun.add(q));
      const systems = [...new Set(run.map((q) => q.system))];
      systems.forEach((system, i) => {
        const piece = run.filter((q) => q.system === system);
        const head = piece[0];
        const tail = piece[piece.length - 1];
        const continued = i > 0;
        const continues = i < systems.length - 1;
        // The label and line stand over the digits of the first note's voice, as high as the marks on them need.
        const own = piece.filter((q) => q.voice === first.voice);
        const y = Math.min(...(own.length ? own : piece).map((q) => q.top)) + TEXT_H - 2.5;
        if (!continued) {
          const label = el(
            "text",
            {
              class: "jp-pm",
              x: head.x - 4,
              y,
              fill: ink,
              "font-family": FONT,
              "font-size": 10,
              "font-weight": 600,
              "text-anchor": "start",
              "data-system": system,
            },
            g,
          );
          label.textContent = "P.M.";
        }
        const x1 = continued ? head.left + 4 : head.x + 24;
        const x2 = continues ? head.right - 4 : tail.x + 4;
        if (x2 - x1 < 6 || (!continued && !continues && tail.x - head.x <= 30)) return;
        el(
          "line",
          {
            class: "jp-pm-line",
            x1,
            x2,
            y1: y - 3.5,
            y2: y - 3.5,
            stroke: ink,
            "stroke-width": 1,
            "stroke-dasharray": "3 2.5",
            "data-system": system,
          },
          g,
        );
        // The end of the run: a short stroke down toward the notes.
        if (!continues)
          el("line", { class: "jp-pm-hook", x1: x2, x2, y1: y - 3.5, y2: y + 1.5, stroke: ink, "stroke-width": 1, "data-system": system }, g);
      });
    }
    ordered.forEach((p, i) => {
      if (!p.el.tieNext) return;
      const ids = new Set(p.ids);
      const next = ordered.slice(i + 1).find((q) => q.el.tiedFrom && q.ids.some((id) => ids.has(id)));
      if (!next) return;
      const y = Math.min(p.top, next.top) - 3;
      if (next.system === p.system) arc(g, p.x + 2, next.x - 2, y, 7, ink, "tie");
      else {
        arc(g, p.x + 2, p.right - 4, y, 6, ink, "tie");
        arc(g, next.left + 4, next.x - 2, Math.min(next.top - 3, y), 6, ink, "tie");
      }
    });
    for (const s of slurs.filter((q) => q.row === row)) {
      const a = ordered.findIndex((p) => p.ids.includes(s.from));
      const b = ordered.findIndex((p) => p.ids.includes(s.to));
      if (a < 0 || b < 0) continue;
      const [lo, hi] = a <= b ? [a, b] : [b, a];
      const span = ordered.slice(lo, hi + 1).filter((p) => p.voice === ordered[lo].voice);
      const bySystem = new Map<number, Placed[]>();
      for (const p of span) bySystem.set(p.system, [...(bySystem.get(p.system) ?? []), p]);
      [...bySystem.entries()].forEach(([system, members], i, all) => {
        const x1 = i === 0 ? members[0].x : members[0].left + 4;
        const x2 = i === all.length - 1 ? members[members.length - 1].x : members[0].right - 4;
        if (x2 - x1 < 4) return;
        const y = Math.min(...members.map((p) => p.top)) - 8;
        arc(g, x1, x2, y, 8, ink, "slur", { "data-system": system });
      });
    }
  });
}

/** A mark that runs along a numbered line, drawn under the digits: a hairpin, a pedal line, a rit. or accel. line. */
export type JpRange = {
  mark: "hairpin" | "pedal" | "rit" | "accel";
  direction?: "crescendo" | "diminuendo";
  /** The ends on the page, and the middle of the band the mark sits in. */
  x1: number;
  x2: number;
  y: number;
  /** The mark came from the system before (no label, opens at the left of the line), or goes on into the next (no end hook). */
  continued: boolean;
  continues: boolean;
  ink: string;
};

/**
 * Draw one range mark under a numbered line, in a band of its own: the caller says where (`y` is the middle of the band), so it never
 * crosses a digit, an octave dot or an underline. A hairpin is two lines opening or closing; the pedal is "Ped." and a line with an
 * upturned end; rit. and accel. are the word and a dashed line.
 */
export function drawJianpuRange(svg: SVGElement, r: JpRange): void {
  const g = el(
    "g",
    { class: `jp-range jp-${r.mark}`, "data-mark": r.mark, "data-x1": r.x1.toFixed(1), "data-x2": r.x2.toFixed(1), "data-y": r.y.toFixed(1) },
    svg,
  );
  if (r.mark === "hairpin") {
    const h = Math.round(Math.min(10, Math.max(6, (r.x2 - r.x1) / 28)));
    const opening = r.direction !== "diminuendo";
    const [a, b] = opening ? [r.x1, r.x2] : [r.x2, r.x1];
    for (const sign of [-1, 1])
      el("line", { class: "jp-hairpin-line", x1: a, y1: r.y, x2: b, y2: r.y + sign * (h / 2), stroke: r.ink, "stroke-width": 1.2 }, g);
    return;
  }
  const word = r.mark === "pedal" ? "Ped." : r.mark === "rit" ? "rit." : "accel.";
  let from = r.x1;
  if (!r.continued) {
    const t = el(
      "text",
      {
        class: "jp-range-word",
        x: r.x1,
        y: r.y + 4,
        fill: r.ink,
        "font-family": "Georgia, 'Times New Roman', serif",
        "font-size": 13,
        "font-style": "italic",
      },
      g,
    );
    t.textContent = word;
    from = r.x1 + (r.mark === "pedal" ? 25 : r.mark === "rit" ? 17 : 33);
  }
  if (r.x2 - from < 4) return;
  if (r.mark === "pedal") {
    // A line under the pedal that is down, with a short upturned end where it comes up.
    const hook = r.continues ? "" : ` v-6`;
    el("path", { class: "jp-pedal-line", d: `M${from},${r.y + 1} H${r.x2}${hook}`, fill: "none", stroke: r.ink, "stroke-width": 1.1 }, g);
  } else
    el(
      "line",
      { class: "jp-range-dash", x1: from, y1: r.y + 1, x2: r.x2, y2: r.y + 1, stroke: r.ink, "stroke-width": 1, "stroke-dasharray": "4 3" },
      g,
    );
}

/** A line of text: the "1=E♭ 3/4" header and a meter change. */
export function drawJianpuText(svg: SVGElement, text: string, x: number, y: number, ink: string, className = "jp-header"): void {
  const t = el("text", { class: className, x, y, fill: ink, "font-family": FONT, "font-size": 13, "font-weight": 600 }, svg);
  t.textContent = text;
}
