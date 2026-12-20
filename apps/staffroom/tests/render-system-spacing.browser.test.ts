/** Tempo words stand above the notes under them, and a system keeps clear of its neighbours however far its ink reaches (a piano piece with high chords and low ledger notes). */
import { expect, test } from "vitest";
import { appRegistry } from "../src/app-marks";
import { renderScore, type RenderInput, type RenderPart } from "../src/render";
import { buildMeasureMap, type SourceNote } from "@audiorective/score";
import { importMusicXml } from "@audiorective/score/musicxml";
import garden from "./fixtures/late-garden.musicxml?raw";

/** Draw "The Late Garden" (24 bars, 3/4, piano in two voices, rit. in bars 16 and 23, a tempo in bar 17) at `width` px. */
function draw(width = 1440) {
  const { doc } = importMusicXml(garden);
  const parts: RenderPart[] = doc.parts.map((p) => ({
    clipId: p.id,
    trackId: p.id,
    instrument: p.instrument,
    notes: p.notes.map(
      (n): SourceNote => ({
        id: n.key,
        pitch: n.pitch,
        start: n.start,
        duration: n.duration,
        ...(doc.voices?.[n.key] ? { voice: doc.voices[n.key] } : {}),
      }),
    ),
  }));
  const [first, ...rest] = doc.timeSignatures;
  const input: RenderInput = {
    parts,
    map: buildMeasureMap(
      [first.numerator, first.denominator],
      rest.map((t) => ({ beat: 0, numerator: t.numerator, denominator: t.denominator })),
      doc.measureCount,
    ),
    width,
    spelling: doc.spelling,
    frets: doc.frets,
    marks: doc.marks,
    repeats: doc.repeats,
    registry: appRegistry(),
    key: doc.key.fifths,
    concert: false,
    selected: new Set(),
    agentNotes: new Set(),
    paint: { ink: "#111", you: "#26f", agent: "#a4f", muted: "#999" },
  };
  const host = document.createElement("div");
  document.body.append(host);
  return { host, layout: renderScore(host, input) };
}

type Box = { left: number; right: number; top: number; bottom: number };
const boxOf = (e: Element): Box => {
  const b = (e as unknown as SVGGraphicsElement).getBBox();
  return { left: b.x, right: b.x + b.width, top: b.y, bottom: b.y + b.height };
};
/** Every glyph and stroke drawn (leaf shapes), skipping the page-wide brackets and connectors. */
const leaves = (host: HTMLElement) =>
  [...host.querySelectorAll("path, text, rect, line")].filter((e) => {
    const b = boxOf(e);
    return e.getAttribute("opacity") !== "0" && b.bottom - b.top < 120 && b.right - b.left < 1400;
  });
const overlaps = (a: Box, b: Box) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;

/** The dashed line of a rit. is one path of short strokes (`M x y L x y` repeated); the box of the one that runs on from `word`. */
const dashFrom = (host: HTMLElement, word: Element): Box | undefined => {
  const w = boxOf(word);
  return [...host.querySelectorAll("path")]
    .filter((p) => (p.getAttribute("d") ?? "").split("M").length > 4)
    .map(boxOf)
    .find((b) => b.left >= w.left && Math.abs(b.top - (w.top + w.bottom) / 2) < 14);
};
const tempoWords = (host: HTMLElement) => [...host.querySelectorAll("text")].filter((t) => ["rit.", "a tempo"].includes(t.textContent ?? ""));

test("tempo words and their dashed lines clear every glyph under them", () => {
  const { host } = draw();
  const words = tempoWords(host);
  expect(words.map((w) => w.textContent).sort()).toEqual(["a tempo", "rit.", "rit."]);
  for (const word of words) {
    const dash = dashFrom(host, word);
    const mine = [boxOf(word), ...(dash ? [dash] : [])];
    const dashPath =
      dash && [...host.querySelectorAll("path")].find((p) => (p.getAttribute("d") ?? "").split("M").length > 4 && boxOf(p).left === dash.left);
    const hit = leaves(host).filter((e) => e !== word && e !== dashPath && mine.some((m) => overlaps(m, boxOf(e))));
    expect(hit.map((e) => `${e.tagName}@${Math.round(boxOf(e).left)},${Math.round(boxOf(e).top)}`)).toEqual([]);
  }
});

test("a rit. has its dashed line, drawn on the height of its word", () => {
  const { host } = draw();
  const rits = tempoWords(host).filter((t) => t.textContent === "rit.");
  expect(rits).toHaveLength(2);
  for (const word of rits) expect(dashFrom(host, word)).toBeDefined();
});

test("a system keeps its ink clear of the systems above and below it", () => {
  const { host, layout } = draw();
  const svg = host.querySelector("svg")!;
  // The page is drawn system by system, measure by measure (its two staves, then its notes, beams and tuplets), so a glyph of those belongs
  // to the system whose staves came last in the document. Marks drawn at the end (slurs, hairpins, pedal lines, words) belong to the nearest staves.
  const owned = new Map<Element, number>();
  const staves: Box[][] = layout.systems.map(() => []);
  const perSystem = layout.systems.map((s) => (s.last - s.first + 1) * 2);
  let seen = 0;
  let system = 0;
  for (const g of svg.querySelectorAll("g.vf-stave, g.vf-stavenote, g.vf-beam, g.vf-tuplet")) {
    if (g.classList.contains("vf-stave")) {
      if (seen >= perSystem[system]) {
        seen = 0;
        system++;
      }
      seen++;
      staves[system].push(boxOf(g));
    } else for (const e of g.querySelectorAll("path, text, rect, line")) owned.set(e, system);
  }
  const reach = staves.map((mine) => ({ top: Math.min(...mine.map((b) => b.top)), bottom: Math.max(...mine.map((b) => b.bottom)) }));
  const grow = (i: number, b: Box) => {
    reach[i].top = Math.min(reach[i].top, b.top);
    reach[i].bottom = Math.max(reach[i].bottom, b.bottom);
  };
  const all = leaves(host).map((e) => ({ e, b: boxOf(e) }));
  for (const { e, b } of all) if (owned.has(e)) grow(owned.get(e)!, b);
  // the marks drawn at the end go to the system whose notes they are nearest to
  const nearest = (b: Box) => {
    const y = (b.top + b.bottom) / 2;
    const distance = (r: { top: number; bottom: number }) => (y < r.top ? r.top - y : y > r.bottom ? y - r.bottom : 0);
    return reach.reduce((best, r, i) => (distance(r) < distance(reach[best]) ? i : best), 0);
  };
  const extras = all.filter(({ e }) => !owned.has(e)).map(({ b }) => ({ b, i: nearest(b) }));
  for (const { b, i } of extras) grow(i, b);
  expect(reach.length).toBeGreaterThan(3);
  const gaps = reach.slice(1).map((r, i) => Math.round(r.top - reach[i].bottom));
  // the engine keeps 12 px between inks; a text's box in the DOM is taller than its ink, so this measures a little less
  expect(gaps.filter((gap) => gap < 5)).toEqual([]);
});

const DYNAMICS = new Set(["pp", "p", "mp", "mf", "f", "ff"]);
const lines = (host: HTMLElement) =>
  [...host.querySelectorAll("path")].filter(
    (p) => (p.getAttribute("d") ?? "").split("M").length === 3 && boxOf(p).right - boxOf(p).left > 20 && boxOf(p).bottom - boxOf(p).top < 14,
  );
/** The box of a text's ink (not the taller box of its font), from the browser's text metrics. */
const inkOf = (t: SVGTextElement): Box => {
  const style = getComputedStyle(t);
  const ctx = document.createElement("canvas").getContext("2d")!;
  ctx.font = `${style.fontStyle} ${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
  const m = ctx.measureText(t.textContent ?? "");
  const x = Number(t.getAttribute("x"));
  const y = Number(t.getAttribute("y"));
  return {
    left: x - m.actualBoundingBoxLeft,
    right: x + m.actualBoundingBoxRight,
    top: y - m.actualBoundingBoxAscent,
    bottom: y + m.actualBoundingBoxDescent,
  };
};

test("a hairpin that starts at a dynamic begins after it, and one that ends at a dynamic stops before it", () => {
  const { host } = draw();
  const dynamics = [...host.querySelectorAll("text")]
    .filter((t) => DYNAMICS.has(t.textContent ?? ""))
    .map((t) => inkOf(t as unknown as SVGTextElement));
  expect(dynamics.length).toBeGreaterThan(3);
  const hairpins = lines(host).map(boxOf);
  expect(hairpins.length).toBeGreaterThan(3);
  const crossed: string[] = [];
  for (const d of dynamics)
    for (const h of hairpins)
      if (h.top < d.bottom && h.bottom > d.top && h.left < d.right && h.right > d.left)
        crossed.push(`dynamic@${Math.round(d.left)},${Math.round(d.top)} hairpin@${Math.round(h.left)}-${Math.round(h.right)}`);
  expect(crossed).toEqual([]);
});

test("a fermata stands outside the slurs and ties over it", () => {
  const { host } = draw();
  const fermatas = [...host.querySelectorAll("text")]
    .filter((t) => /[\uE4C0\uE4C1]/.test(t.textContent ?? ""))
    .map((t) => inkOf(t as unknown as SVGTextElement));
  expect(fermatas.length).toBeGreaterThan(1);
  const curves = [...host.querySelectorAll("path")].filter(
    (p) => /[CQ]/.test(p.getAttribute("d") ?? "") && boxOf(p).bottom - boxOf(p).top < 60 && boxOf(p).right - boxOf(p).left > 8,
  );
  const touching: string[] = [];
  for (const f of fermatas)
    for (const c of curves) {
      const length = (c as unknown as SVGGeometryElement).getTotalLength();
      for (let at = 0; at <= length; at += 2) {
        const { x, y } = (c as unknown as SVGGeometryElement).getPointAtLength(at);
        if (x >= f.left && x <= f.right && y >= f.top && y <= f.bottom) {
          touching.push(`fermata@${Math.round(f.left)},${Math.round(f.top)}`);
          break;
        }
      }
    }
  expect(touching).toEqual([]);
});
