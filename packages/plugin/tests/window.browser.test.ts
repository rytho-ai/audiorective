import { afterEach, describe, expect, it } from "vitest";
import { openPlugin, type Plugin } from "../src/index";
import { encodeName, pack, unpack } from "../src/windowSide";
import beep from "./fixtures/beep";
import echo from "./fixtures/echo";

const w = window as unknown as { webkit?: object; fromPlugin?: (m: object) => void };
/** The page as the window of a plugin: what it says is kept in `lines`. */
const inDaw = <P, R, D extends string, S>(definition: Plugin<P, R, D, S>) => {
  const lines: string[] = [];
  w.webkit = { messageHandlers: { plugin: { postMessage: (l: string) => void lines.push(l) } } };
  const plugin = openPlugin(definition);
  return { plugin, lines, tell: (m: object) => w.fromPlugin!(m) };
};
afterEach(() => {
  delete w.webkit;
  delete w.fromPlugin;
});

describe("openPlugin as a DAW's window", () => {
  it("sends a drag as one gesture and a preset without one", () => {
    const { plugin, lines } = inDaw(beep);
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
    const { plugin, lines, tell } = inDaw(beep);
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
    const { plugin, lines, tell } = inDaw(beep);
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
  it("keeps what the page saves, and starts data where the definition says", () => {
    const { lines, tell, plugin } = inDaw(echo);
    expect(plugin.data.shape.value!.samples[0]).toBeCloseTo(0.8);
    expect(plugin.saved.value).toEqual({ drawn: [1, 2], name: "兔" });
    expect(lines).toEqual(["r"]); // opening a window changes nothing
    const heard: unknown[] = [];
    plugin.saved.subscribe((v) => heard.push(v));
    plugin.saved.set({ drawn: [3], name: "熊" });
    const sent = lines.at(-1)!.slice(2);
    tell({ m: "" });
    expect(plugin.saved.value.name).toBe("兔");
    tell({ m: sent });
    expect(plugin.saved.value).toEqual({ drawn: [3], name: "熊" });
    tell({ m: "e29vcHM=" }); // damaged
    expect(plugin.saved.value.name).toBe("熊");
    expect(heard).toHaveLength(3);
    expect(lines).toHaveLength(2);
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
  it("ends on the last of many quick changes to its data", async () => {
    const context = new AudioContext();
    const plugin = openPlugin(beep, { context });
    plugin.set({ sound: "table", data: 8000 });
    await plugin.start();
    for (let i = 0; i < 200; i++) plugin.data.shape.set(new Float32Array(256).fill(i / 400));
    plugin.noteOn(60, 1);
    // a flat table is a steady level, so the level tells which one is playing
    const levels: number[] = [];
    plugin.level.subscribe((l) => levels.push(l));
    await expect.poll(() => plugin.level.value, { timeout: 3000 }).toBeGreaterThan(0.1);
    const before = plugin.level.value;
    plugin.data.shape.set(new Float32Array(256));
    await expect.poll(() => plugin.level.value, { timeout: 3000 }).toBeLessThan(1e-3);
    expect(before).toBeLessThan(0.51);
    plugin.dispose();
    await context.close();
  });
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
  const wait = (ms: number) => new Promise((done) => setTimeout(done, ms));
  /** The page's level from now on: the loudest so far, and what it is now. */
  const listen = (plugin: { level: { value: number; subscribe(f: (l: number) => void): unknown } }) => {
    const heard = { most: 0 };
    plugin.level.subscribe((l) => (heard.most = Math.max(heard.most, l)));
    return heard;
  };
  // the audio is made by the first press, and its clock stands still for a while even when it runs
  it.each([0, 60, 150, 250, 400])("sounds a first press of %i ms, and ends it", async (ms) => {
    const plugin = openPlugin(beep);
    const heard = listen(plugin);
    plugin.noteOn(60, 1);
    if (ms) await wait(ms); // page time: how long a hand holds the key
    plugin.noteOff(60);
    await expect.poll(() => heard.most, { timeout: 3000 }).toBeGreaterThan(0.05);
    await expect.poll(() => plugin.level.value, { timeout: 5000 }).toBeLessThan(1e-3);
    plugin.dispose();
  });
  it("sounds the press that wakes the audio, but not one let go long before", async () => {
    const context = new AudioContext();
    const plugin = openPlugin(beep, { context });
    await plugin.start();
    await context.suspend();
    const heard = listen(plugin);
    plugin.noteOn(60, 1);
    await wait(200); // page time: how long a hand holds the key, while the audio stands still
    plugin.noteOff(60);
    await context.resume();
    await expect.poll(() => heard.most, { timeout: 3000 }).toBeGreaterThan(0.05);
    await expect.poll(() => plugin.level.value, { timeout: 5000 }).toBeLessThan(1e-3);
    await context.suspend();
    plugin.noteOn(64, 1);
    plugin.noteOff(64);
    await wait(1200); // page time: the audio stands still
    heard.most = 0;
    await context.resume();
    const from = context.currentTime;
    await expect.poll(() => context.currentTime - from, { timeout: 5000 }).toBeGreaterThan(0.4);
    expect(heard.most).toBeLessThan(1e-3);
    plugin.dispose();
    await context.close();
  });
  it("holds a key pressed again before the audio begins, whatever it was struck with before", async () => {
    const plugin = openPlugin(beep);
    plugin.noteOn(60, 0.5);
    plugin.noteOff(60);
    plugin.noteOn(60, 0.9);
    await wait(1500); // page time: longer than the tap could sound, and its context is the plugin's own
    expect(plugin.notes.value).toEqual([60]);
    expect(plugin.level.value).toBeGreaterThan(0.05);
    plugin.noteOff(60);
    plugin.dispose();
  });
  it("closes without a complaint while it starts", async () => {
    const said: unknown[] = [];
    const hear = (e: PromiseRejectionEvent) => (said.push(e.reason), e.preventDefault());
    addEventListener("unhandledrejection", hear);
    for (const ms of [0, 3, 10]) {
      const plugin = openPlugin(beep);
      plugin.noteOn(60);
      if (ms) await wait(ms);
      plugin.dispose();
    }
    await wait(300); // page time: for the complaint that must not come
    removeEventListener("unhandledrejection", hear);
    expect(said).toEqual([]);
  });
});
