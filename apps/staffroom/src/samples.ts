import type { SamplerZoneInput } from "@audiorective/daw/project";
import { INSTRUMENTS, type InstrumentId } from "./score/instruments";

let manifest: Promise<Record<string, number[]>> | undefined;
const zoneCache = new Map<string, Promise<SamplerZoneInput[]>>();

/** Decode a sample set into sampler zones, each covering the keys nearest its root. */
export function loadZones(context: BaseAudioContext, id: InstrumentId): Promise<SamplerZoneInput[]> {
  const { sample, release, name } = INSTRUMENTS[id];
  const key = `${sample}:${release}`;
  let zones = zoneCache.get(key);
  if (!zones) {
    zones = (async () => {
      manifest ??= fetch("./samples/manifest.json").then((r) => r.json());
      const roots = (await manifest)[sample];
      const buffers = await Promise.all(
        roots.map(async (root) => {
          const bytes = await (await fetch(`./samples/${sample}/${root}.mp3`)).arrayBuffer();
          return context.decodeAudioData(bytes);
        }),
      );
      return roots.map((root, i) => {
        const buffer = buffers[i];
        const lowNote = i === 0 ? 0 : Math.floor((roots[i - 1] + root) / 2) + 1;
        const highNote = i === roots.length - 1 ? 127 : Math.floor((root + roots[i + 1]) / 2);
        return {
          id: `${sample}-${root}`,
          name: `${name} ${root}`,
          audio: { sampleRate: buffer.sampleRate, channels: [buffer.getChannelData(0)] },
          rootNote: root,
          lowNote,
          highNote,
          release,
          volume: 1,
        };
      });
    })();
    zoneCache.set(key, zones);
  }
  return zones;
}
