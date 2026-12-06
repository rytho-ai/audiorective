import { describe, expect, test } from "vitest";
import { ParamToolsError, paramTools, type McpTool, type ParamChange, type ParamLike } from "../src/page";

/** A param like core's: a value with metadata, whose setter may refuse by throwing. */
function fake<T>(value: T, meta: Partial<Omit<ParamLike<T>, "value">> & { refuse?: (v: T) => void } = {}): ParamLike<T> & { writes: T[] } {
  const { refuse, ...rest } = meta;
  const writes: T[] = [];
  let current = value;
  return {
    ...rest,
    writes,
    get value() {
      return current;
    },
    set value(next: T) {
      refuse?.(next);
      writes.push(next);
      current = next;
    },
  };
}

const registry = () => ({
  cutoff: fake(1200, { label: "Cutoff", min: 20, max: 20000, step: 1 }),
  drive: fake(0, { min: 0, max: 1 }),
  waveform: fake<"sine" | "saw" | "square">("saw", { choices: ["sine", "saw", "square"] }),
  bypass: fake(false),
  free: fake(5),
  masterGain: fake(0.8, { min: 0, max: 1.5 }),
});

const get = (tools: McpTool[], name: string) => tools.find((tool) => tool.name === name)!;
const set = (tools: McpTool[], values: unknown) => get(tools, "set_params").call({ values });

describe("paramTools describe_params", () => {
  test("lists names, labels, values, bounds, step and choices; no argument needed", async () => {
    const tools = paramTools(registry());
    expect(tools.map((tool) => tool.name)).toEqual(["describe_params", "set_params"]);
    const result = await get(tools, "describe_params").call({});
    expect(result.isError).toBeUndefined();
    const { params } = JSON.parse(result.content) as { params: Record<string, unknown>[] };
    expect(params).toHaveLength(6);
    expect(params[0]).toEqual({ name: "cutoff", label: "Cutoff", value: 1200, min: 20, max: 20000, step: 1 });
    expect(params[2]).toEqual({ name: "waveform", label: "waveform", value: "saw", choices: ["sine", "saw", "square"] });
  });

  test("also lists unit, scale and kind when the param has them", async () => {
    const params = {
      cutoff: fake(1200, { label: "Cutoff", min: 20, max: 20000, unit: "Hz", scale: "log", kind: "number" }),
      waveform: fake("saw", { choices: ["sine", "saw"], kind: "choice" }),
    };
    const { params: list } = JSON.parse((await get(paramTools(params), "describe_params").call({})).content) as { params: Record<string, unknown>[] };
    expect(list[0]).toEqual({ name: "cutoff", label: "Cutoff", value: 1200, min: 20, max: 20000, unit: "Hz", scale: "log", kind: "number" });
    expect(list[1]).toEqual({ name: "waveform", label: "waveform", value: "saw", choices: ["sine", "saw"], kind: "choice" });
  });

  test("set_params' input schema carries the ranges and choices", () => {
    const schema = get(paramTools(registry()), "set_params").inputSchema as { properties: { values: { properties: Record<string, unknown> } } };
    expect(schema.properties.values.properties.cutoff).toEqual({ type: "number", minimum: 20, maximum: 20000 });
    expect(schema.properties.values.properties.waveform).toEqual({ enum: ["sine", "saw", "square"] });
    expect(schema.properties.values.properties.bypass).toEqual({ type: "boolean" });
  });
});

describe("paramTools set_params with a param that has check()", () => {
  test("the param's own check decides, so a rule beyond min and max is reported and nothing is written", async () => {
    const even = fake(2, {
      min: 0,
      max: 10,
      check: (v) => (typeof v === "number" && v % 2 === 0 ? { ok: true, value: v } : { ok: false, message: `${String(v)} is odd.` }),
    });
    const tools = paramTools({ even });
    const refused = await set(tools, { even: 3 });
    expect(refused.isError).toBe(true);
    expect(refused.content).toContain("even: 3 is odd.");
    expect(even.writes).toEqual([]);
    expect((await set(tools, { even: 4 })).isError).toBeUndefined();
    expect(even.value).toBe(4);
  });
});

describe("paramTools set_params", () => {
  test("writes a valid batch and reports before and after", async () => {
    const params = registry();
    const result = await set(paramTools(params), { cutoff: 900, waveform: "sine", bypass: true });
    expect(result.isError).toBeUndefined();
    expect([params.cutoff.value, params.waveform.value, params.bypass.value]).toEqual([900, "sine", true]);
    expect(result.content).toContain("cutoff: 1200 -> 900");
    expect(result.content).toContain('waveform: "saw" -> "sine"');
  });

  test.each([
    ["an unknown name", { nope: 1 }, /nope: no such param\. Params: cutoff, drive/],
    ["a wrong type", { cutoff: "loud" }, /cutoff: expected a number, got string/],
    ["a non-finite number", { cutoff: NaN }, /cutoff: NaN is not a finite number; allowed: 20 to 20000 \(inclusive\)/],
    ["an infinite number", { free: Infinity }, /free: Infinity is not a finite number; allowed: any finite number/],
    ["a number above max", { cutoff: 50000 }, /cutoff: 50000 is outside 20 to 20000 \(inclusive\); nothing is clamped/],
    ["a number below min", { drive: -0.1 }, /drive: -0\.1 is outside 0 to 1/],
    ["a value outside choices", { waveform: "triangle" }, /waveform: "triangle" is not one of the choices: "sine", "saw", "square"/],
    ["a wrong type for a choice param", { waveform: 3 }, /waveform: 3 is not one of the choices/],
    ["a boolean given a string", { bypass: "yes" }, /bypass: expected a boolean, got string/],
    ["an empty batch", {}, /No values given/],
    ["a non-object batch", [1], /Expected an object/],
  ])("refuses %s, naming what is allowed", async (_name, values, message) => {
    const params = registry();
    const result = await set(paramTools(params), values);
    expect(result.isError).toBe(true);
    expect(result.content).toMatch(message);
    expect(result.content).toContain("Nothing was written.");
  });

  test("bounds are inclusive and an absent bound is unbounded", async () => {
    const params = { low: fake(1, { min: 0 }), high: fake(1, { max: 10 }), both: fake(1, { min: 0, max: 10 }) };
    const tools = paramTools(params);
    expect((await set(tools, { low: 0, high: 10, both: 10 })).isError).toBeUndefined();
    expect((await set(tools, { low: 1e9, high: -1e9 })).isError).toBeUndefined();
    expect((await set(tools, { low: -1 })).content).toContain("at least 0");
    expect((await set(tools, { high: 11 })).content).toContain("at most 10");
  });

  test("one bad value refuses the whole batch: nothing is written, never clamped", async () => {
    const params = registry();
    const result = await set(paramTools(params), { cutoff: 900, drive: 7, waveform: "triangle" });
    expect(result.isError).toBe(true);
    expect(result.content).toContain("drive: 7 is outside 0 to 1");
    expect(result.content).toContain("waveform:");
    expect(params.cutoff.writes).toEqual([]);
    expect(params.drive.writes).toEqual([]);
    expect(params.cutoff.value).toBe(1200);
  });

  test("rolls back earlier writes when a later write throws mid-batch, and says so", async () => {
    const seen: ParamChange[][] = [];
    const params = {
      ...registry(),
      picky: fake(1, {
        refuse: (v) => {
          if (v === 2) throw new RangeError("two is taken");
        },
      }),
    };
    const result = await set(paramTools(params, { onChange: (_tool, changes) => seen.push([...changes]) }), { cutoff: 900, picky: 2 });
    expect(result.isError).toBe(true);
    expect(result.content).toContain("picky: the param refused 2: two is taken");
    expect(result.content).toContain("restored");
    expect(params.cutoff.value).toBe(1200);
    expect(params.cutoff.writes).toEqual([900, 1200]);
    expect(seen).toEqual([]);
  });

  test("rejects a call without a values object", async () => {
    const result = await get(paramTools(registry()), "set_params").call(undefined);
    expect(result.isError).toBe(true);
  });
});

describe("paramTools exclude", () => {
  test("an excluded param is neither described nor writable, and its absence from the schema", async () => {
    const params = registry();
    const tools = paramTools(params, { exclude: ["masterGain"] });
    const described = JSON.parse((await get(tools, "describe_params").call({})).content) as { params: { name: string }[] };
    expect(described.params.map((p) => p.name)).not.toContain("masterGain");
    const result = await set(tools, { masterGain: 1 });
    expect(result.isError).toBe(true);
    expect(result.content).toContain("masterGain: no such param");
    expect(result.content).not.toMatch(/Params:.*masterGain/);
    expect(params.masterGain.writes).toEqual([]);
    const schema = get(tools, "set_params").inputSchema as { properties: { values: { properties: object } } };
    expect(Object.keys(schema.properties.values.properties)).not.toContain("masterGain");
  });

  test("is refused inside actions too, and the action's current omits it", async () => {
    const params = registry();
    let received: Record<string, unknown> = {};
    const tools = paramTools(params, {
      exclude: ["masterGain"],
      actions: {
        sneaky: {
          description: "Tries the master.",
          update: (current) => {
            received = { ...current };
            return { drive: 0.5, ...({ masterGain: 0 } as object) };
          },
        },
      },
    });
    const result = await get(tools, "sneaky").call({});
    expect(result.isError).toBe(true);
    expect(result.content).toContain("masterGain: no such param");
    expect(params.masterGain.value).toBe(0.8);
    expect(params.drive.writes).toEqual([]);
    expect(Object.keys(received)).not.toContain("masterGain");
  });

  test("an exclude naming no param throws ParamToolsError instead of silently exposing it", () => {
    expect(() => paramTools(registry(), { exclude: ["mastergain" as "masterGain"] })).toThrow(ParamToolsError);
    expect(() => paramTools(registry(), { exclude: ["mastergain" as "masterGain"] })).toThrow(/"mastergain".*Params: cutoff/);
  });
});

describe("paramTools actions", () => {
  const warmer = (params: ReturnType<typeof registry>, clamp: boolean) =>
    paramTools(params, {
      actions: {
        make_warmer: {
          description: "Lower the brightness and add drive.",
          update: (current) => ({
            cutoff: clamp ? Math.max(20, current.cutoff * 0.7) : current.cutoff - 1000,
            drive: Math.min(1, current.drive + 0.2),
          }),
        },
      },
    });

  test("becomes a zero-argument tool that writes its patch as one change", async () => {
    const params = registry();
    const tool = get(warmer(params, true), "make_warmer");
    expect(tool.description).toBe("Lower the brightness and add drive.");
    expect(tool.inputSchema).toEqual({ type: "object", properties: {} });
    const result = await tool.call({});
    expect(result.isError).toBeUndefined();
    expect(params.cutoff.value).toBeCloseTo(840);
    expect(params.drive.value).toBeCloseTo(0.2);
  });

  test("a patch outside range is refused, not clamped, and the error says the range and that actions must clamp", async () => {
    const params = registry();
    params.cutoff.value = 500;
    const result = await get(warmer(params, false), "make_warmer").call({});
    expect(result.isError).toBe(true);
    expect(result.content).toContain("cutoff: -500 is outside 20 to 20000");
    expect(result.content).toContain('Action "make_warmer"');
    expect(result.content).toMatch(/never clamped/);
    expect(params.cutoff.value).toBe(500);
    expect(params.drive.writes).toEqual([]);
  });

  test("a throwing update is reported to the agent, nothing is written", async () => {
    const params = registry();
    const tools = paramTools(params, {
      actions: {
        boom: {
          description: "Explodes.",
          update: () => {
            throw new Error("bad idea");
          },
        },
      },
    });
    const result = await get(tools, "boom").call({});
    expect(result).toMatchObject({ isError: true, content: 'Action "boom" failed: bad idea' });
  });

  test("an action cannot take a built-in tool's name", () => {
    expect(() => paramTools(registry(), { actions: { set_params: { description: "x", update: () => ({}) } } })).toThrow(ParamToolsError);
  });
});

describe("paramTools onChange", () => {
  test("is called once per successful call with the tool and every change", async () => {
    const calls: [string, readonly ParamChange[]][] = [];
    const params = registry();
    const tools = paramTools(params, {
      onChange: (tool, changes) => calls.push([tool, changes]),
      actions: { warm: { description: "w", update: (c) => ({ cutoff: c.cutoff - 200 }) } },
    });
    await set(tools, { cutoff: 1000, waveform: "square", drive: 0 });
    await get(tools, "warm").call({});
    expect(calls).toEqual([
      [
        "set_params",
        [
          { name: "cutoff", before: 1200, after: 1000 },
          { name: "waveform", before: "saw", after: "square" },
        ],
      ],
      ["warm", [{ name: "cutoff", before: 1000, after: 800 }]],
    ]);
  });

  test("is not called for a refused call or a call that changed nothing", async () => {
    const calls: unknown[] = [];
    const tools = paramTools(registry(), { onChange: (...args) => calls.push(args) });
    await set(tools, { cutoff: 99999 });
    await set(tools, { cutoff: 1200 });
    expect(calls).toEqual([]);
  });

  test("an exception in onChange does not fail the call", async () => {
    const params = registry();
    const tools = paramTools(params, {
      onChange: () => {
        throw new Error("history is broken");
      },
    });
    const result = await set(tools, { cutoff: 700 });
    expect(result.isError).toBeUndefined();
    expect(params.cutoff.value).toBe(700);
  });
});
