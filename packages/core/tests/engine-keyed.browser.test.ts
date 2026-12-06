import { afterEach, describe, expect, it, vi } from "vitest";
import { AudioEngine, AudioProcessor, cell, defineModule, effect, jack } from "../src";

const engines: AudioEngine[] = [];
const makeEngine = () => {
  const e = new AudioEngine();
  engines.push(e);
  return e;
};
afterEach(() => {
  for (const e of engines.splice(0)) e.dispose();
});

class Thing {
  disposed = false;
  constructor(readonly name: string) {}
  dispose() {
    this.disposed = true;
  }
}
interface Item {
  id: string;
  label: string;
}

describe("engine.keyed", () => {
  it("keeps one value per item, by key", () => {
    const engine = makeEngine();
    const list = cell<Item[]>([{ id: "a", label: "A" }]);
    const made: string[] = [];
    const keyed = engine.keyed(() => list.value, {
      key: (i) => i.id,
      create: (i) => {
        made.push(i.id);
        return new Thing(i.label);
      },
    });
    expect(keyed.get("a")!.name).toBe("A");
    expect(keyed.get("zzz")).toBeUndefined();
    list.value = [...list.value, { id: "b", label: "B" }];
    expect(made).toEqual(["a", "b"]);
    expect(keyed.values().map((t) => t.name)).toEqual(["A", "B"]);
    // reorder and relabel: same keys, nothing is created or disposed
    const a = keyed.get("a")!;
    list.value = [
      { id: "b", label: "B2" },
      { id: "a", label: "A2" },
    ];
    expect(made).toEqual(["a", "b"]);
    expect(keyed.get("a")).toBe(a);
    expect(a.disposed).toBe(false);
    expect(keyed.values().map((t) => t.name)).toEqual(["B", "A"]);
  });

  it("disposes the value of a key that vanished", () => {
    const engine = makeEngine();
    const list = cell<Item[]>([
      { id: "a", label: "A" },
      { id: "b", label: "B" },
    ]);
    const keyed = engine.keyed(() => list.value, { key: (i) => i.id, create: (i) => new Thing(i.label) });
    const a = keyed.get("a")!;
    const b = keyed.get("b")!;
    list.value = [{ id: "b", label: "B" }];
    expect(a.disposed).toBe(true);
    expect(b.disposed).toBe(false);
    expect(keyed.get("a")).toBeUndefined();
    expect(keyed.values()).toEqual([b]);
  });

  it("is tracked: get and values re-run an effect", () => {
    const engine = makeEngine();
    const list = cell<Item[]>([{ id: "a", label: "A" }]);
    const keyed = engine.keyed(() => list.value, { key: (i) => i.id, create: (i) => new Thing(i.label) });
    const counts: number[] = [];
    const stop = effect(() => counts.push(keyed.values().length));
    const has: boolean[] = [];
    const stop2 = effect(() => has.push(keyed.get("b") !== undefined));
    list.value = [...list.value, { id: "b", label: "B" }];
    expect(counts).toEqual([1, 2]);
    expect(has).toEqual([false, true]);
    stop();
    stop2();
  });

  it("does not subscribe to what create reads", () => {
    const engine = makeEngine();
    const list = cell<Item[]>([{ id: "a", label: "A" }]);
    const other = cell(1);
    let created = 0;
    engine.keyed(() => list.value, {
      key: (i) => i.id,
      create: (i) => {
        created++;
        other.value;
        return new Thing(i.label);
      },
    });
    other.value = 2;
    expect(created).toBe(1);
  });

  it("throws on a duplicate key", () => {
    const engine = makeEngine();
    expect(() =>
      engine.keyed(
        () => [
          { id: "a", label: "1" },
          { id: "a", label: "2" },
        ],
        { key: (i) => i.id, create: (i) => new Thing(i.label) },
      ),
    ).toThrow(/AudioEngine.keyed: two items have the key "a"/);
  });

  it("registers created processors and releases them when their key goes", () => {
    const engine = makeEngine();
    const Pass = defineModule({
      type: "p",
      title: "P",
      params: {},
      jacks: { in: jack.audioIn(), out: jack.audioOut() },
      build: ({ jacks }) => void jacks.in.connect(jacks.out),
    });
    const list = cell(["a", "b", "c"]);
    const keyed = engine.keyed(() => list.value, { key: (k) => k, create: (k) => new Pass(engine.context, { id: k }) });
    expect(engine.resources().processors).toBe(3);
    const b = keyed.get("b")!;
    list.value = ["a", "c"];
    expect(engine.resources().processors).toBe(2);
    expect(keyed.values()).not.toContain(b);
  });

  it("dispose() disposes every value and stops following the list; engine.dispose() does the same", () => {
    const engine = makeEngine();
    const list = cell<Item[]>([{ id: "a", label: "A" }]);
    const keyed = engine.keyed(() => list.value, { key: (i) => i.id, create: (i) => new Thing(i.label) });
    const a = keyed.get("a")!;
    keyed.dispose();
    keyed.dispose();
    expect(a.disposed).toBe(true);
    list.value = [{ id: "b", label: "B" }];
    expect(keyed.values()).toEqual([]);

    const engine2 = makeEngine();
    const keyed2 = engine2.keyed(() => [{ id: "x", label: "X" }], { key: (i) => i.id, create: (i) => new Thing(i.label) });
    const x = keyed2.get("x")!;
    engine2.dispose();
    expect(x.disposed).toBe(true);
  });

  it("waits for the edges touching a vanished module to fade out before it disposes it", async () => {
    const engine = makeEngine();
    const Pass = defineModule({
      type: "p",
      title: "P",
      params: {},
      jacks: { in: jack.audioIn(), out: jack.audioOut() },
      build: ({ jacks }) => void jacks.in.connect(jacks.out),
    });
    const ids = cell(["a", "b"]);
    const keyed = engine.keyed(() => ids.value, { key: (k) => k, create: (k) => new Pass(engine.context, { id: k }) });
    engine.defineGraph(
      () => [
        [engine.context.createConstantSource(), keyed.get("a")!.jacks.in],
        ...ids.value.flatMap((id) => (id === "b" ? [[keyed.get("a")!.jacks.out, keyed.get("b")!.jacks.in]] : [])),
      ],
      { fade: 0.15 },
    );
    const b = keyed.get("b")!;
    let disposedAt = 0;
    const originalDispose = b.dispose.bind(b);
    b.dispose = () => {
      disposedAt = engine.context.currentTime;
      originalDispose();
    };
    const t0 = engine.context.currentTime;
    ids.value = ["a"];
    expect(disposedAt).toBe(0);
    await vi.waitFor(() => expect(disposedAt).toBeGreaterThan(0), { timeout: 3000 });
    expect(disposedAt - t0).toBeGreaterThanOrEqual(0.14);
  });
});

describe("engine.resources", () => {
  it("counts live processors and graph edges, and falls back when they go", () => {
    const engine = makeEngine();
    const ctx = engine.context;
    expect(engine.resources()).toEqual({ processors: 0, edges: 0 });
    class P extends AudioProcessor {
      private readonly n = new GainNode(ctx);
      constructor() {
        super(ctx, () => ({}));
      }
      override get input() {
        return this.n;
      }
      get output() {
        return this.n;
      }
    }
    const a = engine.register(new P());
    const b = engine.register(new P());
    expect(engine.resources().processors).toBe(2);
    const on = cell(true);
    const g = engine.defineGraph(() => [[a, b], on.value && [b, ctx.destination]]);
    expect(engine.resources().edges).toBe(2);
    on.value = false;
    expect(engine.resources().edges).toBe(1);
    g.dispose();
    expect(engine.resources().edges).toBe(0);
    a.connect(b);
    expect(engine.resources().edges).toBe(1);
    a.dispose();
    expect(engine.resources()).toEqual({ processors: 1, edges: 0 });
  });
});
