import type { SamplerZoneInput } from "@audiorective/daw/project";
import { INSTRUMENTS, type InstrumentId } from "./score/instruments";

/** One recorded note of a sample set: where it plays unshifted and, for a sustained sound, the loop that holds it. */
type ManifestZone = { root: number; loopStart?: number; loopEnd?: number; cents?: number };
/** One dynamic of an instrument: the velocities it answers to (0 to 1) and its notes. */
type ManifestLayer = { name: string; lowVelocity: number; highVelocity: number; zones: ManifestZone[] };
/**
 * An instrument's entry in `public/samples/manifest.json`: a plain list of roots (one MP3 each, `<set>/<root>.mp3`, plays once),
 * or layers (FLAC, `<set>/<layer>/<root>.flac`, with sustain loops where a zone has them).
 */
export type ManifestEntry = number[] | { format: "flac"; layers: ManifestLayer[] };

const manifests = new Map<string, Promise<Record<string, ManifestEntry>>>();
const zoneCache = new Map<string, Promise<SamplerZoneInput[]>>();

/** Every layer of a set as plain layers: a plain list of roots is one layer of one-shot MP3 notes. */
export function layersOf(entry: ManifestEntry): { name: string | undefined; lowVelocity: number; highVelocity: number; zones: ManifestZone[] }[] {
  return Array.isArray(entry)
    ? [{ name: undefined, lowVelocity: 0, highVelocity: 1, zones: entry.map((root) => ({ root })) }]
    : entry.layers.map((l) => ({ ...l }));
}

/** The keys each root answers to: halfway to its neighbours, the outer two reaching the ends of the keyboard. */
export function keyRanges(roots: readonly number[]): { lowNote: number; highNote: number }[] {
  return roots.map((root, i) => ({
    lowNote: i === 0 ? 0 : Math.floor((roots[i - 1] + root) / 2) + 1,
    highNote: i === roots.length - 1 ? 127 : Math.floor((root + roots[i + 1]) / 2),
  }));
}

/** One decoded sample: its rate and its first channel. */
export type Decoded = Readonly<{ sampleRate: number; data: Float32Array }>;

/** The sampler zones of one set: each root covers the keys nearest it, and each dynamic layer of a layered set has its own zones. `load` gets a path under `public/samples`. */
export async function buildZones(
  entry: ManifestEntry,
  set: Readonly<{ sample: string; name: string; release: number }>,
  load: (path: string) => Promise<Decoded>,
): Promise<SamplerZoneInput[]> {
  const { sample, name, release } = set;
  const flac = !Array.isArray(entry);
  const out: SamplerZoneInput[] = [];
  for (const layer of layersOf(entry)) {
    const ranges = keyRanges(layer.zones.map((z) => z.root));
    const decoded = await Promise.all(layer.zones.map(({ root }) => load(flac ? `${sample}/${layer.name}/${root}.flac` : `${sample}/${root}.mp3`)));
    layer.zones.forEach((z, i) => {
      out.push({
        id: layer.name ? `${sample}-${layer.name}-${z.root}` : `${sample}-${z.root}`,
        name: layer.name ? `${name} ${layer.name} ${z.root}` : `${name} ${z.root}`,
        audio: { sampleRate: decoded[i].sampleRate, channels: [decoded[i].data] },
        rootNote: z.root,
        ...ranges[i],
        release,
        volume: 1,
        ...(z.loopStart !== undefined && z.loopEnd !== undefined ? { loopStart: z.loopStart, loopEnd: z.loopEnd } : {}),
        ...(flac ? { lowVelocity: layer.lowVelocity, highVelocity: layer.highVelocity } : {}),
      });
    });
  }
  return out;
}

/** Decode an instrument's sample set into sampler zones. `base` is where `samples/` is served (the page's own by default). */
export function loadZones(context: BaseAudioContext, id: InstrumentId, base = "./samples"): Promise<SamplerZoneInput[]> {
  const { sample, release, name } = INSTRUMENTS[id];
  const key = `${base}:${sample}:${release}`;
  let zones = zoneCache.get(key);
  if (!zones) {
    zones = (async () => {
      if (!manifests.has(base))
        manifests.set(
          base,
          fetch(`${base}/manifest.json`).then((r) => r.json()),
        );
      return buildZones((await manifests.get(base)!)[sample], { sample, name, release }, async (path) => {
        const buffer = await context.decodeAudioData(await (await fetch(`${base}/${path}`)).arrayBuffer());
        return { sampleRate: buffer.sampleRate, data: buffer.getChannelData(0) };
      });
    })();
    zoneCache.set(key, zones);
  }
  return zones;
}
