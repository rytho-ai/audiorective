import { untracked } from "@audiorective/core";
import { AutomationCurve } from "@audiorective/core/automation";
import { midiVelocityByte } from "./midi-sink";
import { generatorDeviceId } from "./device-parameters";
import type { WarnFn } from "./workspace-warning";
import {
  GENERATOR_MAX_NOTE_BEATS,
  GENERATOR_WINDOW_BEATS,
  checkGeneratedNotes,
  generatorRandom,
  generatorValue,
  type CheckedNote,
  type GeneratorDefinition,
  type GeneratorRequest,
  type GeneratorSong,
  type GeneratorSongNote,
  type TrackGenerator,
} from "./generator";
import { laneId } from "./lane-targets";
import { MidiClip, type Project, type ProjectTrack } from "./model";
import { clipTimedEvents } from "./clip-events";
import { mpeEvents } from "@audiorective/midi";
import { soundingPitch, type Tuning } from "./tuning";

/** What a track's `GeneratorPlayback` needs from the Workspace. */
export type GeneratorHost = Readonly<{
  /** The song the Workspace plays now. */
  project(): Project;
  /** The definitions the app gave, from `WorkspaceOptions.generators`. */
  definitions(): readonly GeneratorDefinition[] | undefined;
  /** The lanes (`laneId`) `workspace.suspendAutomation` holds: they step aside while the app writes the value directly. */
  touched(): ReadonlySet<string>;
  /** Report a problem once. */
  warn: WarnFn;
}>;

/** A MIDI message of a generated note at a project beat; `expressive` is on the note-on of a note a table left cents on, for a device that applies them itself. */
export type GeneratedEvent = Readonly<{ beat: number; data: Uint8Array; expressive?: Readonly<{ detune: number }> }>;

/** How a generated note is sent under a table: the device it plays into and the table in force. */
export type GeneratedSound = Readonly<{
  tuning: Tuning | null;
  /** True for a device that applies a note's cents itself (the built-in sampler); the others get the cents as MPE messages on a channel of their own. */
  applies: boolean;
}>;

/** One generated note as it is sent: the messages that start it (the note-on, and for MPE the setup and bend before it) and the note-off. */
type Voice = Readonly<{
  tuning: Tuning | null;
  applies: boolean;
  on: readonly Uint8Array[];
  off: Uint8Array;
  detune?: number;
  pitch: number;
  channel: number;
}>;
/** Timing for `mpeEvents` when the caller's axis is beats and nothing depends on seconds (a note has a constant bend). */
const identity = { beatToSeconds: (beat: number) => beat, secondsToBeat: (seconds: number) => seconds };

/** Rounding below source precision removes round-off at ties, as `compileMidiPlaybackEvents` does for clip notes. */
const playbackBeat = (beat: number) => Math.round(beat * 1e9) / 1e9;
const EDGE = 1e-8;
/** Windows kept before the cache is emptied. */
const CACHE_LIMIT = 1024;
/** How many windows before a segment can hold a note that ends in it. */
const LOOKBACK = Math.ceil(GENERATOR_MAX_NOTE_BEATS / GENERATOR_WINDOW_BEATS) + 1;

const curves = new WeakMap<object, AutomationCurve>();
const curveOf = (points: readonly { time: number; value: number; shape: "linear" | "hold" }[]): AutomationCurve => {
  let curve = curves.get(points);
  if (!curve) curves.set(points, (curve = new AutomationCurve(points)));
  return curve;
};

/**
 * The notes of one track's generator, asked for in canonical windows of arrangement beats (`[k, k + 1)`, a window is the same whatever tick, loop wrap or seek reached it) and kept per window,
 * so the live transport, every offline render and a freeze all ask `generate` the same request for the same window and get the same notes back. A window is asked again only when what its request
 * is made of changes: the song (its version), the generator's settings or a held parameter lane. It holds no Project state of its own and reads the current track on every call, so it needs no update
 * when the generator is replaced.
 */
export class GeneratorPlayback {
  private readonly windows = new Map<number, readonly CheckedNote[]>();
  private readonly reported = new Set<string>();
  private song?: { stamp: string; notes: readonly GeneratorSongNote[] };
  private seen: readonly [TrackGenerator | null | undefined, unknown] = [undefined, undefined];
  /** Windows kept across a change to the song or the settings: they may have notes sounding, so they stay as they were asked and every note-off still matches its note-on. */
  private readonly stale = new Set<number>();
  /** How each note is sent, kept so its note-off matches its note-on whenever the window is read again. */
  private readonly voices = new WeakMap<CheckedNote, Voice>();
  /** Per MPE channel, the beat its latest generated note ends at. */
  private readonly busyUntil = new Array<number>(16).fill(-Infinity);

  constructor(
    private readonly trackId: string,
    private readonly host: GeneratorHost,
  ) {}

  private track(): ProjectTrack | undefined {
    return untracked(() => this.host.project().tracks.find((item) => item.id === this.trackId));
  }

  /** The definition `track`'s generator names, or `undefined` when the track has none or the app did not give it. */
  private definitionOf(track: ProjectTrack | undefined, definitions = this.host.definitions()): GeneratorDefinition | undefined {
    const settings = track?.generator;
    return settings ? definitions?.find(({ id }) => id === settings.generator) : undefined;
  }

  /** Whether the track has a generator that the Workspace can run. */
  get active(): boolean {
    const track = this.track();
    return !!track?.generator && !!this.definitionOf(track);
  }

  /** Reports once that the track's generator has no definition in `definitions` (the track then plays its clips only). Returns whether it is defined or the track has none. */
  check(warn: WarnFn, track = this.track(), definitions = this.host.definitions()): boolean {
    const settings = track?.generator;
    if (!track || !settings || this.definitionOf(track, definitions)) return true;
    const key = `missing:${settings.generator}`;
    if (!this.reported.has(key)) {
      this.reported.add(key);
      warn(
        `Track "${track.name}" generator "${settings.generator}" is not in the Workspace's generators; the track plays its clips only.`,
        "generator.not-defined",
      );
    }
    return false;
  }

  /**
   * How `track`'s generator differs from what the last call saw: `"replaced"` when it was added, removed or is another definition (notes it started may never end: the caller cuts them),
   * `"tuned"` when only its seed, values or lanes changed, and `"none"`.
   */
  changed(track: ProjectTrack): "none" | "tuned" | "replaced" {
    const [was, lanes] = this.seen;
    this.seen = [track.generator, track.parameterAutomation];
    if (was === undefined) return "none";
    if (was?.generator !== track.generator?.generator) return "replaced";
    return was === track.generator && (track.generator === null || lanes === track.parameterAutomation) ? "none" : "tuned";
  }

  /** Forget every window: playback jumped (a start or a seek), so the next windows are asked fresh. */
  reset(): void {
    this.windows.clear();
    this.stale.clear();
    this.busyUntil.fill(-Infinity);
  }

  /** The MPE channel (1-15) for a note that starts at `on`: the free one released longest ago, else the one whose note ends first. */
  private channelFor(on: number): number {
    let best = -1;
    for (let channel = 1; channel <= 15; channel++)
      if (this.busyUntil[channel]! <= on + 1e-9 && (best < 0 || this.busyUntil[channel]! < this.busyUntil[best]!)) best = channel;
    if (best >= 0) return best;
    best = 1;
    for (let channel = 2; channel <= 15; channel++) if (this.busyUntil[channel]! < this.busyUntil[best]!) best = channel;
    return best;
  }

  /** How `note` is sent under `sound`: the sounding pitch and, when the table leaves cents, the cents (a device that applies them) or the MPE messages on a free channel. */
  private voice(note: CheckedNote, sound: GeneratedSound): Voice {
    const kept = this.voices.get(note);
    if (kept && kept.tuning === sound.tuning && kept.applies === sound.applies) return kept;
    const { pitch, cents } = soundingPitch(sound.tuning, note.pitch);
    const velocity = midiVelocityByte(note.velocity);
    const on = playbackBeat(note.start);
    const off = playbackBeat(note.start + note.duration);
    let voice: Voice;
    if (!cents) voice = { ...sound, on: [Uint8Array.of(0x90, pitch, velocity)], off: Uint8Array.of(0x80, pitch, 0), pitch, channel: 0 };
    else if (sound.applies)
      voice = { ...sound, on: [Uint8Array.of(0x90, pitch, velocity)], off: Uint8Array.of(0x80, pitch, 0), detune: cents, pitch, channel: 0 };
    else {
      // The note goes out on a channel of its own with a bend for its cents: the library's MPE projection builds the messages, on the channel it picks first, and they are moved to a free one.
      const channel = this.channelFor(on);
      this.busyUntil[channel] = off;
      const projected = mpeEvents(
        [
          { beat: on, data: Uint8Array.of(0x90, pitch, velocity), noteId: "n", expressive: { detune: cents } },
          { beat: off, data: Uint8Array.of(0x80, pitch, 0), noteId: "n" },
        ],
        identity,
      );
      const moved = (data: Uint8Array) => Uint8Array.of((data[0] & 0xf0) | channel, ...data.subarray(1));
      voice = {
        ...sound,
        on: projected.filter((event) => event.beat === on).map((event) => moved(event.data)),
        off: moved(projected[projected.length - 1]!.data),
        pitch,
        channel,
      };
    }
    this.voices.set(note, voice);
    return voice;
  }

  /**
   * The song or the settings changed while playing at arrangement `beat`: the windows that can have notes sounding keep the notes they were asked for (until the playhead leaves them behind),
   * and every other window is asked again, so a change is heard from the next beat and every note-off still matches its note-on.
   */
  invalidate(beat: number): void {
    const through = Math.floor(beat / GENERATOR_WINDOW_BEATS);
    for (const index of [...this.windows.keys()]) {
      if (index <= through && index >= through - LOOKBACK) this.stale.add(index);
      else this.windows.delete(index);
    }
  }

  /** The values of the generator's parameters at the start of a window: a held lane's value at that moment, else the stored one; stepped parameters snapped. */
  values(track: ProjectTrack, settings: TrackGenerator, fromBeat: number): Record<string, number> {
    const project = this.host.project();
    const seconds = project.tempoMap.beatToSeconds(fromBeat);
    const device = generatorDeviceId(track.id);
    const touched = this.host.touched();
    const values: Record<string, number> = {};
    for (const row of settings.parameters) {
      const lane = track.parameterAutomation.find((item) => item.deviceId === device && item.parameterId === row.id);
      const sampled = lane && !touched.has(laneId(device, row.id)) ? curveOf(lane.points).valueAt(seconds) : row.value;
      values[row.id] = generatorValue(row, sampled);
    }
    return values;
  }

  /** The Arrangement MIDI notes of the song's other tracks that overlap a window: what a generated part follows. */
  private songNotes(project: Project, stamp: string): readonly GeneratorSongNote[] {
    if (this.song?.stamp === stamp) return this.song.notes;
    const notes: GeneratorSongNote[] = [];
    for (const track of project.tracks) {
      if (track.id === this.trackId || track.kind !== "midi" || track.generator) continue;
      for (const clip of track.clips) {
        if (!(clip instanceof MidiClip)) continue;
        const open = new Map<string, { start: number; velocity: number; pitch: number }>();
        for (const { beat, data, noteId } of clipTimedEvents(clip, project.tempoMap)) {
          if (!noteId) continue;
          const status = data[0] & 0xf0;
          if (status === 0x90 && data[2] > 0) open.set(noteId, { start: beat, velocity: data[2] / 127, pitch: data[1] });
          else if (status === 0x80 || status === 0x90) {
            const started = open.get(noteId);
            if (!started) continue;
            open.delete(noteId);
            notes.push(
              Object.freeze({
                trackId: track.id,
                pitch: started.pitch,
                velocity: started.velocity,
                start: playbackBeat(started.start),
                duration: playbackBeat(beat) - playbackBeat(started.start),
              }),
            );
          }
        }
      }
    }
    notes.sort((a, b) => a.start - b.start || a.pitch - b.pitch || (a.trackId < b.trackId ? -1 : a.trackId > b.trackId ? 1 : 0));
    this.song = { stamp, notes: Object.freeze(notes) };
    return this.song.notes;
  }

  /** What the song's notes in a request are made of: the song's version and the held lanes of this generator. */
  private stampOf(project: Project, track: ProjectTrack): string {
    const device = generatorDeviceId(track.id);
    const held = [...this.host.touched()].filter((key) => key.startsWith(`${device}\u0000`)).sort();
    return `${untracked(() => project.cells.version.value)}|${held.join(",")}`;
  }

  private request(project: Project, track: ProjectTrack, settings: TrackGenerator, index: number, stamp: string): GeneratorRequest {
    const fromBeat = index * GENERATOR_WINDOW_BEATS;
    const toBeat = fromBeat + GENERATOR_WINDOW_BEATS;
    const all = this.songNotes(project, stamp);
    const tempoMap = project.tempoMap;
    const song: GeneratorSong = Object.freeze({
      trackId: track.id,
      tempoMap,
      bpmAt: (beat: number) => tempoMap.bpmAtBeat(beat),
      notes: Object.freeze(all.filter((note) => note.start < toBeat && note.start + note.duration > fromBeat)),
    });
    return Object.freeze({
      fromBeat,
      toBeat,
      seed: settings.seed,
      values: Object.freeze(this.values(track, settings, fromBeat)),
      random: generatorRandom(settings.seed),
      song,
    });
  }

  /**
   * The notes that start in window `index`, from the cache until `invalidate` or `reset`. `strict` asks afresh, writes nothing to the cache and throws what a playing Workspace
   * would report and drop.
   */
  private window(
    index: number,
    definition: GeneratorDefinition,
    track: ProjectTrack,
    settings: TrackGenerator,
    stamp: string,
    strict: boolean,
  ): readonly CheckedNote[] {
    const cached = strict ? undefined : this.windows.get(index);
    if (cached) return cached;
    const request = this.request(this.host.project(), track, settings, index, stamp);
    let returned: unknown;
    try {
      returned = definition.generate(request);
    } catch (error) {
      const message = `generator "${definition.id}" threw for beats ${request.fromBeat} to ${request.toBeat}: ${error instanceof Error ? error.message : String(error)}`;
      if (strict) throw new Error(`Workspace ${message}`);
      this.report(track, message);
      this.keep(index, []);
      return [];
    }
    const { notes, problems } = checkGeneratedNotes(returned, request.fromBeat, request.toBeat);
    if (problems.length) {
      const message = `generator "${definition.id}" returned notes for beats ${request.fromBeat} to ${request.toBeat} that break its rules: ${problems.join("; ")}`;
      if (strict) throw new RangeError(`Workspace ${message}`);
      this.report(track, message);
    }
    if (!strict) this.keep(index, notes);
    return notes;
  }

  private keep(index: number, notes: readonly CheckedNote[]): void {
    if (this.windows.size >= CACHE_LIMIT) this.reset();
    this.windows.set(index, notes);
  }

  private report(track: ProjectTrack, message: string): void {
    const text = `Track "${track.name}" ${message}.`;
    if (this.reported.has(text)) return;
    this.reported.add(text);
    this.host.warn(text, "generator.failed");
  }

  /** The prepared state of the track's generator, or `undefined` when there is nothing to play (no generator, or none defined). */
  private prepared() {
    const track = this.track();
    const settings = track?.generator;
    const definition = this.definitionOf(track);
    if (!track || !settings || !definition) return undefined;
    const project = this.host.project();
    return { track, settings, definition, stamp: this.stampOf(project, track) };
  }

  /**
   * The note-on and note-off messages whose beat falls in `[from, to)` of arrangement beats, in the order they sound. A note-off belongs to the span its note ends in, even when
   * the note started in an earlier window, so a refill that begins mid-note still ends it; a note whose end is at or past `to` has no message here.
   */
  eventsIn(from: number, to: number, sound: GeneratedSound = { tuning: null, applies: true }): GeneratedEvent[] {
    const state = this.prepared();
    if (!state) return [];
    const events: GeneratedEvent[] = [];
    const first = Math.max(0, Math.floor(from / GENERATOR_WINDOW_BEATS) - LOOKBACK);
    const last = Math.ceil(to / GENERATOR_WINDOW_BEATS) - 1;
    // A window kept across a change that the playhead has left behind has no sounding notes any more.
    for (const index of this.stale)
      if (index < first) {
        this.stale.delete(index);
        this.windows.delete(index);
      }
    for (let index = first; index <= last; index++) {
      for (const note of this.window(index, state.definition, state.track, state.settings, state.stamp, false)) {
        const on = playbackBeat(note.start);
        const off = playbackBeat(note.start + note.duration);
        if (!(on >= from - EDGE && on < to - EDGE) && !(off >= from - EDGE && off < to - EDGE)) continue;
        const voice = this.voice(note, sound);
        if (on >= from - EDGE && on < to - EDGE)
          voice.on.forEach((data, at) =>
            events.push({ beat: on, data, ...(voice.detune && at === voice.on.length - 1 ? { expressive: { detune: voice.detune } } : {}) }),
          );
        if (off >= from - EDGE && off < to - EDGE) events.push({ beat: off, data: voice.off });
      }
    }
    return events;
  }

  /** The note-offs of the notes still sounding at `beat`, which a loop region ends there: started before it and ending at or after it. */
  heldAt(beat: number, sound: GeneratedSound = { tuning: null, applies: true }): Uint8Array[] {
    const state = this.prepared();
    if (!state) return [];
    const held = new Map<string, Uint8Array>();
    const first = Math.max(0, Math.floor(beat / GENERATOR_WINDOW_BEATS) - LOOKBACK);
    const last = Math.ceil(beat / GENERATOR_WINDOW_BEATS) - 1;
    for (let index = first; index <= last; index++)
      for (const note of this.window(index, state.definition, state.track, state.settings, state.stamp, false))
        if (playbackBeat(note.start) < beat - 1e-9 && playbackBeat(note.start + note.duration) >= beat - 1e-9) {
          const voice = this.voice(note, sound);
          held.set(`${voice.channel}:${voice.pitch}`, voice.off);
        }
    return [...held.values()];
  }

  /**
   * The notes that start in `[from, to)`, from the same windows playback asks. Throws what playback only reports (a definition that is not given, a `generate` that throws,
   * a note that breaks the rules) so a caller never gets a half-made part.
   */
  notesIn(from: number, to: number): readonly CheckedNote[] {
    const track = this.track();
    const settings = track?.generator;
    if (!track || !settings) throw new Error(`Workspace generatedNotes needs track "${this.trackId}" to have a generator.`);
    const definition = this.definitionOf(track);
    if (!definition)
      throw new Error(`Workspace generatedNotes needs the generator "${settings.generator}" in WorkspaceOptions.generators; it is not there.`);
    const stamp = this.stampOf(this.host.project(), track);
    const out: CheckedNote[] = [];
    const first = Math.max(0, Math.floor(from / GENERATOR_WINDOW_BEATS));
    for (let index = first; index * GENERATOR_WINDOW_BEATS < to; index++)
      for (const note of this.window(index, definition, track, settings, stamp, true)) if (note.start >= from && note.start < to) out.push(note);
    return out;
  }
}
