/** An effect made from a `defineModule` module: any module with an audio input and an audio output can be a track insert. Reads: core modules, effects `Effect`. Owns the module it builds. */
import type { Module, ModuleType, Param } from "@audiorective/core";
import { Effect } from "@audiorective/effects";
import { defineEffect, type EffectDefinition, type EffectInstance, type EffectParameter } from "./effect-preset";

/** Options of `moduleEffect`. */
export type ModuleEffectOptions = Readonly<{
  /** The effect's ID in the song (a `custom` slot's `effect`); default the module's `type`. */
  id?: string;
  /** Display name; default the module's `title`. */
  name?: string;
  /** The input jack the track's audio enters; default the module's first audio input that carries no voices. */
  input?: string;
  /** The output jack the effect sends on; default the module's first audio output that carries no voices. */
  output?: string;
}>;

class ModuleEffect extends Effect<Record<string, Param<number>>> {
  static override readonly type = "module";
  readonly module: Module;

  constructor(context: BaseAudioContext, module: Module, input: string, output: string, keys: readonly string[], wet: number) {
    const inJack = module.jack(input)!;
    const outJack = module.jack(output)!;
    const params = Object.fromEntries(
      Object.entries(module.params as unknown as Record<string, unknown>).filter(([, param]) => typeof (param as Param<unknown>).value === "number"),
    ) as Record<string, Param<number>>;
    // The module is the wet arm when its output is the one it is wired from (its latency then reaches the dry arm); another output jack is a bare node.
    super(context, { input: inJack.node, output: module.output === outJack.node ? module : outJack.node }, () => ({ params, cells: {} }), { wet });
    this.module = module;
    this.declareKeyInputs(Object.fromEntries(keys.map((key) => [key, module.jack(key)!.node])));
  }

  override dispose(): void {
    this.module.dispose();
    super.dispose();
  }
}

/**
 * An `EffectDefinition` made from a module type: a track's insert that runs one module on the track's audio (stereo in, stereo out). Every number param of the module is a parameter of the effect, with the module's
 * range, unit and step, that a lane, a macro and `setDeviceParameter` can drive; choice and toggle params keep their defaults. Pass the result in `WorkspaceOptions.effects` and put it on a track with `definition.slot({ id })`.
 * The module's other audio inputs (without voices) are the insert's extra inputs by jack name, which a sidechain can feed (`project.setEffectSidechain`). The module type loads for the context when the insert is built. Throws for a module with no audio input or output without voices, a jack that is not one, and a param named `wet` or `enabled`.
 */
export function moduleEffect(type: ModuleType, options: ModuleEffectOptions = {}): EffectDefinition {
  const description = type.describe();
  const first = (direction: "in" | "out") =>
    Object.entries(description.jacks).find(([, jack]) => jack.direction === direction && jack.signal === "audio" && !jack.voices)?.[0];
  const input = options.input ?? first("in");
  const output = options.output ?? first("out");
  const check = (key: string | undefined, direction: "in" | "out") => {
    const jack = key === undefined ? undefined : description.jacks[key];
    if (!jack || jack.direction !== direction || jack.signal !== "audio")
      throw new RangeError(
        `moduleEffect "${type.type}" needs an audio ${direction === "in" ? "input" : "output"} jack${key ? ` and "${key}" is not one` : ""}; the module has ${Object.keys(description.jacks).join(", ") || "no jacks"}.`,
      );
  };
  check(input, "in");
  check(output, "out");
  // The module's other audio inputs are the insert's extra inputs, by jack name: a ducking module's `key`, a vocoder's `carrier`.
  const keys = Object.entries(description.jacks)
    .filter(([key, jack]) => key !== input && jack.direction === "in" && jack.signal === "audio" && !jack.voices)
    .map(([key]) => key);
  const parameters: EffectParameter[] = [];
  for (const [key, param] of Object.entries(description.params)) {
    if (param.kind !== "number") continue;
    if (key === "wet" || key === "enabled" || key.includes(":"))
      throw new RangeError(
        `moduleEffect "${type.type}" cannot expose its param "${key}": an effect's own "wet" and "enabled" take those names, and an ID has no ":".`,
      );
    parameters.push({
      id: key,
      name: param.label,
      min: param.min!,
      max: param.max!,
      default: param.default as number,
      ...(param.step === 1 ? { step: 1 as const } : {}),
      ...(param.unit === undefined ? {} : { unit: param.unit }),
    });
  }
  return defineEffect({
    id: options.id ?? type.type,
    name: options.name ?? type.title,
    parameters,
    create: async (context, slot) => {
      await type.load(context);
      const values = Object.fromEntries(slot.parameters.map((row) => [row.id, row.value]));
      const module = new type(context, { params: values as never });
      return new ModuleEffect(context, module, input!, output!, keys, slot.enabled ? slot.wet : 0) as unknown as EffectInstance;
    },
  });
}
