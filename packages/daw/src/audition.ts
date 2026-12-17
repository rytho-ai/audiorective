import { Clock, RangeLoop, Timeline } from "@audiorective/clock";
import type { LoopRange } from "@audiorective/clock";
import { batch, cell, readonlyCell, untracked, type ReadonlyCell } from "@audiorective/core";
import type { ClipScheduler } from "./clip-scheduler";
import type { MidiSink } from "./midi-sink";
import { recordingWindow, type AudioClip, type MidiClip, type Project, type ProjectTrack } from "./model";
import { findAudioClip } from "./project-lookup";
import type { TempoMap } from "./tempo-map";
import { audioChunkSeconds, type AudioClipWindow, type AudioHandle, type TrackRuntime } from "./track-runtime";

/** `clip` is the Project clip (its identity decides staleness); `play` is what sounds, the clip itself or a range of its recording. */
type ClipAudition = {
  clip: AudioClip;
  play: AudioClip;
  cancel?: () => void;
  /** AudioContext seconds at which `play` begins, fixed once the media is loaded; unset while loading. */
  origin?: number;
};
type RangeAudition = {
  range: RangeAuditionState;
  tracks: readonly ProjectTrack[];
  clock?: Clock;
  /** The loop that maps context time onto the range, created once the media is loaded; unset while loading. */
  loop?: RangeLoop;
  /** The note-ons and note-offs this audition sent to each instrument, to release what still sounds when it ends. */
  notes: NoteLedger;
  /** Ends the subscriptions to the auditioned MIDI clips' notes. */
  unwatch: Array<() => void>;
};

/** Every note message a range audition sent, by instrument, channel and pitch, with the time it was due. */
class NoteLedger {
  private readonly hosts = new Map<MidiSink, Map<number, Array<{ when: number; on: boolean }>>>();
  /** The controllers the audition moved off rest, by instrument: state key to the message that puts it back. */
  readonly rests = new Map<MidiSink, Map<string, Uint8Array>>();

  restsOf(host: MidiSink): Map<string, Uint8Array> {
    let rests = this.rests.get(host);
    if (!rests) this.rests.set(host, (rests = new Map()));
    return rests;
  }

  add(host: MidiSink, data: Uint8Array, when: number): void {
    const status = data[0] & 0xf0;
    if (status !== 0x80 && status !== 0x90) return;
    let keys = this.hosts.get(host);
    if (!keys) this.hosts.set(host, (keys = new Map()));
    const key = ((data[0] & 15) << 8) | data[1];
    const list = keys.get(key) ?? [];
    keys.set(key, list);
    list.push({ when, on: status === 0x90 && data[2] > 0 });
  }

  /** Forget notes that ended long enough ago that nothing can still be sounding from them. */
  prune(now: number): void {
    for (const keys of this.hosts.values())
      for (const [key, list] of keys) {
        const last = list.findLastIndex((entry) => entry.when <= now - 1);
        if (last >= 0) list.splice(0, list[last].on ? last : last + 1);
        if (!list.length) keys.delete(key);
      }
  }

  /** The notes that were due by `now` and have no note-off due by then: what is sounding. Messages due later are withdrawn with the clock. */
  held(now: number): Array<{ host: MidiSink; channel: number; pitch: number }> {
    const out: Array<{ host: MidiSink; channel: number; pitch: number }> = [];
    for (const [host, keys] of this.hosts)
      for (const [key, list] of keys) {
        const due = list.filter((entry) => entry.when <= now + 0.005).sort((a, b) => a.when - b.when);
        if (due.at(-1)?.on) out.push({ host, channel: key >> 8, pitch: key & 0xff });
      }
    return out;
  }
}

/** Where a running audition is: project seconds for a range, seconds into the played clip for a clip. */
export type AuditionPosition = Readonly<{
  /** `range` for `auditionRange`, `clip` for `auditionAudioClip`. */
  kind: "range" | "clip";
  /** Project seconds inside the range, or seconds into the clip (or into its `range` of the recording). */
  seconds: number;
}>;

export type RangeAuditionState = Readonly<{
  /** Inclusive start of the audition loop in project seconds. */
  start: number;
  /** Exclusive end of the audition loop in project seconds; greater than start. */
  end: number;
  /** Opaque IDs of the tracks included in this audition. */
  trackIds: readonly string[];
}>;

/**
 * Plays one audio clip or one looping project range through the master output, independently of
 * Arrangement. It owns the current audition in a cell and the Clock or handle that plays it, and
 * reads clips from the Project it is pointed at; it never writes to the Project.
 */
export class Audition {
  private readonly source = cell<ClipAudition | RangeAudition | null>(null);
  readonly cells: Readonly<{ clip: ReadonlyCell<string | null>; range: ReadonlyCell<RangeAuditionState | null> }>;

  constructor(
    private readonly context: AudioContext,
    private readonly output: AudioNode,
    private readonly project: () => Project,
    private readonly scheduler: ClipScheduler,
    private readonly isDisposed: () => boolean,
    private readonly tracks: () => ReadonlyMap<string, TrackRuntime> = () => new Map(),
    private readonly tempoMap: () => TempoMap | undefined = () => undefined,
  ) {
    const source = this.source;
    this.cells = Object.freeze({
      clip: readonlyCell(() => {
        const current = source.value;
        return current && "clip" in current ? current.clip.id : null;
      }),
      range: readonlyCell(() => {
        const current = source.value;
        return current && "range" in current ? current.range : null;
      }),
    });
  }

  /** The running audition, read without subscribing the caller. */
  get current(): ClipAudition | RangeAudition | null {
    return untracked(() => this.source.value);
  }

  /**
   * Where the running audition is now, from the origin it scheduled its audio at, or null while it is still loading, when nothing plays
   * and once another audition has replaced it. Read from `context.currentTime`, so it is not tracked: poll it each frame.
   */
  position(): AuditionPosition | null {
    const audition = this.current;
    if (!audition) return null;
    const now = this.context.currentTime;
    if ("clip" in audition) {
      if (audition.origin === undefined) return null;
      return { kind: "clip", seconds: Math.min(Math.max(0, now - audition.origin), audition.play.duration) };
    }
    const loop = audition.loop;
    if (!loop) return null;
    // Before the first pass starts the range start is the position; after it the loop wraps like the scheduled slices.
    const elapsed = Math.max(0, now - loop.when);
    return { kind: "range", seconds: loop.range.start + (elapsed % loop.duration) };
  }

  /** Audition the current audio clip, or with `range` that part of its whole recording, through master output independently of Arrangement. */
  async auditionClip(clipId: string, options: { range?: { start: number; end: number } } = {}): Promise<void> {
    if (this.isDisposed()) throw new Error("Workspace is disposed.");
    const source = findAudioClip(this.project(), clipId);
    if (!source) throw new Error("Workspace audition needs an audio clip.");
    const { range } = options ?? {};
    const clip = range ? recordingWindow(source, range.start, range.end) : source;

    const audition: ClipAudition = { clip: source, play: clip };
    batch(() => {
      this.stop();
      this.source.value = audition;
    });
    const finish = () => {
      if (this.current === audition) this.stopClip();
    };
    try {
      await this.context.resume();
      if (this.current !== audition) return;
      if (clip.media) await this.scheduler.loadMediaBuffer(clip, 0);
      if (this.current !== audition) return;
      if (findAudioClip(this.project(), clipId) !== source) return finish();

      if (clip.media) {
        let nextChunk = 0;
        const chunks = Math.ceil(clip.duration / audioChunkSeconds);
        // A fixed origin just ahead: scheduling from the clock's own start would find it already past and skip the clip's head.
        const origin = this.context.currentTime + 0.05;
        audition.origin = origin;
        const clock = new Clock({
          timeline: new Timeline({ audioContext: this.context }),
          lookAhead: 0.2,
          onTick: (window) => {
            const elapsed = window.time.current - origin;
            if (elapsed >= clip.duration) return finish();
            nextChunk = Math.max(nextChunk, Math.floor(elapsed / audioChunkSeconds));
            while (nextChunk < chunks) {
              const when = origin + nextChunk * audioChunkSeconds;
              if (when >= window.time.lookAheadEnd) break;
              const handle = this.scheduler.scheduleMediaAudio(clip, nextChunk++, this.output, when, 0);
              window.own(handle, when);
              if (nextChunk === chunks) handle.onEnded(finish);
            }
          },
        });
        audition.cancel = () => clock.dispose();
        clock.start();
        // The initial chunk is already preloaded. Let later ticks stream the clip.
        clock.refresh();
      } else {
        // Build the buffer first: scheduling would otherwise treat the time spent building as lateness and skip the clip's head.
        this.scheduler.bufferFor(clip);
        const origin = this.context.currentTime + 0.02;
        audition.origin = origin;
        const handle = this.scheduler.scheduleAudio(clip, this.output, origin, 0);
        audition.cancel = () => handle.cancel();
        handle.onEnded(finish);
      }
    } catch (error) {
      if (this.current !== audition) return;
      finish();
      throw error;
    }
  }

  stopClip(): void {
    if (this.current && "clip" in this.current) this.stop();
  }

  stopStale(): void {
    const audition = this.current;
    if (!audition) return;
    const stale =
      "clip" in audition
        ? findAudioClip(this.project(), audition.clip.id) !== audition.clip
        : audition.tracks.some((track) => this.project().tracks.find(({ id }) => id === track.id)?.clips !== track.clips);
    if (stale) this.stop();
  }

  /** The tracks' runtimes are about to be replaced: a range audition that plays a MIDI track ends while the old instrument can still be told to stop its notes. */
  stopForRebuild(): void {
    const audition = this.current;
    if (audition && "range" in audition && audition.tracks.some((track) => track.kind === "midi")) this.stop();
  }

  stop(): void {
    const audition = this.current;
    if (!audition) return;
    batch(() => {
      this.source.value = null;
      if ("clip" in audition) audition.cancel?.();
      else {
        // The clock first, so what is not yet due is withdrawn; then the notes already started are ended, on this audition's instruments only.
        audition.clock?.dispose();
        for (const off of audition.unwatch.splice(0)) off();
        this.release(audition);
      }
    });
  }

  /** End every note this audition started and has not ended, and put back the controllers it moved, without touching the notes of anything else on those instruments. */
  private release(audition: RangeAudition): void {
    const now = this.context.currentTime;
    const hosts = new Set<MidiSink>();
    for (const { host, channel, pitch } of audition.notes.held(now)) {
      hosts.add(host);
      this.tell(host, [0x80 | channel, pitch, 0], now);
    }
    for (const [host, rests] of audition.notes.rests) {
      for (const rest of rests.values()) this.tell(host, rest, now);
      rests.clear();
    }
  }

  /** A device that has been disposed has nothing left to stop. */
  private tell(host: MidiSink, data: Uint8Array | readonly number[], when: number): void {
    try {
      host.scheduleMidi(data, when);
    } catch {
      // The instrument is gone with its notes.
    }
  }

  /**
   * Repeat one project-second range over a group of audio and MIDI tracks, independently of Arrangement. Audio clips play straight to master. MIDI clips play into
   * their track's own instrument, so they sound through its device chain and mixer strip; the Arrangement's transport is not started, stopped or moved.
   */
  async auditionRange(range: LoopRange, options: { trackIds?: readonly string[] } = {}): Promise<void> {
    if (this.isDisposed()) throw new Error("Workspace is disposed.");
    const { start, end } = range;
    if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || end - start < 1 / this.context.sampleRate)
      throw new RangeError("Workspace range audition needs a non-negative range at least one audio frame long.");
    const ids = options.trackIds ? new Set(options.trackIds) : undefined;
    const tracks = untracked(() =>
      this.project().tracks.filter((track) => (track.kind === "audio" || track.kind === "midi") && (!ids || ids.has(track.id))),
    );
    if (!tracks.length || (ids && tracks.length !== ids.size)) throw new Error("Workspace range audition needs existing audio or MIDI tracks.");
    for (const track of tracks)
      if (track.kind === "midi" && !this.tracks().get(track.id)?.midi)
        throw new Error(`Workspace range audition needs an instrument on MIDI track "${track.id}".`);
    const { clips, midiClips, trackOf } = untracked(() => {
      const project = this.project();
      const audio: AudioClip[] = [];
      const midi: MidiClip[] = [];
      const owners = new Map<string, string>();
      for (const track of tracks)
        for (const clip of track.clips) {
          if (clip.kind === "audio") {
            // A warped clip is in beats: its span comes from the tempo map.
            const span = project.clipSpanSeconds(clip);
            if (span.start < end && span.end > start) {
              audio.push(clip);
              owners.set(clip.id, track.id);
            }
          } else midi.push(clip);
        }
      return {
        clips: audio,
        midiClips: midi.filter((clip) => project.clipTimeSeconds(clip, 0) < end && project.clipTimeSeconds(clip, clip.duration) > start),
        trackOf: owners,
      };
    });
    if (!clips.length && !midiClips.length) throw new Error("Workspace range audition needs a clip in the selected range.");
    const state = Object.freeze({ start, end, trackIds: Object.freeze(tracks.map(({ id }) => id)) });
    const audition: RangeAudition = { range: state, tracks, notes: new NoteLedger(), unwatch: [] };
    batch(() => {
      this.stop();
      this.source.value = audition;
    });
    try {
      await this.context.resume();
      if (this.current !== audition) return;
      await Promise.all(
        clips.map((clip) => {
          // A warped clip's audio goes into its engine before the audition starts.
          if (clip.warp) return this.scheduler.prepareWarped(`audition:${trackOf.get(clip.id)}`, this.output, clip);
          if (!clip.media || clip.time >= start + 0.15) return undefined;
          const index = Math.floor(Math.max(0, start - clip.time) / audioChunkSeconds);
          return this.scheduler.loadMediaBuffer(clip, index);
        }),
      );
      if (this.current !== audition) return;
      this.stopStale();
      if (this.current !== audition) return;
      // A note edit leaves the clip itself in place, so the notes are watched: any edit to a MIDI clip of these tracks ends the audition.
      const stopped = () => {
        if (this.current === audition) this.stop();
      };
      for (const track of tracks)
        for (const clip of track.clips) if (clip.kind === "midi") audition.unwatch.push(clip.midi.revision.subscribe(stopped));

      const loop = new RangeLoop(state, this.context.currentTime + 0.025);
      audition.loop = loop;
      const timeline = new Timeline({ audioContext: this.context });
      const scheduled = new Map<string, AudioHandle>();
      let began = false;
      const clock = new Clock({
        timeline,
        lookAhead: 0.15,
        tickInterval: 0.025,
        onTick: (window) => {
          const audioStart = timeline.beatToTime(window.beat.start);
          const map = this.tempoMap();
          audition.notes.prune(window.time.current);
          for (const slice of loop.slices(audioStart, window.time.lookAheadEnd)) {
            const span: AudioClipWindow = {
              start: slice.start,
              end: slice.end,
              stop: end,
              audioTime: (time) => slice.when + (time - slice.start),
              keyPrefix: `${slice.cycle}:`,
            };
            for (const clip of clips) {
              if (!clip.warp) this.scheduler.scheduleAudioClipWindow(clip, this.output, span, window, scheduled);
              else if (map) this.scheduler.scheduleWarpedWindow(clip, this.output, `audition:${trackOf.get(clip.id)}`, span, window, map, scheduled);
            }
            if (!map) continue;
            // A slice that starts a pass, or the first one scheduled, brings each instrument to what the range start needs.
            const begins = !began || slice.start <= start + 1e-9;
            for (const track of tracks) {
              const runtime = track.kind === "midi" ? this.tracks().get(track.id) : undefined;
              const host = runtime?.midi;
              if (!runtime || !host) continue;
              const rests = audition.notes.restsOf(host);
              this.scheduler.scheduleMidiAudition(runtime, host, map, { range: state, slice, begins }, rests, (data, when, expressive) => {
                window.own(expressive ? host.scheduleMidi(data, when, expressive) : host.scheduleMidi(data, when), when);
                audition.notes.add(host, data, when);
              });
            }
            began = true;
          }
          this.scheduler.pumpWarps(window.time.current, window.time.lookAheadEnd);
        },
      });
      audition.clock = clock;
      clock.start();
      clock.refresh();
    } catch (error) {
      if (this.current !== audition) return;
      this.stop();
      throw error;
    }
  }

  stopRange(): void {
    if (this.current && "range" in this.current) this.stop();
  }
}
