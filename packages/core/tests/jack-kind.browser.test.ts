import { describe, expect, it } from "vitest";
import { defineModule, jack } from "../src";

const Keys = defineModule({
  type: "kind-test",
  title: "Kinds",
  params: {},
  jacks: {
    note: jack.controlOut({ kind: "pitch" }),
    gate: jack.controlOut({ kind: "gate" }),
    lfo: jack.controlOut(),
    sound: jack.audioOut(),
  },
  build: () => {},
});

describe("jack kind", () => {
  it("names a control jack's pitch or gate, and leaves a plain modulation or audio jack without one", () => {
    const d = Keys.describe().jacks;
    expect(d.note.kind).toBe("pitch");
    expect(d.gate.kind).toBe("gate");
    expect(d.lfo).not.toHaveProperty("kind");
    expect(d.sound).not.toHaveProperty("kind");
  });

  it("an instance's jack carries it", async () => {
    const context = new OfflineAudioContext(1, 128, 48000);
    const m = new Keys(context);
    expect(m.jacks.note.kind).toBe("pitch");
    expect(m.jacks.lfo.kind).toBeUndefined();
    m.dispose();
  });

  it("is refused on an audio jack and for an unknown kind", () => {
    expect(() =>
      defineModule({ type: "bad-kind", title: "Bad", params: {}, jacks: { a: { ...jack.audioOut(), kind: "gate" } }, build: () => {} }),
    ).toThrow(/only a control jack takes kind/);
    expect(() =>
      defineModule({ type: "bad-kind2", title: "Bad", params: {}, jacks: { a: jack.controlOut({ kind: "mod" as never }) }, build: () => {} }),
    ).toThrow(/only a control jack takes kind/);
  });
});
