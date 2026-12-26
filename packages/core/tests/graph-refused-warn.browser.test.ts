import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from "vitest";
import { cell, createEngine, defineGraph, defineModule, jack, type GraphEdge } from "../src";

// A pass-through with a delay-free mono path, and a voices input and output beside it.
const Pass = defineModule({
  type: "warn-pass",
  title: "Pass",
  params: {},
  jacks: { in: jack.audioIn(), out: jack.audioOut(), voicesIn: jack.audioIn({ voices: true }), voicesOut: jack.audioOut({ voices: true }) },
  paths: [
    { from: "in", to: "out" },
    { from: "voicesIn", to: "voicesOut" },
  ],
  build: ({ jacks }) => {
    jacks.in.connect(jacks.out);
    jacks.voicesIn.connect(jacks.voicesOut);
  },
});

const setup = () => {
  const context = new OfflineAudioContext(1, 128, 48000);
  return { context, a: new Pass(context, { id: "a1" }), b: new Pass(context, { id: "b1" }) };
};

let warn: MockInstance<typeof console.warn>;
beforeEach(() => {
  warn = vi.spyOn(console, "warn").mockImplementation(() => {});
});
afterEach(() => {
  warn.mockRestore();
});

describe("defineGraph warns about a refused edge", () => {
  it.each([
    ["delay-free-loop", /b1\.out -> a1\.in would close a delay-free loop/],
    ["direction", /a1\.in is an input jack/],
    ["voices", /fold the voices down first/],
  ] as const)("warns once for %s, with the edge's message and where to read it", (reason, text) => {
    const { context, a, b } = setup();
    const edges: Record<typeof reason, GraphEdge[]> = {
      "delay-free-loop": [
        [a.jacks.out, b.jacks.in],
        [b.jacks.out, a.jacks.in],
      ],
      direction: [[a.jacks.in, b.jacks.in]],
      voices: [[a.jacks.voicesOut, b.jacks.in]],
    };
    const graph = defineGraph(() => edges[reason], { context });
    expect(graph.refused.value.map((r) => r.reason)).toEqual([reason]);
    expect(warn).toHaveBeenCalledTimes(1);
    const message = warn.mock.calls[0]![0] as string;
    expect(message).toMatch(text);
    expect(message).toMatch(/The edge is left out of the graph/);
    expect(message).toMatch(/`refused` on the graph's handle/);
    expect(message.match(/defineGraph:/g)).toHaveLength(1);
    graph.dispose();
  });

  it("says nothing for a legal graph", () => {
    const { context, a, b } = setup();
    defineGraph(() => [[a.jacks.out, b.jacks.in]], { context }).dispose();
    expect(warn).not.toHaveBeenCalled();
  });

  it("does not repeat while the edge stays refused, and warns again after it was accepted", () => {
    const { context, a, b } = setup();
    const version = cell(0);
    const closes = cell(true);
    const engine = createEngine(() => ({}), { context: context as unknown as AudioContext });
    // new edge arrays on every run, as an edge function that builds them does
    engine.core.defineGraph(() => [[a.jacks.out, b.jacks.in, { label: `forward ${version.value}` }], closes.value && [b.jacks.out, a.jacks.in]]);
    expect(warn).toHaveBeenCalledTimes(1);
    version.value = 1;
    version.value = 2;
    expect(warn).toHaveBeenCalledTimes(1);
    closes.value = false;
    expect(warn).toHaveBeenCalledTimes(1);
    closes.value = true;
    expect(warn).toHaveBeenCalledTimes(2);
  });

  it("warns once for an edge listed twice", () => {
    const { context, a, b } = setup();
    defineGraph(
      () => [
        [a.jacks.in, b.jacks.in],
        [a.jacks.in, b.jacks.in],
      ],
      { context },
    ).dispose();
    expect(warn).toHaveBeenCalledTimes(1);
  });

  it("tells edges between other ports apart", () => {
    const { context, a, b } = setup();
    defineGraph(
      () => [
        [a.jacks.in, b.jacks.in, { output: 0, input: 0 }],
        [a.jacks.in, b.jacks.in, { output: 0, input: 1 }],
        [a.jacks.in, b.jacks.in, { output: 1, input: 0 }],
      ],
      { context },
    ).dispose();
    expect(warn).toHaveBeenCalledTimes(3);
  });

  it("names a labeled edge once, and its ends by what they are", () => {
    const { context, a, b } = setup();
    const gain = new GainNode(context);
    const graph = defineGraph(
      () => [
        [a.jacks.out, b.jacks.in],
        [b.jacks.out, a.jacks.in, { label: "feedback" }],
        [a.jacks.voicesOut, gain, { label: "level" }],
        [a.jacks.in, b.jacks.in, { label: "wrong" }],
      ],
      { context },
    );
    // the edges the lists of jacks refuse come first, then the loops
    expect(graph.refused.value.map((r) => r.message.replace(/;.*| \(.*/, ""))).toEqual([
      "defineGraph: level: a1.voicesOut carries one signal per voice and GainNode takes a single signal",
      "defineGraph: wrong: a1.in is an input jack, and an edge starts at an output jack",
      "defineGraph: feedback would close a delay-free loop",
    ]);
    graph.dispose();
  });

  it("does not follow what a replaced console.warn reads", () => {
    const { context, a, b } = setup();
    const log = cell<readonly unknown[]>([]);
    warn.mockImplementation((...message) => {
      log.value = [...log.value, ...message];
    });
    const onSolve = vi.fn();
    const graph = defineGraph(() => [[a.jacks.in, b.jacks.in]], { context, onSolve });
    log.value = [...log.value, "another line"];
    expect(onSolve).toHaveBeenCalledTimes(1);
    expect(log.value).toHaveLength(2);
    graph.dispose();
  });

  it("solves as usual when console.warn throws", () => {
    warn.mockImplementation(() => {
      throw new Error("no console");
    });
    const { context, a, b } = setup();
    const onSolve = vi.fn();
    const graph = defineGraph(
      () => [
        [a.jacks.in, b.jacks.in],
        [a.jacks.out, b.jacks.in],
      ],
      { context, onSolve },
    );
    expect(warn).toHaveBeenCalledTimes(1);
    expect(graph.refused.value.map((r) => r.reason)).toEqual(["direction"]);
    expect(graph.reaches(a.jacks.out, b.jacks.in)).toBe(true);
    expect(onSolve).toHaveBeenCalledTimes(1);
  });
});
