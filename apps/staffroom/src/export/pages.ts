/**
 * The score drawn for paper: A4 pages at print resolution, black on white, with the title on page 1 and the page number from page 2.
 *
 * The score is laid out once at the width of the page between its margins (the same `renderScore` as the screen, with a plain-ink paint and
 * nothing selected), cut into pages by whole systems (print.ts), and each page is painted onto a canvas: the shapes (staff lines, stems, beams,
 * slurs) from the SVG as a picture, the text (the notation font's glyphs, lyrics, marks) with the page's own fonts, so nothing depends on
 * fonts reaching a standalone SVG. Loaded the first time a PDF or PNG is asked for.
 *
 * Reads: the Project cells and the music font; draws into a hidden element and removes it.
 */

import { keyCell, map, marksCell, registry, repeatsCell, spellingCell, fretsCell } from "../app/model";
import { state } from "../app/state";
import {
  MARGIN_MM,
  MM_PER_PX,
  PAGE_MM,
  PRINT_PAINT,
  PRINT_WIDTH,
  SUBTITLE_MM,
  TITLE_MM,
  cutBetween,
  paginate,
  roomPx,
  type Ink,
  type PageCut,
} from "../print";
import { type Layout, notationFontsReady, renderScore } from "../render";
import { renderParts } from "../ui/score-view";

export const DPI = 300;
const PX_PER_MM = DPI / 25.4;
/** Canvas pixels per layout pixel. */
const SCALE = MM_PER_PX * PX_PER_MM;
export const PAGE_PX = { width: Math.round(PAGE_MM.width * PX_PER_MM), height: Math.round(PAGE_MM.height * PX_PER_MM) } as const;
const PT = DPI / 72;
/** How far from a system boundary (layout pixels) a page cut may move to find clear paper. */
const CUT_REACH = 60;
const TITLE_FONT = `${24 * PT}px Academico, "Noto Sans TC", Georgia, serif`;
const SUBTITLE_FONT = `${12 * PT}px Academico, "Noto Sans TC", Georgia, serif`;
const NUMBER_FONT = `${10 * PT}px Inter, "Noto Sans TC", sans-serif`;

type Glyph = { text: string; font: string; align: CanvasTextAlign; matrix: DOMMatrix; x: number; y: number };

export type PrintedScore = {
  /** The number of pages, and what each shows. */
  count: number;
  cuts: readonly PageCut[];
  /** The layout the pages were cut from. */
  layout: Layout;
  /** Paint page `n` (from 0) onto a new canvas of A4 at 300 dpi. */
  page(n: number): Promise<HTMLCanvasElement>;
  /** Take the hidden drawing away. */
  dispose(): void;
};

/** What the title block of page 1 says: the Project's title, and a line under it when the score has one (it holds no composer, so none is written). */
export type PrintHead = Readonly<{ title: string; subtitle?: string }>;

/** Draw the whole written score for paper and cut it into pages. */
export async function printScore(head: PrintHead): Promise<PrintedScore> {
  await Promise.race([notationFontsReady, new Promise((resolve) => setTimeout(resolve, 8000))]);
  const host = document.createElement("div");
  host.style.cssText = "position:absolute;left:-99999px;top:0;visibility:hidden";
  document.body.append(host);
  const layout = renderScore(host, {
    parts: renderParts(false),
    map: map(),
    width: PRINT_WIDTH,
    spelling: spellingCell.value,
    frets: fretsCell.value,
    marks: marksCell.value,
    repeats: repeatsCell.value,
    registry,
    key: keyCell.value.fifths,
    concert: state.concert,
    selected: new Set(),
    agentNotes: new Set(),
    paint: PRINT_PAINT,
  });
  const svg = host.querySelector("svg") as SVGSVGElement;
  // The glyphs and text, with where each one stands in the drawing. Taken out of the picture below and painted on the canvas instead.
  const glyphs: Glyph[] = [...svg.querySelectorAll("text")].map((el) => {
    const style = getComputedStyle(el);
    const anchor = style.textAnchor;
    return {
      text: el.textContent ?? "",
      font: `${style.fontStyle} ${style.fontWeight} ${style.fontSize} ${style.fontFamily}`,
      align: anchor === "middle" ? "center" : anchor === "end" ? "right" : "left",
      matrix: el.getCTM() ?? new DOMMatrix(),
      x: Number(el.getAttribute("x") ?? 0),
      y: Number(el.getAttribute("y") ?? 0),
    };
  });
  const bare = svg.cloneNode(true) as SVGSVGElement;
  bare.querySelectorAll("text").forEach((el) => el.remove());
  // The title is set in the page's fonts; ask for them now (a title in Chinese needs the Chinese font's slice).
  await Promise.all([TITLE_FONT, SUBTITLE_FONT].map((f) => document.fonts.load(f, `${head.title}${head.subtitle ?? ""}`).catch(() => [])));
  await document.fonts.load(NUMBER_FONT, "0123456789").catch(() => []);

  const subtitle = head.subtitle ? SUBTITLE_MM : 0;
  const firstAbove = TITLE_MM + subtitle;
  // Pages are cut between systems at a band with no ink in it: a pedal line or a hairpin hangs a little below its system's slot.
  const box = svg.getBoundingClientRect();
  const ink: Ink[] = [...svg.querySelectorAll("path, line, rect, circle, ellipse, polyline")].flatMap((el) => {
    const r = el.getBoundingClientRect();
    return r.width || r.height ? [[r.top - box.top, r.bottom - box.top] as const] : [];
  });
  // A glyph's box in the DOM is the font's whole line (a notehead reports 160 px); the canvas knows where its ink really is.
  const probe = document.createElement("canvas").getContext("2d")!;
  for (const g of glyphs) {
    probe.font = g.font;
    const m = probe.measureText(g.text);
    ink.push([g.matrix.f + g.matrix.d * (g.y - m.actualBoundingBoxAscent), g.matrix.f + g.matrix.d * (g.y + m.actualBoundingBoxDescent)]);
  }
  const edges = layout.systems.map((s, i) => (i === 0 ? 0 : cutBetween(ink, s.slotTop, CUT_REACH)));
  const slots = layout.systems.map((_, i) => ({ slotTop: edges[i], slotBottom: i + 1 < edges.length ? edges[i + 1] : layout.height }));
  const cuts = paginate(slots, roomPx(firstAbove), roomPx());
  const width = PRINT_WIDTH;
  const centre = (PAGE_MM.width / 2) * PX_PER_MM;

  async function page(n: number): Promise<HTMLCanvasElement> {
    const cut = cuts[n];
    const canvas = document.createElement("canvas");
    canvas.width = PAGE_PX.width;
    canvas.height = PAGE_PX.height;
    const ctx = canvas.getContext("2d")!;
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    const left = MARGIN_MM.left * PX_PER_MM;
    const top = (MARGIN_MM.top + (n === 0 ? firstAbove : 0)) * PX_PER_MM;
    const height = cut.to - cut.from;

    // The shapes: the drawing cropped to this page's systems, sized so one layout pixel is SCALE canvas pixels.
    const crop = bare.cloneNode(true) as SVGSVGElement;
    crop.setAttribute("viewBox", `0 ${cut.from} ${width} ${height}`);
    crop.setAttribute("width", String(Math.round(width * SCALE)));
    crop.setAttribute("height", String(Math.round(height * SCALE)));
    crop.style.width = `${Math.round(width * SCALE)}px`;
    crop.style.height = `${Math.round(height * SCALE)}px`;
    const image = new Image();
    const url = URL.createObjectURL(new Blob([new XMLSerializer().serializeToString(crop)], { type: "image/svg+xml" }));
    try {
      image.src = url;
      await image.decode();
      ctx.drawImage(image, left, top, width * SCALE, height * SCALE);
    } finally {
      URL.revokeObjectURL(url);
    }

    // The text: the same page, with the fonts the page has.
    ctx.save();
    ctx.beginPath();
    ctx.rect(left, top, width * SCALE, height * SCALE);
    ctx.clip();
    ctx.fillStyle = "#000";
    ctx.textBaseline = "alphabetic";
    for (const g of glyphs) {
      if (g.y < cut.from - 60 || g.y > cut.to + 60) continue;
      ctx.save();
      ctx.setTransform(SCALE, 0, 0, SCALE, left, top - cut.from * SCALE);
      ctx.transform(g.matrix.a, g.matrix.b, g.matrix.c, g.matrix.d, g.matrix.e, g.matrix.f);
      ctx.font = g.font;
      ctx.textAlign = g.align;
      ctx.fillText(g.text, g.x, g.y);
      ctx.restore();
    }
    ctx.restore();

    ctx.fillStyle = "#000";
    ctx.textAlign = "center";
    if (n === 0) {
      ctx.font = TITLE_FONT;
      ctx.fillText(head.title, centre, (MARGIN_MM.top + 8) * PX_PER_MM);
      if (head.subtitle) {
        ctx.font = SUBTITLE_FONT;
        ctx.fillText(head.subtitle, centre, (MARGIN_MM.top + TITLE_MM + 2) * PX_PER_MM);
      }
    } else {
      ctx.font = NUMBER_FONT;
      ctx.fillText(String(n + 1), centre, (PAGE_MM.height - MARGIN_MM.bottom / 2 + 1.5) * PX_PER_MM);
    }
    return canvas;
  }

  return { count: cuts.length, cuts, layout, page, dispose: () => host.remove() };
}
