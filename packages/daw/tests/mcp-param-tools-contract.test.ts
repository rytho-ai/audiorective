// `paramTools` (in the browser-safe `@audiorective/mcp/page`) describes params structurally and imports no audiorective package. This file is
// type-checked by `pnpm -r run typecheck` and proves core's real registries are accepted, `update` is typed from them, and a core `Param` with
// `choices` refuses what an agent may not write.
import { AudioProcessor, Param, type ParamOptions } from "@audiorective/core";
import { paramTools, type ParamLike } from "@audiorective/mcp/page";
import { describe, expect, expectTypeOf, test } from "vitest";

type Waveform = "sine" | "saw" | "square";

class Synth extends AudioProcessor<{ cutoff: Param<number>; waveform: Param<Waveform>; bypass: Param<boolean>; masterGain: Param<number> }> {
  constructor(context: BaseAudioContext) {
    const node = new GainNode(context);
    super(context, ({ param }) => ({
      params: {
        cutoff: param({ default: 1200, min: 20, max: 20000 }),
        waveform: param<Waveform>({ default: "saw", choices: ["sine", "saw", "square"] }),
        bypass: param({ default: false }),
        masterGain: param({ default: 0.8, min: 0, max: 1.5, bind: node.gain }),
      },
    }));
  }
  get output() {
    return undefined;
  }
}

describe("paramTools accepts core's params", () => {
  test("a Param is a ParamLike, and ParamOptions.choices is the same list", () => {
    expectTypeOf<Param<number>>().toMatchTypeOf<ParamLike<number>>();
    expectTypeOf<Param<Waveform>>().toMatchTypeOf<ParamLike<Waveform>>();
    expectTypeOf<NonNullable<ParamOptions<Waveform>["choices"]>>().toEqualTypeOf<NonNullable<Param<Waveform>["choices"]>>();
  });

  test("AudioProcessor['params'] is accepted and update is typed from the registry", () => {
    type Registry = InstanceType<typeof Synth>["params"];
    const tools = (params: Registry) =>
      paramTools(params, {
        exclude: ["masterGain"],
        actions: {
          warmer: {
            description: "Warmer.",
            update: (current) => {
              expectTypeOf(current.cutoff).toEqualTypeOf<number>();
              expectTypeOf(current.waveform).toEqualTypeOf<Waveform>();
              expectTypeOf(current.bypass).toEqualTypeOf<boolean>();
              // @ts-expect-error an excluded param is not in `current`
              void current.masterGain;
              return { cutoff: Math.max(20, current.cutoff * 0.7), waveform: "sine" };
            },
          },
          wrong: {
            description: "Type errors.",
            // @ts-expect-error cutoff is a number, waveform is a union
            update: () => ({ cutoff: "high", waveform: "triangle" }),
          },
        },
      });
    expectTypeOf(tools).returns.toMatchTypeOf<{ name: string }[]>();
    const misspelled = () =>
      // @ts-expect-error exclude names must be registry keys
      paramTools({} as Registry, { exclude: ["nope"] });
    expectTypeOf(misspelled).toBeFunction();
  });

  test("a real Param with choices: the agent's write outside the list is refused with the choices and nothing changes", async () => {
    const params = {
      cutoff: new Param<number>({ default: 1200, min: 20, max: 20000 }),
      waveform: new Param<Waveform>({ default: "saw", choices: ["sine", "saw", "square"] }),
    };
    const set = paramTools(params).find((tool) => tool.name === "set_params")!;
    const refused = await set.call({ values: { waveform: "triangle" } });
    expect(refused.isError).toBe(true);
    expect(refused.content).toContain('"sine", "saw", "square"');
    expect(params.waveform.value).toBe("saw");
    expect((await set.call({ values: { waveform: "square", cutoff: 300 } })).isError).toBeUndefined();
    expect([params.waveform.value, params.cutoff.value]).toEqual(["square", 300]);
  });
});
