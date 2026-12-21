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
/** Every file fetched and decoded so far, by URL: the first set a score needs and the full set after it share them, so a file is never fetched twice. */
const fileCache = new Map<string, Promise<Decoded>>();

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

/** How far past the notes a score uses (in semitones) the first set reaches: half a zone, so a note written next to the last one is still near its own zone. */
export const NEEDED_MARGIN = 2;

/**
 * The roots of one layer that the notes `low` to `high` sound on, widened by `NEEDED_MARGIN`: those whose keys, in the full set, meet that span.
 * With the full set's ranges these are the zones the sampler picks for the notes; the set built from them then gives the outer two the keyboard's ends.
 */
export function neededRoots(roots: readonly number[], low: number, high: number): number[] {
  const ranges = keyRanges(roots);
  return roots.filter((_, i) => ranges[i].highNote >= low - NEEDED_MARGIN && ranges[i].lowNote <= high + NEEDED_MARGIN);
}

/**
 * The sampler zones of one set: each root covers the keys nearest it, and each dynamic layer of a layered set has its own zones. `load` gets a path under `public/samples`.
 * With `span`, only the roots the notes from `low` to `high` sound on (`neededRoots`), in every layer: they cover the whole keyboard between them (the outer two reach its ends), so a note
 * outside the span still sounds, shifted from the nearest root, until the full set replaces them.
 */
export async function buildZones(
  entry: ManifestEntry,
  set: Readonly<{ sample: string; name: string; release: number }>,
  load: (path: string) => Promise<Decoded>,
  span?: Readonly<{ low: number; high: number }>,
): Promise<SamplerZoneInput[]> {
  const { sample, name, release } = set;
  const flac = !Array.isArray(entry);
  const out: SamplerZoneInput[] = [];
  for (const full of layersOf(entry)) {
    const roots = span
      ? neededRoots(
          full.zones.map((z) => z.root),
          span.low,
          span.high,
        )
      : undefined;
    const layer = roots ? { ...full, zones: full.zones.filter((z) => roots.includes(z.root)) } : full;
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
 * `load` gets a path under `public/samples/drums`; the zones of a file share one decoded buffer. With `keys`, only those keys (a drum on a key outside them is silent until the full kit replaces it).
 */
export async function buildKitZones(
  kit: KitManifest,
  set: Readonly<{ name: string }>,
  load: (path: string) => Promise<Decoded>,
  drums: DrumMap = GM_DRUMS,
  keys?: ReadonlySet<number>,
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
    if (keys && !keys.has(key)) continue;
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

/** Fetch and decode a file under `base/`, once: every later ask for it gets the same buffer. */
function decodedFile(context: BaseAudioContext, base: string, path: string, background = false): Promise<Decoded> {
  const url = `${base}/${path}`;
  let file = fileCache.get(url);
  if (!file) {
    file = (async () => {
      const buffer = await context.decodeAudioData(await (await fetch(url, background ? { priority: "low" } : undefined)).arrayBuffer());
      return { sampleRate: buffer.sampleRate, data: buffer.getChannelData(0) };
    })();
    fileCache.set(url, file);
    file.catch(() => fileCache.delete(url)); // a failed fetch is tried again by the next ask
  }
  return file;
}

function manifestOf(base: string) {
  if (!manifests.has(base))
    manifests.set(
      base,
      fetch(`${base}/manifest.json`).then((r) => r.json()),
    );
  return manifests.get(base)!;
}

/** The notes of a part, as the keys they sound: the sampler plays a note at its sounding pitch (the clip's own), so a transposing instrument needs no shift here. */
export type SoundedNotes = readonly number[];

/**
 * The first set of an instrument for a score that sounds `notes`: the zones those notes play on (a pitched instrument), or the drums they hit (a kit), plus `complete`,
 * which says the set is already the whole instrument. Without notes it is the middle of the keyboard (a kit: kick, snare, closed hi-hat). The rest is `loadZones`.
 */
export async function loadNeededZones(
  context: BaseAudioContext,
  id: InstrumentId,
  notes: SoundedNotes,
  base = "./samples",
): Promise<{ zones: SamplerZoneInput[]; complete: boolean }> {
  const { sample, release } = INSTRUMENT_SOUNDS[id];
  const name = instrumentName(id);
  if (isKit(id)) {
    const kit = (await (await fetch(`${base}/${sample}/manifest.json`)).json()) as KitManifest;
    const keys = new Set(notes.length ? notes : [36, 38, 42]);
    const zones = await buildKitZones(kit, { name }, (path) => decodedFile(context, `${base}/${sample}`, path), GM_DRUMS, keys);
    return { zones, complete: false }; // the keys the drum map aliases (35, 40, 57) are not in the manifest: the full kit is always filled in
  }
  const entry = (await manifestOf(base))[sample];
  const low = notes.length ? Math.min(...notes) : 60;
  const high = notes.length ? Math.max(...notes) : 60;
  const zones = await buildZones(entry, { sample, name, release }, (path) => decodedFile(context, base, path), { low, high });
  const total = layersOf(entry).reduce((n, l) => n + l.zones.length, 0);
  return { zones, complete: zones.length === total };
}

/** Decode an instrument's sample set into sampler zones. `base` is where `samples/` is served (the page's own by default). `background` fetches the files that are not loaded yet at low priority. */
export function loadZones(
  context: BaseAudioContext,
  id: InstrumentId,
  base = "./samples",
  { background = false }: Readonly<{ background?: boolean }> = {},
): Promise<SamplerZoneInput[]> {
  const { sample, release } = INSTRUMENT_SOUNDS[id];
  const name = instrumentName(id);
  const key = `${base}:${sample}:${release}`;
  let zones = zoneCache.get(key);
  if (!zones) {
    zones = (async () => {
      if (isKit(id)) {
        const kit = (await (await fetch(`${base}/${sample}/manifest.json`)).json()) as KitManifest;
        return buildKitZones(kit, { name }, (path) => decodedFile(context, `${base}/${sample}`, path, background));
      }
      return buildZones((await manifestOf(base))[sample], { sample, name, release }, (path) => decodedFile(context, base, path, background));
    })();
    zoneCache.set(key, zones);
    zones.catch(() => zoneCache.delete(key));
  }
  return zones;
}
