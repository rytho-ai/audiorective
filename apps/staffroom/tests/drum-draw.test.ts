import { describe, expect, it } from "vitest";
import { DRUM_PATTERNS, drawDrumEvent, layoutDrumStaff, parseDrumPattern, vexKey } from "../src/score/drums";
import { INSTRUMENTS, isKit } from "../src/score/instruments";
import { uniformMap, type Signature } from "../src/score/meter";

/** Per measure and voice: `<stem> <value>[dots] <keys joined by +>` for each event, in drawing order. */
function drawn(pattern: string, options: { cell?: "8" | "16" | "8t" | "16t"; signature?: Signature; bars?: number } = {}) {
  const sig = options.signature ?? [4, 4];
  const { notes, bars } = parseDrumPattern(pattern, { ...(options.cell ? { cell: options.cell } : {}), signature: sig });
  const kit = layoutDrumStaff(notes, uniformMap(sig, options.bars ?? bars));
  return kit.measures.map((m) =>
    (["up", "down"] as const).map((voice) =>
      m[voice].map((ev) => {
        const d = drawDrumEvent(ev, ev.rest && ev.start === 0 && ev.length === (kit.measures[0] ? uniformMap(sig, 1).measures[0].ticks : 0));
        return `${d.stem === 1 ? "^" : "v"}${d.rest ? "r" : ""}${d.duration}${".".repeat(d.dots)} ${d.keys.join("+")}`;
      }),
    ),
  );
}

describe("the drum kit instrument", () => {
  it("is one five-line percussion staff, never transposed, and a kit", () => {
    const d = INSTRUMENTS.drums;
    expect([d.name, d.short, d.staves, d.transpose, isKit("drums"), isKit("piano")]).toEqual([
      "鼓組",
      "Dr.",
      [{ clef: "percussion" }],
      0,
      true,
      false,
    ]);
  });
});

describe("what the drum staff draws", () => {
  it("draws the rock beat: x hi-hats and a snare above, a bass drum below with stems down", () => {
    const [[up, down]] = drawn(DRUM_PATTERNS.rock);
    expect(up).toEqual(["^8 g/5/x", "^8 g/5/x", "^8 c/5+g/5/x", "^8 g/5/x", "^8 g/5/x", "^8 g/5/x", "^8 c/5+g/5/x", "^8 g/5/x"]);
    expect(down).toEqual(["vq f/4", "vrq g/4", "vq f/4", "vrq g/4"]);
  });

  it("draws a tom fill: normal heads on the staff, diamond and triangle where the map says", () => {
    const fill = "hh: x.x.x.x.x.x. | ht: ............x... | hmt: .............x.. | lmt: ..............x. | lt: ...............x";
    const [[up]] = drawn(fill, { cell: "16" });
    expect(up.slice(-4)).toEqual(["^16 f/5", "^16 e/5", "^16 d/5", "^16 b/4"]);
    expect(vexKey({ key: "f/5", notehead: "diamond" })).toBe("f/5/di");
    expect(vexKey({ key: "e/5", notehead: "triangle" })).toBe("e/5/tu");
    expect(vexKey({ key: "c/5", notehead: "normal" })).toBe("c/5");
  });

  it("orders a chord bottom up and marks the open hi-hat head", () => {
    const kit = layoutDrumStaff(
      [
        { id: "a", pitch: 46, start: 0, duration: 0.5 },
        { id: "b", pitch: 38, start: 0, duration: 0.5 },
      ],
      uniformMap([4, 4], 1),
    );
    const d = drawDrumEvent(kit.measures[0].up[0]);
    expect(d.keys).toEqual(["c/5", "g/5/x"]);
    expect(d.noteIds).toEqual(["b", "a"]);
    expect(d.open).toEqual([1]);
  });

  it("draws eighth triplets as a tuplet in the up voice, with the foot straight underneath", () => {
    const { notes } = parseDrumPattern("hh: xxxxxxxxxxxx | bd: x..", { cell: "8t" });
    const [m] = layoutDrumStaff(notes, uniformMap([4, 4], 1)).measures;
    const draws = m.up.map((e) => drawDrumEvent(e));
    expect(draws.slice(0, 12).every((d) => d.duration === "8" && d.tuplet?.actual === 3 && d.tuplet.normal === 2)).toBe(true);
    expect(new Set(draws.slice(0, 12).map((d) => d.tuplet!.id)).size).toBe(4);
    expect(m.down.map((e) => drawDrumEvent(e).duration)).toEqual(["q", "q", "h"]);
  });

  it("draws a 6/8 groove: six eighths over a dotted-quarter bass drum", () => {
    const [[up, down]] = drawn(DRUM_PATTERNS.sixEight, { signature: [6, 8] });
    expect(up).toEqual(["^8 g/5/x", "^8 g/5/x", "^8 g/5/x", "^8 c/5+g/5/x", "^8 g/5/x", "^8 g/5/x"]);
    expect(down).toEqual(["vq. f/4", "vrq. g/4"]);
  });

  it("puts a whole-measure rest in the middle of the staff and draws nothing for a voice with no hits", () => {
    const [m] = layoutDrumStaff([], uniformMap([4, 4], 1)).measures;
    expect(m.down).toEqual([]);
    expect(m.up).toHaveLength(1);
    expect(drawDrumEvent(m.up[0], true).keys).toEqual(["b/4"]);
    expect(drawDrumEvent(m.up[0]).keys).toEqual(["d/5"]);
  });
});
