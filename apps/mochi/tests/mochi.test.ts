import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { MESSAGES, chinese } from "../src/i18n";
import plugin from "../src/plugin";
import { FLAVOURS, shake } from "../src/presets";

const knobs = new Map(plugin.params.map((p) => [p.id, p.spec]));
const fits = (flavour: Record<string, number | string>) =>
  Object.entries(flavour).filter(([k, v]) => {
    const s = knobs.get(k)!;
    return typeof v === "string" ? !s.choices!.includes(v) : v < s.min! || v > s.max!;
  });

describe("flavours", () => {
  it("lie within the knobs, those by hand and those shaken out", () => {
    for (const f of Object.values(FLAVOURS)) expect(fits(f)).toEqual([]);
    for (let i = 0; i < 500; i++) expect(fits(shake().flavour)).toEqual([]);
  });
  it("keep a sound of yours when shaken", () => {
    expect(shake("yours").flavour.sound).toBe("yours");
  });
});

describe("Chinese", () => {
  it("has every flavour, made and shaken, changed and cheered", () => {
    for (const name of Object.keys(FLAVOURS)) expect(chinese(name)).toMatch(/\p{Script=Han}/u);
    for (let i = 0; i < 300; i++) {
      const { name } = shake();
      expect(chinese(name)).toMatch(/^\p{Script=Han}+$/u);
      expect(chinese(`${name}!`)).toMatch(/^\p{Script=Han}+！$/u);
      expect(chinese(`${name} *`)).toMatch(/^\p{Script=Han}+ \*$/u);
    }
    expect(chinese("Feed it: Choir")).toBe("餵牠吃：合唱");
    expect(chinese("riff 3")).toBeUndefined();
  });
  it("has every line of the page", () => {
    const main = readFileSync(new URL("../src/main.ts", import.meta.url), "utf8");
    const table = /const T = \{([^]*?)\n\};/.exec(main)![1]!;
    // the hint for a DAW is not for this page; the last two are said with something after them
    const lines = [...table.matchAll(/"([^"]+)"/g)].map((m) => m[1]!).filter((l) => !["Pick a sound file to feed it", "Take", "Feed it"].includes(l));
    expect(lines.length).toBeGreaterThan(25);
    expect(lines.filter((l) => !MESSAGES[l])).toEqual([]);
    const html = readFileSync(new URL("../index.html", import.meta.url), "utf8");
    const said = [...html.matchAll(/aria-label="([^"]+)"|<h2>([^<]+)</g)].map((m) => (m[1] ?? m[2])!);
    expect(said.filter((l) => !MESSAGES[l])).toEqual([]);
  });
});

it("opens on the Window Seat mallets and retains all previous snack indices", () => {
  const preset = FLAVOURS["Window Seat"]!;
  expect(knobs.get("sound")!.choices).toEqual(["choir", "bells", "strings", "bubbles", "yours", "mallets"]);
  for (const [key, value] of Object.entries(preset)) {
    const spec = plugin.params.find((p) => p.id === key)!;
    expect(spec.start).toBe(value);
  }
});
