/** A MIDI track's saved sampler: its validation, normalization and equality. Pure; reads nothing outside `daw/project`'s own types. */
import type { ProjectAudio } from "./model";

/** One sample of a track's saved sampler: its audio, the key range it answers to, and how it plays. Frozen. */
export type SamplerZone = Readonly<{
  /** Unique within the track's sampler; letters, digits, `-` and `_`, up to 64 characters. */
  id: string;
  /** Optional display name, such as "Kick". */
  name?: string;
  /** The sample: 1 or 2 equal-length channels, 8000 to 192000 Hz, up to 60 seconds. Saved as a WAV entry in the `.dawproject`. */
  audio: ProjectAudio;
  /** MIDI note (0-127) at which the sample plays at its natural pitch; other notes transpose by the difference in semitones. */
  rootNote: number;
  /** Lowest MIDI note (0-127) this zone plays. */
  lowNote: number;
  /** Highest MIDI note (0-127) this zone plays; at least `lowNote`. */
  highNote: number;
  /** Seconds of fade-out when a voice is released, 0 to 30. */
  release: number;
  /** Zone level, 0 to 1. */
  volume: number;
  /**
   * Choke group: a new note on this zone releases the sounding voices of every other zone with the same group, each with its own `release` fade, at the new note's start time.
   * 1 to 64 letters, digits, `-` or `_`; absent when the zone is in no group. A zone does not choke itself: repeated notes of one zone layer, as without a group.
   * It is the saved-sampler form of a pad bank's choke group (`PadBank`'s `group`): an open hat (key 46) stops when a closed hat (key 42) plays. It applies to every way the track sounds, including offline renders and a reopened file.
   * A cut starts at the new note's own start time, so a note scheduled ahead cuts at its time and one withdrawn before it starts cuts nothing; voices that start at or after that time are not touched.
   * Changing a group is one Undo step and a new version, writing the same group again changes nothing, and it is saved in the file, listed in `overview()` and `read_project`, and accepted by `applyEdits` and the MCP operation.
   */
  chokeGroup?: string;
  /**
   * Sustain loop, start: seconds into the sample at its natural pitch where each repeat begins. Both `loopStart` and `loopEnd` or neither; `0 <= loopStart < loopEnd <=` the sample's length in seconds.
   * With a loop the zone holds for the note's whole length: the part before `loopStart` plays once, then `loopStart`..`loopEnd` repeats until the note ends, then the voice fades over `release`.
   * The loop is in the sample's own time, so it keeps its place at any transposition, live, in renders and in a reopened file. Without a loop the zone plays once and goes silent when the sample ends.
   * The engine does not crossfade the seam: bake a smooth loop into the sample. Absent when the zone does not loop.
   */
  loopStart?: number;
  /** Sustain loop, end: seconds into the sample at its natural pitch where each repeat ends and jumps back to `loopStart`; see `loopStart`. */
  loopEnd?: number;
  /**
   * Velocity layer, low end: the lowest note velocity (0 to 1, a note's velocity over 127 as it sounds) this zone answers to. Default 0, left out when not set.
   * A note sounds every zone whose key range holds its pitch and whose velocity range holds its velocity, ends included; a note that matches no zone is silent.
   * Layers switch at the boundary: there is no crossfade between them, no round robin and no release samples. A note's velocity still scales the zone's level.
   */
  lowVelocity?: number;
  /** Velocity layer, high end: the highest note velocity (0 to 1) this zone answers to; at least `lowVelocity`. Default 1, left out when not set. See `lowVelocity`. */
  highVelocity?: number;
  /**
   * Fine tuning in cents, -100 to 100 (a hundredth of a semitone each, so -100 is a semitone flat): added to every note the zone sounds, on top of the transposition from `rootNote`
   * and a note's own `detune`, in live playback, offline renders and a reopened file. Default 0, left out when not set or 0. Playback speed (and so length) follows the pitch, as for any repitch.
   */
  tune?: number;
}>;

/** The saved sampler of a MIDI track: its zones, in the order given. A note sounds every zone whose key range holds its pitch and whose velocity range holds its velocity. */
export type TrackSampler = Readonly<{
  /** The zones in the order given; 1 to 128. */
  zones: readonly SamplerZone[];
}>;

/**
 * What `setTrackSampler` takes for one zone. Omitted fields take their defaults: `rootNote` 60 (the zone's key when `lowNote` equals `highNote`), `lowNote` 0, `highNote` 127,
 * `release` 0.005, `volume` 1, `id` the first free `z1`, `z2`, ... An `id` that names a zone the track already has may leave `audio` out and keeps that zone's sample.
 */
export type SamplerZoneInput = Readonly<{
  /** Zone ID; see `SamplerZone.id`. It names the zone in the file and in later edits. */
  id?: string;
  /** Display name; see `SamplerZone.name`. */
  name?: string;
  /** The sample, copied, so later changes to your arrays do not reach the song; see `SamplerZone.audio`. 1 or 2 equal-length `Float32Array`s of finite samples. May be left out only for a zone the track already has, which keeps its sample. */
  audio?: ProjectAudio;
  /** MIDI note at which the sample plays unshifted, integer 0-127. */
  rootNote?: number;
  /** Lowest MIDI note the zone plays, integer 0-127. */
  lowNote?: number;
  /** Highest MIDI note the zone plays, integer 0-127, at least `lowNote`. */
  highNote?: number;
  /** Seconds of fade-out on release, 0 to 30. */
  release?: number;
  /** Zone level, 0 to 1. */
  volume?: number;
  /** Choke group, 1 to 64 letters, digits, `-` or `_`; see `SamplerZone.chokeGroup`. Omitted for no group. */
  chokeGroup?: string;
  /** Sustain loop start in seconds into the sample, with `loopEnd`; see `SamplerZone.loopStart`. A zone that leaves both out plays once. */
  loopStart?: number;
  /** Sustain loop end in seconds into the sample, with `loopStart`; see `SamplerZone.loopStart`. */
  loopEnd?: number;
  /** Lowest velocity the zone answers to, 0 to 1, default 0; see `SamplerZone.lowVelocity`. */
  lowVelocity?: number;
  /** Highest velocity the zone answers to, 0 to 1, at least `lowVelocity`, default 1; see `SamplerZone.lowVelocity`. */
  highVelocity?: number;
  /** Fine tuning in cents, -100 to 100, default 0; see `SamplerZone.tune`. */
  tune?: number;
}>;

/** What `setTrackSampler` takes: 1 to 128 zones. */
export type TrackSamplerInput = Readonly<{
  /** The zones, 1 to 128; they replace the track's sampler as a whole. */
  zones: readonly SamplerZoneInput[];
}>;

export const MAX_SAMPLER_ZONES = 128;
/** The largest fine tuning of a zone in cents, either way. */
export const MAX_ZONE_TUNE = 100;
/** The playback-rate factor of `cents` of tuning: 2 to the power of cents over 1200. */
export const tuneRate = (cents: number): number => 2 ** (cents / 1200);
export const MAX_ZONE_SECONDS = 60;
const MIN_RATE = 8000;
const MAX_RATE = 192000;
export const SAMPLER_ZONE_ID = /^[A-Za-z0-9_-]{1,64}$/;

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
const noteIn = (value: unknown, label: string): number => {
  if (typeof value !== "number" || !Number.isInteger(value) || value < 0 || value > 127)
    throw new RangeError(`Project sampler ${label} must be an integer MIDI note from 0 to 127.`);
  return value;
};

function copyAudio(audio: unknown, label: string): ProjectAudio {
  if (!isRecord(audio) || !Array.isArray(audio.channels))
    throw new TypeError(`Project sampler ${label} audio must be { sampleRate, channels: Float32Array[] }.`);
  const { sampleRate, channels } = audio as { sampleRate: unknown; channels: unknown[] };
  if (typeof sampleRate !== "number" || !Number.isInteger(sampleRate) || sampleRate < MIN_RATE || sampleRate > MAX_RATE)
    throw new RangeError(`Project sampler ${label} audio sampleRate must be an integer from ${MIN_RATE} to ${MAX_RATE} Hz.`);
  if (channels.length < 1 || channels.length > 2) throw new RangeError(`Project sampler ${label} audio needs 1 or 2 channels.`);
  const frames = (channels[0] as Float32Array | undefined)?.length;
  if (!channels.every((channel) => channel instanceof Float32Array && channel.length === frames))
    throw new TypeError(`Project sampler ${label} audio channels must be Float32Arrays of equal length.`);
  if (!frames) throw new RangeError(`Project sampler ${label} audio needs at least one frame.`);
  if (frames > sampleRate * MAX_ZONE_SECONDS)
    throw new RangeError(`Project sampler ${label} audio is longer than ${MAX_ZONE_SECONDS} seconds; a zone holds a sample, not a recording.`);
  for (const channel of channels as Float32Array[])
    for (let i = 0; i < channel.length; i++)
      if (!Number.isFinite(channel[i])) throw new RangeError(`Project sampler ${label} audio holds a sample that is not finite.`);
  return Object.freeze({ sampleRate, channels: Object.freeze((channels as Float32Array[]).map((channel) => channel.slice())) });
}

const ZONE_FIELDS = [
  "id",
  "name",
  "audio",
  "rootNote",
  "lowNote",
  "highNote",
  "release",
  "volume",
  "chokeGroup",
  "loopStart",
  "loopEnd",
  "lowVelocity",
  "highVelocity",
  "tune",
];

/**
 * Validate `input` and build the frozen sampler, copying the audio. `current` is the track's sampler now: a zone that names one of its zones by `id` and gives no `audio` keeps
 * that zone's audio (the same object). Throws with a message naming the zone and the field.
 */
export function normalizeTrackSampler(input: unknown, current: TrackSampler | null): TrackSampler {
  if (!isRecord(input) || !Array.isArray(input.zones)) throw new TypeError("Project track sampler must be { zones: [...] } or null.");
  for (const key of Object.keys(input)) if (key !== "zones") throw new TypeError(`Project track sampler has no field "${key}"; it takes zones.`);
  const zones = input.zones as unknown[];
  if (zones.length < 1 || zones.length > MAX_SAMPLER_ZONES)
    throw new RangeError(`Project track sampler needs 1 to ${MAX_SAMPLER_ZONES} zones; pass null to remove it.`);
  const ids = new Set<string>();
  for (const zone of zones) if (isRecord(zone) && typeof zone.id === "string") ids.add(zone.id);
  const taken = new Set<string>();
  let next = 1;
  const made = zones.map((raw, index): SamplerZone => {
    if (!isRecord(raw)) throw new TypeError(`Project sampler zone ${index} must be an object.`);
    for (const key of Object.keys(raw))
      if (!ZONE_FIELDS.includes(key)) throw new TypeError(`Project sampler zone ${index} has no field "${key}"; it takes ${ZONE_FIELDS.join(", ")}.`);
    let id = raw.id;
    if (id === undefined) {
      while (ids.has(`z${next}`)) next++;
      id = `z${next++}`;
    }
    if (typeof id !== "string" || !SAMPLER_ZONE_ID.test(id))
      throw new RangeError(`Project sampler zone ${index} id must be 1 to 64 letters, digits, "-" or "_".`);
    if (taken.has(id)) throw new RangeError(`Project sampler zone ids must be unique; "${id}" is repeated.`);
    taken.add(id);
    const label = `zone "${id}"`;
    if (raw.name !== undefined && (typeof raw.name !== "string" || raw.name.length > 200 || [...raw.name].some((char) => char.charCodeAt(0) < 32)))
      throw new TypeError(`Project sampler ${label} name must be a string of at most 200 characters without control characters.`);
    const kept = current?.zones.find((zone) => zone.id === id);
    if (raw.audio === undefined && !kept)
      throw new TypeError(`Project sampler ${label} needs audio: { sampleRate, channels }; only a zone the track already has may leave it out.`);
    const audio = raw.audio === undefined ? kept!.audio : copyAudio(raw.audio, label);
    const lowNote = raw.lowNote === undefined ? 0 : noteIn(raw.lowNote, `${label} lowNote`);
    const highNote = raw.highNote === undefined ? 127 : noteIn(raw.highNote, `${label} highNote`);
    if (lowNote > highNote) throw new RangeError(`Project sampler ${label} lowNote ${lowNote} is above highNote ${highNote}.`);
    const rootNote =
      raw.rootNote === undefined ? (lowNote === highNote && raw.lowNote !== undefined ? lowNote : 60) : noteIn(raw.rootNote, `${label} rootNote`);
    const release = raw.release === undefined ? 0.005 : raw.release;
    if (typeof release !== "number" || !Number.isFinite(release) || release < 0 || release > 30)
      throw new RangeError(`Project sampler ${label} release must be seconds from 0 to 30.`);
    const volume = raw.volume === undefined ? 1 : raw.volume;
    if (typeof volume !== "number" || !Number.isFinite(volume) || volume < 0 || volume > 1)
      throw new RangeError(`Project sampler ${label} volume must be from 0 to 1.`);
    if (raw.chokeGroup !== undefined && (typeof raw.chokeGroup !== "string" || !SAMPLER_ZONE_ID.test(raw.chokeGroup)))
      throw new TypeError(`Project sampler ${label} chokeGroup must be 1 to 64 letters, digits, "-" or "_".`);
    const seconds = audio.channels[0].length / audio.sampleRate;
    const bound = (value: unknown, field: string): number | undefined => {
      if (value === undefined) return undefined;
      if (typeof value !== "number" || !Number.isFinite(value) || value < 0)
        throw new RangeError(`Project sampler ${label} ${field} must be seconds into the sample, from 0.`);
      return value;
    };
    const loopStart = bound(raw.loopStart, "loopStart");
    const loopEnd = bound(raw.loopEnd, "loopEnd");
    if ((loopStart === undefined) !== (loopEnd === undefined))
      throw new RangeError(`Project sampler ${label} needs both loopStart and loopEnd for a sustain loop, or neither.`);
    if (loopStart !== undefined && loopEnd !== undefined) {
      if (loopStart >= loopEnd) throw new RangeError(`Project sampler ${label} loopStart ${loopStart} must be below loopEnd ${loopEnd}.`);
      if (loopEnd > seconds)
        throw new RangeError(`Project sampler ${label} loopEnd ${loopEnd} is beyond the end of the sample (${seconds} seconds).`);
    }
    const level = (value: unknown, field: string): number | undefined => {
      if (value === undefined) return undefined;
      if (typeof value !== "number" || !Number.isFinite(value) || value < 0 || value > 1)
        throw new RangeError(`Project sampler ${label} ${field} must be a velocity from 0 to 1.`);
      return value;
    };
    const lowVelocity = level(raw.lowVelocity, "lowVelocity");
    const highVelocity = level(raw.highVelocity, "highVelocity");
    if ((lowVelocity ?? 0) > (highVelocity ?? 1))
      throw new RangeError(`Project sampler ${label} lowVelocity ${lowVelocity} is above highVelocity ${highVelocity ?? 1}.`);
    if (raw.tune !== undefined && (typeof raw.tune !== "number" || !Number.isFinite(raw.tune) || Math.abs(raw.tune) > MAX_ZONE_TUNE))
      throw new RangeError(`Project sampler ${label} tune must be cents from -${MAX_ZONE_TUNE} to ${MAX_ZONE_TUNE}.`);
    const tune = raw.tune === undefined || raw.tune === 0 ? undefined : raw.tune;
    return Object.freeze({
      id,
      ...(raw.name === undefined ? {} : { name: raw.name }),
      audio,
      rootNote,
      lowNote,
      highNote,
      release,
      volume,
      ...(raw.chokeGroup === undefined ? {} : { chokeGroup: raw.chokeGroup }),
      ...(loopStart === undefined ? {} : { loopStart, loopEnd }),
      ...(lowVelocity === undefined ? {} : { lowVelocity }),
      ...(highVelocity === undefined ? {} : { highVelocity }),
      ...(tune === undefined ? {} : { tune }),
    });
  });
  return Object.freeze({ zones: Object.freeze(made) });
}

const sameChannels = (a: readonly Float32Array[], b: readonly Float32Array[]): boolean =>
  a === b ||
  (a.length === b.length &&
    a.every((channel, c) => {
      const other = b[c];
      if (channel === other) return true;
      if (channel.length !== other.length) return false;
      for (let i = 0; i < channel.length; i++) if (channel[i] !== other[i]) return false;
      return true;
    }));

/** Whether two samplers hold the same zones, sample for sample. */
export function sameTrackSampler(a: TrackSampler | null, b: TrackSampler | null): boolean {
  if (a === b) return true;
  if (!a || !b || a.zones.length !== b.zones.length) return false;
  return a.zones.every((zone, index) => {
    const other = b.zones[index];
    return (
      zone.id === other.id &&
      zone.name === other.name &&
      zone.rootNote === other.rootNote &&
      zone.lowNote === other.lowNote &&
      zone.highNote === other.highNote &&
      zone.release === other.release &&
      zone.volume === other.volume &&
      zone.chokeGroup === other.chokeGroup &&
      zone.loopStart === other.loopStart &&
      zone.loopEnd === other.loopEnd &&
      zone.lowVelocity === other.lowVelocity &&
      zone.highVelocity === other.highVelocity &&
      zone.tune === other.tune &&
      zone.audio.sampleRate === other.audio.sampleRate &&
      sameChannels(zone.audio.channels, other.audio.channels)
    );
  });
}

/** A saved sampler as `overview()` and `read_project` show it: each zone's keys and length, without the samples. */
export type TrackSamplerSummary = Readonly<{
  /** One row per zone, in order. */
  zones: readonly Readonly<{
    /** Zone ID. */
    id: string;
    /** Display name; omitted when the zone has none. */
    name?: string;
    /** MIDI note at which the sample plays unshifted. */
    rootNote: number;
    /** Lowest MIDI note the zone plays. */
    lowNote: number;
    /** Highest MIDI note the zone plays. */
    highNote: number;
    /** Seconds of fade-out on release. */
    release: number;
    /** Zone level, 0 to 1. */
    volume: number;
    /** Choke group; omitted when the zone is in none. */
    chokeGroup?: string;
    /** Sustain loop start in seconds into the sample; omitted with `loopEnd` when the zone does not loop. */
    loopStart?: number;
    /** Sustain loop end in seconds into the sample; omitted with `loopStart` when the zone does not loop. */
    loopEnd?: number;
    /** Lowest velocity the zone answers to; omitted when not set (0). */
    lowVelocity?: number;
    /** Highest velocity the zone answers to; omitted when not set (1). */
    highVelocity?: number;
    /** Fine tuning in cents, -100 to 100; omitted when not set (0). */
    tune?: number;
    /** Sample rate of the zone's audio in hertz. */
    sampleRate: number;
    /** Channels of the zone's audio: 1 or 2. */
    channels: number;
    /** Sample frames per channel. */
    frames: number;
    /** Length of the sample in seconds. */
    seconds: number;
  }>[];
}>;

/** The zones of `sampler` without their audio. */
export function summarizeTrackSampler(sampler: TrackSampler): TrackSamplerSummary {
  return {
    zones: sampler.zones.map(
      ({ id, name, rootNote, lowNote, highNote, release, volume, chokeGroup, loopStart, loopEnd, lowVelocity, highVelocity, tune, audio }) => ({
        id,
        ...(name === undefined ? {} : { name }),
        rootNote,
        lowNote,
        highNote,
        release,
        volume,
        ...(chokeGroup === undefined ? {} : { chokeGroup }),
        ...(loopStart === undefined ? {} : { loopStart, loopEnd }),
        ...(lowVelocity === undefined ? {} : { lowVelocity }),
        ...(highVelocity === undefined ? {} : { highVelocity }),
        ...(tune === undefined ? {} : { tune }),
        sampleRate: audio.sampleRate,
        channels: audio.channels.length,
        frames: audio.channels[0].length,
        seconds: audio.channels[0].length / audio.sampleRate,
      }),
    ),
  };
}
