// Builds a patch in the browser with the real library.
import { VoiceMix, defineGraph } from "@audiorective/core";
import { MidiToCv } from "@audiorective/midi/web";

export async function build(patch: any, context: BaseAudioContext, destination: AudioNode = context.destination) {
  const m: Record<string, any> = {};
  for (const T of new Set<any>([MidiToCv, VoiceMix, ...Object.values(patch.modules)])) await T.load(context);
  m.keys = new MidiToCv(context, { voices: patch.voices });
  for (const [k, T] of Object.entries<any>(patch.modules)) {
    const mono = Object.values<any>(T.describe().jacks).every((j) => !j.voices);
    m[k] = new T(context, { ...(mono ? {} : { voices: patch.voices }), params: patch.set[k] });
  }
  for (const [k, params] of Object.entries<any>(patch.mixes)) m[k] = new VoiceMix(context, { voices: patch.voices, params });
  const at = (s: string) => {
    const [a, b] = s.split(".") as [string, string];
    return m[a].jacks[b];
  };
  const out = new ChannelMergerNode(context, { numberOfInputs: 2 });
  out.connect(destination);
  const graph = defineGraph(
    () =>
      [
        ...patch.cables.map(([a, b]: [string, string]) => [at(a), at(b)]),
        [at(patch.outs[0]), out, { input: 0 }],
        [at(patch.outs[1]), out, { input: 1 }],
      ] as never,
    { context },
  );
  if (graph.refused.value.length) throw new Error(graph.refused.value[0]!.message);
  for (const x of Object.values(m)) await x.settled();
  return m;
}
