import { describe, expect, it, vi } from "vitest";

// Simulates an install without the optional peer: loading the module fails when the import is consumed.
vi.mock("signalsmith-stretch", () => ({
  get default(): never {
    throw new Error("Failed to resolve import signalsmith-stretch");
  },
}));

const { TimeStretch } = await import("../src/TimeStretch");

describe("TimeStretch without the signalsmith-stretch peer", () => {
  it("the default engine rejects load with an install hint", async () => {
    await expect(TimeStretch.load()).rejects.toThrow(
      'TimeStretch signalsmith engine needs the optional peer dependency "signalsmith-stretch": install it (npm i signalsmith-stretch).',
    );
  });
  it("the rubberband engine does not need the peer", async () => {
    const url = URL.createObjectURL(new Blob([new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0])]));
    const stretch = await TimeStretch.load({ engine: "rubberband", wasmUrl: url });
    expect(stretch.engine).toBe("rubberband");
    stretch.dispose();
  });
});
