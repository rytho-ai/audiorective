import type { SamplerZoneInput } from "@audiorective/daw/project";
import { drumForKey, type DrumMap, GM_DRUMS, type InstrumentId, isKit } from "@audiorective/score";
import { instrumentName } from "./names";

/** The sample set each instrument plays (a folder of `public/samples/`; see DEVELOPMENT.md) and how long a note takes to die away after it is released, in seconds. */
export const INSTRUMENT_SOUNDS: Record<InstrumentId, Readonly<{ sample: string; release: number }>> = {
  flute: { sample: "flute", release: 0.18 },
  clarinet: { sample: "clarinet", release: 0.18 },
  trumpet: { sample: "trumpet", release: 0.15 },
  violin: { sample: "violin", release: 0.22 },
  viola: { sample: "viola", release: 0.22 },
  cello: { sample: "cello", release: 0.25 },
  piano: { sample: "piano", release: 0.35 },
  soprano: { sample: "choir", release: 0.3 },
  alto: { sample: "choir", release: 0.3 },
  tenor: { sample: "choir", release: 0.3 },
  bass: { sample: "choir", release: 0.3 },
  guitar: { sample: "nylon", release: 0.3 },
  electric: { sample: "clean", release: 0.25 },
  drive: { sample: "drive", release: 0.12 },
  bassguitar: { sample: "bass", release: 0.15 },
  drums: { sample: "drums", release: 0.3 },
};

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

/** One velocity layer of a kit piece: its FLAC under `public/samples/drums/` and the velocities (0 to 1) it answers to. */
type KitLayer = { file: string; lowVelocity: number; highVelocity: number };
/** `public/samples/drums/manifest.json`: which piece each GM key plays, the layers of each piece and the choke groups. */
export type KitManifest = {
  chokeGroups: Record<string, { members: number[] }>;
  keys: Record<string, { gmName: string; piece: string; chokeGroup: string | null }>;
  pieces: Record<string, { layers: KitLayer[] }>;
};

/** The release of a hi-hat zone: short, because the choke group ends an open hi-hat by releasing it with this. */
export const KIT_HIHAT_RELEASE = 0.015;
/** The release of every other drum: what a stop or an all-notes-off fades over. */
export const KIT_RELEASE = 0.25;

/**
 * The sampler zones of a drum kit: one zone per GM key and velocity layer, each on its own key (`lowNote` = `highNote` = `rootNote`, so a
 * drum is never repitched), played once from the start (no loop) and given the hi-hat choke group where the manifest says. A key the drum
 * map sounds with a piece but the manifest has no file for (35, 40, 57) gets the same layers as the key it shares a piece with.
 * `load` gets a path under `public/samples/drums`; the zones of a file share one decoded buffer.
 */
export async function buildKitZones(
  kit: KitManifest,
  set: Readonly<{ name: string }>,
  load: (path: string) => Promise<Decoded>,
  drums: DrumMap = GM_DRUMS,
): Promise<SamplerZoneInput[]> {
  const decoded = new Map<string, Promise<{ sampleRate: number; channels: Float32Array[] }>>();
  const audioOf = (file: string) => {
    let a = decoded.get(file);
    if (!a) decoded.set(file, (a = load(file).then((d) => ({ sampleRate: d.sampleRate, channels: [d.data] }))));
    return a;
  };
  // Every key that sounds, with the manifest key whose layers it uses.
  const wanted = new Map<number, number>(Object.keys(kit.keys).map((k) => [Number(k), Number(k)]));
  for (const piece of drums) {
    const own = piece.keys.find((k) => wanted.get(k) === k);
    if (own !== undefined) for (const key of piece.keys) if (!wanted.has(key)) wanted.set(key, own);
  }
  const out: SamplerZoneInput[] = [];
  for (const [key, from] of [...wanted].sort((a, b) => a[0] - b[0])) {
    const entry = kit.keys[String(from)];
    const choke = entry.chokeGroup ?? undefined;
    for (const layer of kit.pieces[entry.piece].layers) {
      const name = /_([a-z]+)\.flac$/.exec(layer.file)?.[1] ?? "main";
      out.push({
        id: `drums-${key}-${name}`,
        name: `${set.name} ${drumForKey(key, drums)?.name ?? entry.gmName} ${name}`,
        audio: await audioOf(layer.file),
        rootNote: key,
        lowNote: key,
        highNote: key,
        release: choke ? KIT_HIHAT_RELEASE : KIT_RELEASE,
        volume: 1,
        lowVelocity: layer.lowVelocity,
        highVelocity: layer.highVelocity,
        ...(choke ? { chokeGroup: choke } : {}),
      });
    }
  }
  return out;
}

/** Decode an instrument's sample set into sampler zones. `base` is where `samples/` is served (the page's own by default). */
export function loadZones(context: BaseAudioContext, id: InstrumentId, base = "./samples"): Promise<SamplerZoneInput[]> {
  const { sample, release } = INSTRUMENT_SOUNDS[id];
  const name = instrumentName(id);
  const key = `${base}:${sample}:${release}`;
  let zones = zoneCache.get(key);
  if (!zones) {
    zones = (async () => {
      if (isKit(id)) {
        const kit = (await (await fetch(`${base}/${sample}/manifest.json`)).json()) as KitManifest;
        return buildKitZones(kit, { name }, async (path) => {
          const buffer = await context.decodeAudioData(await (await fetch(`${base}/${sample}/${path}`)).arrayBuffer());
          return { sampleRate: buffer.sampleRate, data: buffer.getChannelData(0) };
        });
      }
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
