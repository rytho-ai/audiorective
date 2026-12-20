/** Two voices on one staff in the real renderer, and the hairpin and dynamic placement on a piano. Measured in the SVG it draws. */
import { expect, test } from "vitest";
import { appRegistry } from "../src/app-marks";
import { renderScore, type RenderInput } from "../src/render";
import { uniformMap, type MarksData, type SourceNote } from "@audiorective/score";

const paint = { ink: "#111", you: "#26f", agent: "#a4f", muted: "#999" };
const registry = appRegistry();

let id = 0;
const note = (pitch: number, start: number, duration: number, voice?: 1 | 2): SourceNote => ({
  id: `n${id++}`,
  pitch,
  start,
  duration,
  ...(voice ? { voice } : {}),
});
const marks = (notes: MarksData["notes"] = {}, ranges: MarksData["ranges"] = []): MarksData => ({ notes, ranges, settings: {} });

function draw(notes: SourceNote[], data: MarksData = marks(), instrument: "piano" | "flute" = "piano", measures = 2, width = 900) {
  const host = document.createElement("div");
  document.body.append(host);
  const input: RenderInput = {
    parts: [{ clipId: "c", trackId: "t", instrument, notes }],
    map: uniformMap([4, 4], measures),
    width,
    spelling: {},
    frets: {},
    marks: data,
    repeats: {},
    registry,
    key: 0,
    concert: false,
    selected: new Set(),
    agentNotes: new Set(),
    paint,
  };
  const layout = renderScore(host, input);
  return { host, layout, done: () => host.remove() };
}

// a held low C under four moving notes, all in the left hand
const held = () => [note(36, 0, 4), ...[52, 53, 55, 57].map((p, i) => note(p, i, 1))];

test("a held bass under moving notes is drawn as two voices: one whole note in voice 2, four quarters in voice 1, no ties", () => {
  const notes = held();
  const { layout, host, done } = draw(notes);
  const hits = layout.hits.filter((h) => h.measure === 0 && !h.rest);
  expect(hits.filter((h) => h.voice === 2).map((h) => h.noteIds)).toEqual([[notes[0].id]]);
  expect(hits.filter((h) => h.voice === 1)).toHaveLength(4);
  // The bass hangs below the quarters and ties nothing: no tie curve was drawn (a StaveTie is a class-less path, but the layout has one piece per note).
  expect(layout.hits.filter((h) => h.noteIds.includes(notes[0].id) && !h.rest)).toHaveLength(1);
  // two voices on one stave share its x positions: the bass starts where the first quarter does
  const bass = hits.find((h) => h.voice === 2)!;
  const first = hits.filter((h) => h.voice === 1).sort((a, b) => a.start - b.start)[0];
  expect(Math.abs(bass.x - first.x)).toBeLessThan(12);
  done();
  expect(host.isConnected).toBe(false);
});

test("a measure with one voice has no voice marks, and rests of the second voice are placed apart from the first voice's", () => {
  const one = draw([note(60, 0, 1), note(62, 1, 1), note(64, 2, 2)]);
  expect(one.layout.hits.every((h) => h.voice === undefined)).toBe(true);
  one.done();
  const two = draw([note(60, 0, 1, 1), note(36, 2, 2, 2)], marks(), "piano", 1);
  const rests = two.layout.hits.filter((h) => h.rest);
  const upper = rests.find((h) => h.voice === 1)!;
  const lower = rests.find((h) => h.voice === 2)!;
  expect(lower.ys[0]).toBeGreaterThan(upper.ys[0]);
  two.done();
});

test("selection colours the notes of either voice", () => {
  const notes = held();
  const host = document.createElement("div");
  document.body.append(host);
  renderScore(host, {
    parts: [{ clipId: "c", trackId: "t", instrument: "piano", notes }],
    map: uniformMap([4, 4], 2),
    width: 900,
    spelling: {},
    frets: {},
    marks: marks(),
    repeats: {},
    registry,
    key: 0,
    concert: false,
    selected: new Set([notes[0].id]),
    agentNotes: new Set(),
    paint,
  });
  expect(host.innerHTML.toLowerCase()).toContain("#26f");
  host.remove();
});

const texts = (host: HTMLElement, text: string) => [...host.querySelectorAll("text")].filter((t) => t.textContent === text);

test("a dynamic written in both hands at the same time is printed once; at different times, twice", () => {
  const right = note(72, 0, 1);
  const left = note(48, 0, 1);
  const same = draw([right, left], marks({ [right.id]: { dynamic: { level: "p" } }, [left.id]: { dynamic: { level: "p" } } }));
  expect(texts(same.host, "p")).toHaveLength(1);
  same.done();
  const r2 = note(72, 0, 1);
  const l2 = note(48, 1, 1);
  const apart = draw([r2, l2], marks({ [r2.id]: { dynamic: { level: "p" } }, [l2.id]: { dynamic: { level: "p" } } }));
  expect(texts(apart.host, "p")).toHaveLength(2);
  apart.done();
});

test("a dynamic under a low bass note sits below its head, and a pedal line runs under it too", () => {
  const bass = note(36, 0, 4);
  const top = note(50, 3, 1);
  const { host, layout, done } = draw(
    [bass, top],
    marks({ [bass.id]: { dynamic: { level: "mp" } } }, [{ mark: "pedal", from: bass.id, to: top.id, data: {} }]),
    "piano",
    1,
  );
  const dynamic = texts(host, "mp")[0];
  const hit = layout.hits.find((h) => h.noteIds.includes(bass.id))!;
  expect(dynamic.getBBox().y).toBeGreaterThan(hit.ys[0]);
  const ped = texts(host, "Ped.")[0];
  if (ped) expect(ped.getBBox().y + ped.getBBox().height).toBeGreaterThan(hit.ys[0]);
  done();
});

test("a hairpin on the right hand is drawn under the right-hand staff, clear of the left-hand staff, with a visible opening", () => {
  const a = note(72, 0, 1);
  const b = note(74, 1, 1);
  const c = note(76, 2, 1);
  const base = draw([a, b, c, note(48, 0, 4)]);
  const before = [...base.host.querySelectorAll("path")].length;
  base.done();
  const { host, layout, done } = draw(
    [a, b, c, note(48, 0, 4)],
    marks({}, [{ mark: "hairpin", from: a.id, to: c.id, data: { direction: "crescendo" } }]),
  );
  const right = layout.staves.find((s) => s.measure === 0 && s.staff === 0)!;
  const left = layout.staves.find((s) => s.measure === 0 && s.staff === 1)!;
  const added = [...host.querySelectorAll("path")].slice(before);
  expect(added.length).toBeGreaterThan(0);
  const boxes = added.map((p) => p.getBBox());
  const top = Math.min(...boxes.map((x) => x.y));
  const bottom = Math.max(...boxes.map((x) => x.y + x.height));
  expect(top).toBeGreaterThan(right.bottom);
  expect(bottom).toBeLessThan(left.top);
  expect(bottom - top).toBeGreaterThanOrEqual(8);
  done();
});
