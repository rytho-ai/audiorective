import { describe, expect, test } from "vitest";
import { renderPiece, PIECE } from "../../src/demos/analysis/piece";

describe("the built-in analysis piece", () => {
  test("renders its length, audible and below full scale", async () => {
    const buffer = await renderPiece(22050);
    expect(buffer.duration).toBeCloseTo(PIECE.seconds, 1);
    let peak = 0;
    for (const c of [0, 1]) for (const v of buffer.getChannelData(c)) peak = Math.max(peak, Math.abs(v));
    expect(peak).toBeGreaterThan(0.1);
    expect(peak).toBeLessThan(1);
  });
});
