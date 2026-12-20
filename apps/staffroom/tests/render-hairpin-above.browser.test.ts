/** A hairpin above a staff (the upper part of a shared staff) runs over the highest glyph in its span, and makes room for itself. */
import { expect, test } from "vitest";
import { appRegistry } from "../src/app-marks";
import { renderScore, type RenderInput, type RenderPart } from "../src/render";
import { uniformMap, type MarksData, type SourceNote } from "@audiorective/score";

let id = 0;
const note = (pitch: number, start: number, duration = 1): SourceNote => ({ id: `a${id++}`, pitch, start, duration });
const part = (instrument: RenderPart["instrument"], notes: SourceNote[]): RenderPart => ({
  clipId: instrument,
  trackId: instrument,
  instrument,
  notes,
});

function draw(parts: RenderPart[], ranges: MarksData["ranges"], dynamics: Record<string, string> = {}) {
  const host = document.createElement("div");
  document.body.append(host);
  const input: RenderInput = {
    parts,
    map: uniformMap([4, 4], 2),
    width: 900,
    spelling: {},
    frets: {},
    marks: { notes: Object.fromEntries(Object.entries(dynamics).map(([k, level]) => [k, { dynamic: { level } }])), ranges, settings: {} },
    repeats: {},
    registry: appRegistry(),
    key: 0,
    concert: false,
    selected: new Set(),
    agentNotes: new Set(),
    paint: { ink: "#111", you: "#26f", agent: "#a4f", muted: "#999" },
  };
  return { host, layout: renderScore(host, input) };
}

/** The hairpin: the one long, shallow path of two strokes (the staves move apart for it, so it is not found by comparing renders). */
const hairpinOf = (host: HTMLElement) => {
  const found = [...host.querySelectorAll("path")].filter((p) => {
    const b = (p as unknown as SVGGraphicsElement).getBBox();
    return b.width > 200 && b.height > 3 && b.height < 14 && (p.getAttribute("d") ?? "").split("M").length === 3;
  });
  expect(found).toHaveLength(1);
  return (found[0] as unknown as SVGGraphicsElement).getBBox();
};

// G5 to C6 quarters in the upper part of a shared staff: stems up, rising well over the staff
const high = () => [79, 81, 83, 84, 84, 83, 81, 79].map((p, i) => note(p, i));
const low = () => [note(60, 0, 4), note(62, 4, 4)];

test("a hairpin over the upper part of a shared staff runs over every stem in its span, with room made above the staff", () => {
  const notes = high();
  const parts = [part("soprano", notes), part("alto", low())];
  const range: MarksData["ranges"] = [{ mark: "hairpin", from: notes[0].id, to: notes[7].id, data: { direction: "crescendo" } }];
  const base = draw(parts, []);
  const marked = draw(parts, range);
  const hairpin = hairpinOf(marked.host);
  const stems = [...marked.host.querySelectorAll("g.vf-stem")].map((g) => (g as unknown as SVGGraphicsElement).getBBox());
  expect(stems.length).toBeGreaterThan(0);
  expect(hairpin.y + hairpin.height).toBeLessThanOrEqual(Math.min(...stems.map((b) => b.y)));
  // the staff moved down to make room, and the hairpin is still on the page
  expect(hairpin.y).toBeGreaterThan(0);
  expect(marked.layout.staves[0].top).toBeGreaterThan(base.layout.staves[0].top);
  base.host.remove();
  marked.host.remove();
});

test("a hairpin above the second staff stays under the staff above it, and the staves are pushed apart for it", () => {
  const notes = high();
  const parts = [part("violin", [note(57, 0, 8)]), part("soprano", notes), part("alto", low())];
  const range: MarksData["ranges"] = [{ mark: "hairpin", from: notes[0].id, to: notes[7].id, data: { direction: "diminuendo" } }];
  const base = draw(parts, []);
  const marked = draw(parts, range);
  const hairpin = hairpinOf(marked.host);
  // (the violin's whole note has no stem: every stem is one of the shared staff's)
  const stems = [...marked.host.querySelectorAll("g.vf-stem")].map((g) => (g as unknown as SVGGraphicsElement).getBBox());
  expect(hairpin.y + hairpin.height).toBeLessThanOrEqual(Math.min(...stems.map((b) => b.y)));
  const upper = marked.layout.staves.find((s) => s.measure === 0 && s.staff === 0)!;
  expect(hairpin.y).toBeGreaterThanOrEqual(upper.bottom);
  // ... and under every glyph of that staff in its span: the ledger lines of the violin's low A are the lowest ink there
  const ledgers = [...marked.host.querySelectorAll("g.vf-stavenote > path")]
    .map((p) => (p as unknown as SVGGraphicsElement).getBBox())
    .filter((b) => b.height < 3 && b.y > upper.bottom - 1 && b.y < upper.bottom + 40);
  expect(ledgers.length).toBeGreaterThan(0);
  expect(hairpin.y).toBeGreaterThanOrEqual(Math.max(...ledgers.map((b) => b.y + b.height)) + 4);
  // the whole note is tied across the bar line: the tie hangs under the staff, and the hairpin stays under it
  const ties = [...marked.host.querySelectorAll("path")]
    .map((p) => (p as unknown as SVGGraphicsElement).getBBox())
    .filter((b) => b.width > 200 && b.height > 1 && b.height < 12 && b.y > upper.bottom + 3 && b.y < hairpin.y - 1);
  expect(ties.length).toBe(1);
  expect(hairpin.y).toBeGreaterThanOrEqual(ties[0].y + ties[0].height + 3);
  base.host.remove();
  marked.host.remove();
});

test("a dynamic at the start of a hairpin above the staff shares its line, over the stems", () => {
  // the dynamic stands on the highest note of the span, so the line that clears the dynamic also clears every other stem
  const notes = [84, 83, 81, 79, 79, 81, 83, 84].map((p, i) => note(p, i));
  const parts = [part("soprano", notes), part("alto", low())];
  const { host } = draw(parts, [{ mark: "hairpin", from: notes[0].id, to: notes[7].id, data: { direction: "crescendo" } }], { [notes[0].id]: "p" });
  const text = [...host.querySelectorAll("text")].find((t) => t.textContent === "p")!;
  const box = text.getBBox();
  const stems = [...host.querySelectorAll("g.vf-stem")].map((g) => (g as unknown as SVGGraphicsElement).getBBox());
  expect(box.y + box.height).toBeLessThanOrEqual(Math.min(...stems.map((b) => b.y)) + 8); // the text box includes the font's line height below the letters
  const paths = [...host.querySelectorAll("path")].filter((p) => {
    const b = (p as unknown as SVGGraphicsElement).getBBox();
    return b.width > 300 && b.height < 14 && b.height > 4;
  });
  expect(paths.length).toBeGreaterThan(0);
  const b = (paths[0] as unknown as SVGGraphicsElement).getBBox();
  const middle = b.y + b.height / 2;
  expect(middle).toBeGreaterThan(box.y);
  expect(middle).toBeLessThan(box.y + box.height);
  host.remove();
});
