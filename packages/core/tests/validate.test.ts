import { describe, expect, test } from "vitest";
import { Cell, cell, Param } from "../src";

const finite = (v: number) => {
  if (!Number.isFinite(v)) throw new RangeError(`not finite: ${v}`);
};

describe("validate on Param", () => {
  test("a refused .value or $(x) write keeps the value and never reaches the bind target", () => {
    const seen: number[] = [];
    const p = new Param<number>({ default: 1, validate: finite, bind: { set: (v) => void seen.push(v) } });
    expect(() => (p.value = NaN)).toThrow(RangeError);
    expect(() => p.$(Infinity)).toThrow(RangeError);
    expect(p.value).toBe(1);
    p.value = 2;
    expect(p.value).toBe(2);
    expect(seen).toEqual([1, 2]);
  });

  test("the initial value is checked", () => {
    expect(() => new Param<number>({ default: NaN, validate: finite })).toThrow(RangeError);
  });
});

describe("validate on Cell", () => {
  test("a refused .value, $(x) or update write keeps the value", () => {
    const c = cell({ n: 1 }, { validate: (v) => finite(v.n) });
    expect(c).toBeInstanceOf(Cell);
    expect(() => (c.value = { n: NaN })).toThrow(RangeError);
    expect(() => c.$({ n: Infinity })).toThrow(RangeError);
    expect(() =>
      c.update((d) => {
        d.n = NaN;
      }),
    ).toThrow(RangeError);
    expect(c.value).toEqual({ n: 1 });
    c.update((d) => {
      d.n = 3;
    });
    expect(c.value).toEqual({ n: 3 });
  });

  test("the initial value is checked", () => {
    expect(() => cell(NaN, { validate: finite })).toThrow(RangeError);
  });
});

describe("choices on Param", () => {
  type Wave = "sine" | "saw" | "square";
  const make = (bind?: (v: Wave) => void) =>
    new Param<Wave>({ default: "saw", choices: ["sine", "saw", "square"], bind: bind ? { set: bind } : undefined });

  test("exposes the list and accepts a listed value", () => {
    const p = make();
    expect(p.choices).toEqual(["sine", "saw", "square"]);
    p.value = "sine";
    expect(p.value).toBe("sine");
  });

  test("a write outside the list throws like a failed validate: value kept, bind target never reached", () => {
    const seen: Wave[] = [];
    const p = make((v) => void seen.push(v));
    expect(() => (p.value = "triangle" as Wave)).toThrow(/triangle.*sine, saw, square/);
    expect(() => p.$("triangle" as Wave)).toThrow(RangeError);
    expect(p.value).toBe("saw");
    expect(seen).toEqual(["saw"]);
  });

  test("the list is checked at construction: non-empty, includes the default", () => {
    expect(() => new Param<string>({ default: "a", choices: [] })).toThrow(/choices.*empty/);
    expect(() => new Param<string>({ default: "z", choices: ["a", "b"] })).toThrow(/default "z".*a, b/);
  });

  test("a user validate still runs after the choices check", () => {
    const p = new Param<string>({
      default: "a",
      choices: ["a", "b"],
      validate: (v) => {
        if (v === "b") throw new Error("no b today");
      },
    });
    expect(() => (p.value = "b")).toThrow("no b today");
  });

  test("the list is copied and frozen, min/max stay unenforced metadata", () => {
    const src = ["a", "b"];
    const p = new Param<string>({ default: "a", choices: src });
    src.push("c");
    expect(p.choices).toEqual(["a", "b"]);
    const n = new Param<number>({ default: 1, min: 0, max: 2 });
    n.value = 50;
    expect(n.value).toBe(50);
  });
});
