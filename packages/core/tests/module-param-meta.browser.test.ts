import { describe, expect, it } from "vitest";
import { defineModule, dsp, formatParamValue, jack, param, toNormalized, type ParamDescription } from "../src";

// A module instance's params carry every meta field `Type.describe()` lists, whichever way the module is built.

const specs = {
  cutoff: param.number({ default: 1000, min: 60, max: 12000, step: 1, label: "Cutoff", unit: "Hz", scale: "log" }),
  level: param.number({ default: 0.5, min: 0, max: 1 }),
  shape: param.choice({ default: "saw", choices: ["sine", "saw", "square"], label: "Shape" }),
  sync: param.toggle({ default: true, label: "Sync" }),
};

const Native = defineModule({
  type: "meta-native",
  title: "Meta native",
  params: specs,
  jacks: { out: jack.audioOut() },
  build: () => ({}),
});

const Kernel = defineModule({
  type: "meta-dsp",
  title: "Meta dsp",
  params: specs,
  jacks: { out: jack.audioOut() },
  dsp: dsp({
    sample({ outputs }) {
      outputs.out = 0;
    },
  }),
});

function expectLiveMatchesDescribe(m: { params: Record<string, any> }, described: Record<string, ParamDescription>) {
  for (const [key, d] of Object.entries(described)) {
    const live = m.params[key];
    expect(live.kind, `${key}.kind`).toBe(d.kind);
    expect(live.label, `${key}.label`).toBe(d.label);
    expect(live.defaultValue, `${key}.default`).toBe(d.default);
    if (d.kind === "number") {
      expect(live.min, `${key}.min`).toBe(d.min);
      expect(live.max, `${key}.max`).toBe(d.max);
      expect(live.step, `${key}.step`).toBe(d.step);
      expect(live.unit, `${key}.unit`).toBe(d.unit);
      expect(live.scale, `${key}.scale`).toBe(d.scale);
    } else {
      expect(live.min).toBeUndefined();
      expect(live.unit).toBeUndefined();
    }
    if (d.kind === "choice") expect([...live.choices], `${key}.choices`).toEqual(d.choices);
    else expect(live.choices).toBeUndefined();
  }
}

describe.each([
  ["a build module", Native],
  ["a dsp module", Kernel],
])("%s: the live params carry what describe() says", (_name, Type) => {
  it("number, choice and toggle params carry kind, label, default, min, max, step, unit, scale and choices", async () => {
    const ctx = new AudioContext();
    await Type.load(ctx);
    const m = new Type(ctx);
    expectLiveMatchesDescribe(m as never, Type.describe().params);
    expect(m.describe().params.cutoff).toMatchObject({ scale: "log", unit: "Hz", step: 1, label: "Cutoff" });
    m.dispose();
    await ctx.close();
  });

  it("a log param's position and text follow its scale and unit", async () => {
    const ctx = new AudioContext();
    await Type.load(ctx);
    const m = new Type(ctx, { params: { cutoff: 1100 } });
    const cutoff = m.params.cutoff;
    const d = Type.describe().params.cutoff!;
    const spec = { min: d.min!, max: d.max!, scale: d.scale! };
    expect(cutoff.position).toBeCloseTo(toNormalized(spec, 1100), 12);
    expect(cutoff.position).toBeCloseTo(0.549, 3); // log: 1100 Hz is past the middle of 60 to 12000, not 9 % along
    expect(cutoff.format()).toBe(formatParamValue(1100, "Hz"));
    expect(cutoff.format()).toBe("1.1 kHz");
    cutoff.position = 0.5;
    expect(Math.abs(cutoff.value - Math.sqrt(60 * 12000))).toBeLessThanOrEqual(0.5); // the geometric middle, rounded to the step of 1
    expect(m.params.level.unit).toBeUndefined();
    expect(m.params.level.scale).toBe("linear");
    expect(m.params.shape.format()).toBe("saw");
    expect(m.params.sync.format()).toBe("on");
    m.dispose();
    await ctx.close();
  });
});
