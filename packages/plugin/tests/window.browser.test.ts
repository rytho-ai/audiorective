import { afterEach, describe, expect, it } from "vitest";
import { openPlugin } from "../src/index";
import { encodeName, pack, unpack } from "../src/windowSide";
import beep from "./fixtures/beep";

const w = window as unknown as { webkit?: object; fromPlugin?: (m: object) => void };
/** The page as the window of a plugin: what it says is kept in `lines`. */
const inDaw = () => {
  const lines: string[] = [];
  w.webkit = { messageHandlers: { plugin: { postMessage: (l: string) => void lines.push(l) } } };
  const plugin = openPlugin(beep);
  return { plugin, lines, tell: (m: object) => w.fromPlugin!(m) };
};
afterEach(() => {
  delete w.webkit;
  delete w.fromPlugin;
});

describe("openPlugin as a DAW's window", () => {
  it("sends a drag as one gesture and a preset without one", () => {
    const { plugin, lines } = inDaw();
    expect(plugin.where).toBe("daw");
    expect(lines).toEqual(["r"]);
    const hand = plugin.hold("data");
    plugin.params.data.value = 8000;
    hand.release();
    hand.release();
    plugin.set({ sound: "sine", level: 1 });
    plugin.set({ level: 2 });
    expect(lines.slice(1)).toEqual(["b 1 0.5670679", "p 1 1.0000000", "e 1 1.0000000", "q 0 0.0000000", "q 2 1.0000000"]);
  });
  it("takes the DAW's values without sending them back, but not for a knob in the hand", () => {
    const { plugin, lines, tell } = inDaw();
    tell({ p: [1, 0, 0.25], n: [60], l: 0.5, g: [["osc", "began", 1]] });
    expect([plugin.params.sound.value, plugin.params.data.value, plugin.params.level.value]).toEqual(["table", 100, 0.5]);
    expect([plugin.notes.value, plugin.level.value, plugin.reports.osc.value]).toEqual([[60], 0.5, { began: 1 }]);
    const hand = plugin.hold("level");
    tell({ p: [0, 0, 1] });
    expect([plugin.params.sound.value, plugin.params.level.value]).toEqual(["sine", 0.5]);
    hand.release();
    expect(lines.filter((l) => l.startsWith("q"))).toEqual([]);
  });
  it("carries samples both ways", async () => {
    const { plugin, lines, tell } = inDaw();
    const wave = Float32Array.from({ length: 256 }, (_, i) => Math.sin(i));
    plugin.data.shape.set(wave, { name: "it's 我的" });
    const [d, i, name, n, text] = lines.at(-1)!.split(" ");
    expect([d, i, name, n]).toEqual(["d", "0", "it%27s%20%E6%88%91%E7%9A%84", "256"]);
    expect(unpack(text!, 32)).toEqual(wave);
    tell({
      d: [
        "shape",
        "a%20b",
        pack(
          wave.map((x) => -x),
          32,
        ),
        32,
      ],
    });
    expect(plugin.data.shape.value!.name).toBe("a b");
    expect(plugin.data.shape.value!.samples[1]).toBe(-wave[1]!);
    expect(() => plugin.data.shape.set([1, 2])).toThrow(/exactly 256/);
    const take = plugin.record({ maxSeconds: 2 });
    take.stop();
    expect(lines.slice(-2)).toEqual(["R 2", "R 0"]);
    tell({ r: [44100, pack(Float32Array.of(0.5, -0.5), 16)] });
    const got = await take.done;
    expect(got.sampleRate).toBe(44100);
    expect(got.samples[0]).toBeCloseTo(0.5, 4);
  });
  it("never sends a name the plugin would refuse", () => {
    for (const name of ["", "兔".repeat(200), "😀".repeat(100), "a\ud800b"]) {
      const e = encodeName(name);
      expect(e).toMatch(/^[\w%.!~*()-]{1,500}$/);
      expect(() => decodeURIComponent(e)).not.toThrow();
    }
  });
});

describe("openPlugin in a browser", () => {
  it("plays, reports, records and lets go", async () => {
    const plugin = openPlugin(beep);
    expect(plugin.where).toBe("browser");
    await plugin.start();
    const take = plugin.record({ maxSeconds: 0.3 });
    plugin.noteOn(60, 1);
    const { samples, sampleRate } = await take.done;
    expect(samples.length / sampleRate).toBeCloseTo(0.3, 1);
    expect(samples.reduce((m, x) => Math.max(m, Math.abs(x)), 0)).toBeGreaterThan(0.05);
    expect(plugin.notes.value).toEqual([60]);
    await expect.poll(() => plugin.reports.osc.value.began).toBe(1);
    plugin.noteOff(60);
    expect(plugin.notes.value).toEqual([]);
    plugin.dispose();
  });
});
