import { VoiceMix, defineGraph, type GraphHandle, type Module } from "@audiorective/core";
import { MidiToCv } from "@audiorective/midi/web";
import { dspSpecOf } from "@audiorective/core/internal";
import type { JackRef, Plugin } from "./definePlugin";

/** A plugin's modules, made and wired in one context. */
export interface WiredPlugin {
  /** Where notes go in. */
  readonly keys: MidiToCv;
  /** The modules by their name in the plugin. */
  readonly modules: Readonly<Record<string, Module>>;
  /** Connect a stereo source here for an effect. */
  readonly input?: AudioNode;
  /** Stereo; already connected to the destination given. */
  readonly output: AudioNode;
  /** Resolves when every module has taken its settings: await it before an offline render. */
  settled(): Promise<void>;
  dispose(): void;
}

/** Makes the plugin's modules in `context` and wires them, for a render or a graph of your own. A page uses `openPlugin` instead. */
export async function wirePlugin(plugin: Plugin, context: BaseAudioContext, destination: AudioNode = context.destination): Promise<WiredPlugin> {
  await Promise.all([MidiToCv, VoiceMix, ...Object.values(plugin.modules)].map((T) => T.load(context)));
  const keys = new MidiToCv(context, { voices: plugin.voices, params: plugin.settings.keys as object });
  const modules: Record<string, Module> = {};
  for (const [k, T] of Object.entries(plugin.modules)) {
    const voiced = Object.values(T.describe().jacks).some((j) => j.voices);
    modules[k] = new T(context, { ...(voiced ? { voices: plugin.voices } : {}), params: plugin.settings[k] }) as Module;
  }
  const output = new ChannelMergerNode(context, { numberOfInputs: 2 });
  output.connect(destination);
  const jack = (r: JackRef) =>
    r.module === "keys" ? (keys.jacks as Record<string, (typeof keys.jacks)["pitch"]>)[r.jack]! : modules[r.module]!.jacks[r.jack]!;
  const input = plugin.kind === "effect" ? new ChannelSplitterNode(context, { numberOfOutputs: 2 }) : undefined;
  const clock = input ? new ConstantSourceNode(context, { offset: -1 }) : undefined;
  clock?.start();
  const graph: GraphHandle = defineGraph(
    () =>
      plugin.cables.map(([a, b]) => {
        const track = input && a.module === "input";
        const from = track ? (a.jack === "beat" || a.jack === "tempo" ? clock : input) : jack(a);
        return [
          from,
          b.module === "out" ? output : jack(b),
          {
            ...(track ? { output: a.jack === "right" ? 1 : 0 } : {}),
            ...(b.module === "out" ? { input: b.jack === "left" ? 0 : 1 } : {}),
          },
        ];
      }) as never,
    { context },
  );
  for (const [id, { start }] of Object.entries(plugin.data)) if (start) void fillData(plugin, modules, id, start, 0);
  const refused = graph.refused.value[0];
  if (refused) throw new Error(refused.message);
  const every = [keys, ...Object.values(modules)];
  return {
    keys,
    input,
    modules,
    output,
    settled: async () => void (await Promise.all(every.map((m) => m.settled()))),
    dispose() {
      graph.dispose();
      clock?.stop();
      input?.disconnect();
      output.disconnect();
      for (const m of every) m.dispose();
    },
  };
}

/** Gives a data entry's table new samples, crossed over in `fade` seconds; resolves when the audio thread has them. */
export function fillData(
  plugin: Plugin,
  modules: Readonly<Record<string, Module>>,
  id: string,
  samples: Float32Array,
  fade?: number,
): Promise<unknown> {
  const d = plugin.data[id]!;
  const m = modules[d.module]! as unknown as {
    params: Record<string, { value: number }>;
    tables: Record<string, { length: number; set(x: Float32Array, o?: object): Promise<unknown> }>;
  };
  let full = samples;
  if (d.length) {
    full = new Float32Array(tableLength(plugin, id));
    full.set(samples);
    m.params[d.length]!.value = samples.length;
  }
  return m.tables[d.table]!.set(full, fade === undefined ? {} : { fade });
}
export function tableLength(plugin: Plugin, id: string): number {
  const d = plugin.data[id]!;
  const length = dspSpecOf(plugin.modules[d.module]!)?.kernel.tables?.[d.table]?.length;
  if (!length) throw new Error(`openPlugin: ${d.module} has no table "${d.table}"; data.${id} points at it`);
  return length;
}
