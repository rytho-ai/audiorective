import { SamplerSink, type MidiSink } from "./midi-sink";
import { fadeSeconds, minLead, playbackLead, VoiceGain } from "./internal/playback-gain";
import type { TickWindow, Timeline } from "@audiorective/clock";
import { AutomationBinding, AutomationCurve, audioParamTarget, type AutomationPoint } from "@audiorective/core/automation";
import { chaseMessages, claimController, mpeEvents, controllerRestOf, controllerStateKey } from "@audiorective/midi";
import { controllerLaneKey, controllerMessagesIn, controllerStartMessage, messageLaneKey } from "./controller-lane";
import { loopWrapMessages, type LoopFold, type LoopSegment } from "./arrangement-loop";
import { clipTimedEvents, type TimedEvent } from "./clip-events";
import { clipGainAt } from "./clip-envelope";
import { scheduleClipEnvelope } from "./schedule-clip-envelope";
import { audioClipTimeMap, audioFrameCount, audioRecording } from "./model";
import type { AudioClip, AudioClipGainAutomation, PcmAudioClip, ProjectClip } from "./model";
import { audioLoopFrames, audioLoopSourceFrame, loopedGainPoints } from "./clip-loop";
import type { SecondsRange } from "./project-edits";
import type { AudioMedia } from "./media";
import { TempoMap } from "./tempo-map";
import { audioChunkSeconds, type AudioClipWindow, type AudioHandle, type TrackRuntime } from "./track-runtime";
import { Engine, WarpVoice } from "./warp-playback";
import type { WarnFn } from "./workspace-warning";
import type { StretchFactory } from "@audiorective/player";

/** The lead of a transport start that a warped stretch clip sounds in: a little more than the 120 ms latency of the stretch node. */
export const warpStartLead = 0.13;
/** How many seconds ahead of the playhead a warped clip's audio is put into a stretch node. */
const warpPrepareSeconds = 4;

/** The latest message playback sent a device for one state key, when, and what puts it back at rest (undefined for a controller that is never reset). */
type DeviceState = { data: Uint8Array; rest?: Uint8Array; atRest: boolean; when: number };

const sameMessage = (a: Uint8Array, b: Uint8Array) => a[0] === b[0] && a[1] === b[1] && (a[2] ?? 0) === (b[2] ?? 0);

/** At one time: note-offs, then program changes, then controllers and bend, then note-ons, so a note always sounds with the program and controllers of its beat. */
const messageRank = (data: Uint8Array): number => {
  const status = data[0] & 0xf0;
  const bank = status === 0xb0 && (data[1] === 0 || data[1] === 32);
  return status === 0x80 || (status === 0x90 && data[2] === 0) ? 0 : bank ? 0.9 : status === 0xc0 ? 1 : status === 0x90 ? 3 : 2;
};

/** One message of a beat span: where it falls on the beat axis, its place among the messages of one instant, and the MPE-free expression a note carries. */
type SpanMessage = { beat: number; rank: number; data: Uint8Array; expressive?: TimedEvent["expressive"] };

/** What one loop slice of a range audition asks of a track's instrument. Times are project seconds, except `when` (audio-context seconds of `start`). */
export type MidiAuditionSlice = Readonly<{
  /** The whole audition range, which a wrap repeats. */
  range: Readonly<{ start: number; end: number }>;
  slice: Readonly<{ start: number; end: number; when: number; cycle: number }>;
  /** The slice starts a pass (or the first slice the audition schedules): bring the device to what the range start needs first. */
  begins: boolean;
}>;

/**
 * Turns clips into scheduled Web Audio sources: arrangement windows, media chunk loading and
 * decoded-buffer caches. It owns every scheduled handle of the arrangement transport and holds no
 * Project state; callers pass the clips, tracks and timing they want scheduled.
 */
export class ClipScheduler {
  private readonly scheduled = new Map<string, AudioHandle>();
  private readonly audioBuffers = new WeakMap<PcmAudioClip["channels"], AudioBuffer>();
  private readonly sessionAudioBuffers = new WeakMap<PcmAudioClip, AudioBuffer>();
  private readonly mediaBuffers = new WeakMap<AudioMedia, Map<string, Promise<AudioBuffer>>>();
  /**
   * Clips whose media read failed. An entry skips its clip (`skipping`) for the rest of one playback run, so a bad file is reported once instead of
   * re-read every tick; `retryFailures()` lifts the skip at the next explicit play or seek, and a read that then succeeds removes the entry. The
   * entry belongs to the clip object that failed, so a replaced clip with the same ID starts clean.
   */
  private readonly failures = new Map<string, { clip: AudioClip; error: Error; skipping: boolean }>();
  /** Media sources still waiting for their chunk, so an offline render can hold until what a window needs is scheduled. */
  private readonly loading = new Set<Promise<void>>();
  /** Devices that were sent MIDI since the last `settled()`. */
  private readonly messaged = new Set<MidiSink>();
  /**
   * Per device, what playback has set (a controller, pitch bend, pressure, a program: whatever `controllerStateKey` names) as the latest message sent for it
   * (the one with the latest time), that time, and the message that puts it back at rest when it has a rest value (`rest`; the curated performance controllers
   * only). A run that begins compares what its position needs with this and sends the difference; a stop or pause puts every `rest` back.
   */
  private readonly state = new Map<MidiSink, Map<string, DeviceState>>();
  /** The next segment of every track begins a run: the arrangement was switched back on, so the devices are brought to what its position needs. */
  private chasePending = false;
  private refolds = 0;
  /**
   * The cut of the last live clip edit that faded a sounding source: that source fades out from `at`, and a source that takes over from it starts no
   * earlier than `at` (advanced to the same place in its clip) and fades in over the same span, so a split, trim or move is a crossfade, not a hard cut.
   * Seeks, stops and offline renders keep no cut: their start times are exact.
   */
  private cut: { at: number; until: number; loose: boolean } | null = null;
  /** The cut time `cancelAudio` is applying to the handles it cancels right now. */
  private cutAt: number | undefined;
  /** Sources a cancel is fading out. A later live edit that lands while they fade lets them fall on from where they are, so the sum of levels stays 1. */
  private readonly fading = new Set<{ lane: VoiceGain; source: AudioBufferSourceNode }>();
  /**
   * Fade-outs of what a live edit or a seek replaced, which plays at full level until the refill has started what takes over: a page held between the two would
   * otherwise be silent.
   */
  private readonly leaving = new Set<(at: number) => void>();
  /** When `leaving` fades; undefined while nothing waits. */
  private releaseAt: number | undefined;
  private cutLoose = false;
  /** A seek crossfade is waiting for its media: the next transport start re-arms the cut so the resumed audio fades in. */
  private seekFade = false;
  /** Audio clips another clip of the same track starts right after; refreshed every window. */
  private readonly abutting = new Set<string>();
  /** When the arrangement set the MPE bend range of each device's channels, in audio time by channel. */
  private readonly bendRanges = new WeakMap<MidiSink, Map<number, number>>();
  /** Audio clips that start right where another clip of the same track ends (the right half of a split); refreshed every window. */
  private readonly continued = new Set<string>();
  /** Tempo edits that take effect ahead of now: the arrangement beat and the audio time the new tempo starts at, until it is in the past. */
  private tempoAnchors: Array<{ beat: number; time: number }> = [];
  /** Real-time playback of warped clips. */
  private readonly warps: Engine;

  constructor(
    private readonly context: AudioContext,
    /** Called with the first outstanding failure, or null once none remains. */
    private readonly reportError: (error: Error | null) => void,
    /** Whether a note of track `trackId` sent at semitone `pitch` sounds (the track's pitch mute and solo). A note-on it refuses is not sent. */
    private readonly audible: (trackId: string, pitch: number) => boolean = () => true,
    /** Warped clips: the Signalsmith factory (`false` or none installed: warped stretch clips play by repitch) and where the engine reports a warning. */
    warps: { factory?: StretchFactory | false; warn?: WarnFn } = {},
  ) {
    this.warps = new Engine(
      {
        context,
        leave: (fade) => this.leave(fade),
        fadesIn: (when) => {
          const cut = this.activeCut();
          return cut !== null && (when <= cut.at + 1e-6 || (cut.loose && when <= this.context.currentTime + 0.1));
        },
        warn: warps.warn ?? (() => {}),
      },
      warps.factory,
    );
  }

  /** Schedule one tick window of every track's MIDI events and audio clips, through the loop fold. */
  scheduleArrangement(
    tracks: Iterable<TrackRuntime>,
    window: TickWindow<Record<never, never>>,
    map: TempoMap,
    timeline: Timeline,
    fold: LoopFold,
  ): void {
    tracks = [...tracks];
    this.prune(tracks);
    this.tempo = map;
    this.tempoAnchors = this.tempoAnchors.filter((anchor) => anchor.time > this.context.currentTime - 0.5);
    const stop = fold.region ? map.beatToSeconds(fold.region.endBeat) : Infinity;
    const spanOf = (segment: LoopSegment): AudioClipWindow => ({
      start: map.beatToSeconds(segment.beatStart),
      end: map.beatToSeconds(segment.beatEnd),
      stop,
      audioTime: (seconds) => timeline.beatToTime(segment.transportStart + map.secondsToBeat(seconds) - segment.beatStart),
      keyPrefix: segment.cycle < 0 ? "" : `${segment.cycle}:`,
      // What the audio clock really plays, which differs from the tempo map for the moments before a tempo edit takes effect.
      tempoBreaks: this.tempoAnchors.map((anchor) => anchor.beat),
      bpmAtBeat: (beat) => timeline.bpm.valueAtTime(timeline.beatToTime(segment.transportStart + beat - segment.beatStart)),
      secondsAt: (time) => map.beatToSeconds(segment.beatStart + timeline.timeToBeat(time) - segment.transportStart),
    });
    // Sources placed in seconds start where a tempo edit takes effect, at the offset of the new tempo map, and not before.
    const anchor = this.tempoAnchors.at(-1);
    const seconds = (span: AudioClipWindow): AudioClipWindow | undefined => {
      if (!anchor) return span;
      const from = map.beatToSeconds(anchor.beat);
      return span.end <= from ? undefined : { ...span, start: Math.max(span.start, from) };
    };
    const segments = fold.segments(window.beat.start, window.beat.end);
    // Request file-backed chunks before the ordinary MIDI and PCM look-ahead.
    const mediaSegments = fold.segments(window.beat.start, timeline.timeToBeat(window.time.lookAheadEnd + 0.35));
    this.abutting.clear();
    this.continued.clear();
    for (const runtime of tracks)
      for (const clip of runtime.clips)
        if (clip.kind === "audio") {
          const here = this.unwarped(clip);
          for (const other of runtime.clips) {
            const next = other.kind === "audio" ? this.unwarped(other) : other;
            if (next !== here && next.kind === "audio" && Math.abs(next.time - (here.time + here.duration)) < 1e-3) {
              this.abutting.add(clip.id);
              this.continued.add(next.id);
            }
          }
        }
    for (const runtime of tracks) {
      for (const clip of runtime.clips) {
        if (clip.kind === "audio") {
          const destination = runtime.session?.arrangementInput ?? runtime.input;
          if (clip.warp) {
            for (const segment of segments)
              this.scheduleWarpedWindow(clip, destination, `track:${runtime.id}`, spanOf(segment), window, map, this.scheduled);
            continue;
          }
          const playing = this.unwarped(clip);
          for (const segment of clip.media ? mediaSegments : segments) {
            const span = seconds(spanOf(segment));
            if (span) this.scheduleAudioClipWindow(playing, destination, span, window, this.scheduled);
          }
        }
      }
      if (segments.length)
        this.prepareWarpsAhead(
          runtime.clips,
          runtime.session?.arrangementInput ?? runtime.input,
          `track:${runtime.id}`,
          spanOf(segments[0]).start,
          map,
        );
    }
    this.releaseLeaving();
    for (const runtime of tracks) {
      const host = runtime.midi;
      if (!host) continue;
      // The track's clip events on the beat axis; a note with detune or expression reaches a device that does not apply them itself (the built-in sampler and a patch instrument do) as MPE.
      const timed = this.trackEvents(runtime, host, map);
      const send = (data: Uint8Array, when: number, expressive?: TimedEvent["expressive"]) => {
        // A Session clip holds this track: its own scheduler plays the device instead.
        if (runtime.session?.playingAt(when)) return;
        // A muted or unsoloed pitch is dropped here, so its note-on is never sent (its note-off is harmless and still goes).
        if ((data[0] & 0xf0) === 0x90 && data[2] > 0 && !this.audible(runtime.id, data[1])) return;
        window.own(expressive ? host.scheduleMidi(data, when, expressive) : host.scheduleMidi(data, when), when);
        this.messaged.add(host);
        this.note(host, data, when);
      };
      const clipOwns = this.clipOwner(runtime);
      const ranged = this.bendRanges.get(host) ?? new Map<number, number>();
      this.bendRanges.set(host, ranged);
      for (const segment of segments) {
        // A note-off at the wrap goes first, so a note restarting on that exact time is not cut by it.
        if (fold.region && segment.cycle >= 0 && segment.beatStart <= fold.region.startBeat + 1e-9) {
          const when = timeline.beatToTime(segment.transportStart);
          for (const data of loopWrapMessages(runtime.clips, fold.region, map, timed)) if (clipOwns(data)) send(data, when);
          // A generated note still held at the region's end ends there too.
          for (const data of runtime.generator?.heldAt(fold.region.endBeat, { tuning: runtime.tuning, applies: host.appliesExpression === true }) ??
            [])
            send(data, when);
        }
        // A segment that begins a run (the start, a seek, a loop wrap, the arrangement switched back on) first brings the device to what the position needs.
        const begins =
          (this.chasePending && segment === segments[0]) ||
          (segment.cycle < 0
            ? Math.abs(segment.transportStart - fold.originTransport) < 1e-9
            : !!fold.region && segment.beatStart <= fold.region.startBeat + 1e-9);
        // A device that came to the running song, or a clip that did, may bend a channel whose range was set before this point: a beginning run sends the ranges itself.
        // One that was sent for this moment or later counts as not sent, because a refill of the look-ahead has withdrawn it.
        if (!runtime.session?.playingAt(timeline.beatToTime(segment.transportStart))) {
          const start = timeline.beatToTime(segment.transportStart);
          const set = new Map<number, number>();
          for (const { mpeSetup, beat, data } of timed) {
            const channel = data[0] & 0xf;
            if (!mpeSetup || beat >= segment.beatEnd - 1e-8 || (ranged.get(channel) ?? Infinity) < start - 1e-9) continue;
            const before = beat < segment.beatStart - 1e-8;
            if (before && !begins) send(data, start);
            const when = before ? start : timeline.beatToTime(segment.transportStart + beat - segment.beatStart);
            set.set(channel, Math.min(set.get(channel) ?? Infinity, when));
          }
          for (const [channel, when] of set) ranged.set(channel, when);
        }
        // The chase goes before the segment's own messages at its time, in the order the song set them (a bank select before its program change).
        const chased = begins ? this.chase(host, this.neededAt(runtime, segment.beatStart), window.time.current) : [];
        // Generated notes are asked for in arrangement beats (canonical windows, whatever the loop fold or tick), then placed on the timeline like a clip's events.
        const generated =
          runtime.generator?.eventsIn(segment.beatStart, segment.beatEnd, { tuning: runtime.tuning, applies: host.appliesExpression === true }) ?? [];
        const queue = this.spanMessages(runtime, timed, segment.beatStart, segment.beatEnd, begins, chased, generated).map((message) => ({
          ...message,
          when: timeline.beatToTime(segment.transportStart + message.beat - segment.beatStart),
        }));
        queue.sort((a, b) => a.when - b.when || a.rank - b.rank);
        for (const { data, when, expressive } of queue) send(data, when, expressive);
      }
    }
    this.chasePending = false;
    this.pumpWarps(window.time.current, window.time.lookAheadEnd);
  }

  /** Warped clips the playhead reaches in the next few seconds have their audio put into a node of the track's pool: the two next ones, as it has two nodes. */
  private prepareWarpsAhead(clips: readonly ProjectClip[], destination: AudioNode, poolKey: string, from: number, map: TempoMap): void {
    const upcoming = clips
      .filter((clip): clip is AudioClip => clip.kind === "audio" && !!clip.warp)
      .map((clip) => ({ clip, start: map.beatToSeconds(clip.time), end: map.beatToSeconds(clip.time + clip.duration) }))
      .filter(({ start, end }) => end > from && start < from + warpPrepareSeconds)
      .sort((a, b) => a.start - b.start)
      .slice(0, 2);
    for (const { clip } of upcoming) void this.warps.prepare(poolKey, destination, clip);
  }

  /**
   * Schedule one window of a warped clip: its voice (on a node of the pool named by `poolKey`) plans the changes of playback speed and position that fall
   * in `span` and sends the ones that are due. An offline render plays the same way, so a render matches playback.
   */
  scheduleWarpedWindow(
    clip: AudioClip,
    destination: AudioNode,
    poolKey: string,
    span: AudioClipWindow,
    window: TickWindow<Record<never, never>>,
    map: TempoMap,
    scheduled: Map<string, AudioHandle>,
  ): void {
    if (map.beatToSeconds(clip.time) >= span.end || map.beatToSeconds(clip.time + clip.duration) <= span.start || this.isSkipped(clip)) return;
    let voice = scheduled.get(clip.id) as ReturnType<Engine["voice"]> | undefined;
    const fresh = !voice;
    if (!voice) {
      voice = this.warps.voice(poolKey, destination, clip);
      if (!voice) return;
      const created = voice;
      scheduled.set(clip.id, created);
      created.onEnded(() => {
        if (scheduled.get(clip.id) === created) scheduled.delete(clip.id);
      });
    }
    voice.plan(clip, span, map, window.time.current);
    if (fresh) window.own(voice, Math.max(0, span.audioTime(Math.max(span.start, map.beatToSeconds(clip.time)))));
  }

  /** Put the audio of a warped clip into its engine ahead of its start; resolves when it is in. */
  prepareWarped(poolKey: string, destination: AudioNode, clip: AudioClip): Promise<void> {
    return this.warps.prepare(poolKey, destination, clip);
  }

  /** Make the stretch nodes of every track with a warped `"stretch"` clip before an offline render starts (see `Engine.warm`). */
  async warmWarps(tracks: Iterable<TrackRuntime>): Promise<void> {
    await Promise.all(
      [...tracks].map((runtime) =>
        this.warps.warm(
          `track:${runtime.id}`,
          runtime.session?.arrangementInput ?? runtime.input,
          runtime.clips.filter((clip): clip is AudioClip => clip.kind === "audio" && !!clip.warp),
        ),
      ),
    );
  }

  /** Send the changes of every warped voice that fall in the look-ahead, and end the voices that are done. */
  pumpWarps(now: number, horizon: number): void {
    this.warps.pump(now, horizon);
  }

  /** Put the audio of the warped clips of `tracks` that play at `position` (or within half a second of it) into their nodes, so a start or seek can wait for it. */
  prepareWarpedAt(tracks: Iterable<TrackRuntime>, position: number, map: TempoMap): Promise<void> | undefined {
    const reads: Promise<void>[] = [];
    for (const runtime of tracks)
      for (const clip of runtime.clips)
        if (clip.kind === "audio" && clip.warp && !clip.media?.pending) {
          const start = map.beatToSeconds(clip.time);
          if (start < position + 0.5 && map.beatToSeconds(clip.time + clip.duration) > position)
            reads.push(this.warps.prepare(`track:${runtime.id}`, runtime.session?.arrangementInput ?? runtime.input, clip));
        }
    if (reads.length) return Promise.all(reads).then(() => undefined);
    return undefined;
  }

  /**
   * How far ahead of now a transport start at `position` is placed: `playbackLead`, or longer when a warped stretch clip sounds in the first moments, because its
   * stretcher needs about its own latency to produce full audio after a jump and a start that is nearer than that would lose the head of the clip.
   */
  startLead(tracks: Iterable<TrackRuntime>, position: number, map: TempoMap): number {
    return Math.max(playbackLead, this.warpLead(tracks, position, map));
  }

  /** The lead a warped stretch clip that sounds at `position` needs, or 0 when there is none: an offline render has no other lead. */
  warpLead(tracks: Iterable<TrackRuntime>, position: number, map: TempoMap): number {
    for (const runtime of tracks)
      for (const clip of runtime.clips)
        if (
          clip.kind === "audio" &&
          clip.warp?.mode === "stretch" &&
          map.beatToSeconds(clip.time) < position + warpStartLead &&
          map.beatToSeconds(clip.time + clip.duration) > position
        )
          return warpStartLead;
    return 0;
  }

  /** Release every warped voice and node (the workspace is disposed). */
  disposeWarps(): void {
    this.warps.dispose();
  }

  /** Whether a clip's own message of `runtime`'s track plays: a track lane replaces the clips' events for the same controller (the lane wins, as an automation lane does over clip content in a DAW). */
  private clipOwner(runtime: TrackRuntime): (data: Uint8Array) => boolean {
    const laneKeys = new Set(runtime.controllerLanes.map(controllerLaneKey));
    return (data) => {
      const key = messageLaneKey(data);
      return key === undefined || !laneKeys.has(key);
    };
  }

  /**
   * The messages of the beat span `[beatStart, beatEnd)` of one track, in the order they are sent: a beginning span first sends the `chased` state and the bend setup of an MPE channel used before it, then the
   * clips' events, the `generated` notes and the controller lanes. A message is placed by its beat, which the caller maps to its own clock; sort by that time, then `rank`, to send them.
   */
  private spanMessages(
    runtime: TrackRuntime,
    timed: readonly TimedEvent[],
    beatStart: number,
    beatEnd: number,
    begins: boolean,
    chased: readonly Uint8Array[],
    generated: ReadonlyArray<{ beat: number; data: Uint8Array; expressive?: TimedEvent["expressive"] }>,
  ): SpanMessage[] {
    const clipOwns = this.clipOwner(runtime);
    const out: SpanMessage[] = [];
    const enqueue = (data: Uint8Array, beat: number, expressive?: TimedEvent["expressive"]) =>
      out.push({ beat, rank: messageRank(data), data, ...(expressive ? { expressive } : {}) });
    if (begins) {
      let order = 0;
      for (const data of chased) out.push({ beat: beatStart, rank: 0.5 + order++ * 1e-6, data });
      // A channel that an MPE note used before this position still needs its bend range.
      for (const event of timed) if (event.mpeSetup && event.beat < beatStart - 1e-8) out.push({ beat: beatStart, rank: 0.4, data: event.data });
    }
    for (const event of timed) {
      if (event.beat < beatStart - 1e-8 || event.beat >= beatEnd - 1e-8) continue;
      if (clipOwns(event.data)) enqueue(event.data, event.beat, event.expressive);
    }
    for (const { beat, data, expressive } of generated) enqueue(data, beat, expressive);
    for (const lane of runtime.controllerLanes) {
      const messages = controllerMessagesIn(lane, beatStart, beatEnd, begins);
      // The first message of a beginning span is the lane's start value, which the chase already decided.
      for (const { beat, data } of begins && controllerStartMessage(lane, beatStart) ? messages.slice(1) : messages) enqueue(data, beat);
    }
    return out;
  }

  /**
   * Schedule one loop slice of a range audition for one MIDI track, independently of the Arrangement: the clips' events, the controller lanes, the note-offs of a wrap and the chase of the
   * range start, through `send`, which places and tracks each message. It reads the track's clips and lanes only (generators are not played) and none of the transport's chase state: a
   * beginning slice sends what the range start needs directly, and `rests` (the audition's own record, controller key to the message that puts it back) is how a controller the audition moved
   * is put back when nothing at the start drives it. A note-on of a muted or unsoloed pitch is not sent.
   */
  scheduleMidiAudition(
    runtime: TrackRuntime,
    host: MidiSink,
    map: TempoMap,
    { range, slice, begins }: MidiAuditionSlice,
    rests: Map<string, Uint8Array>,
    send: (data: Uint8Array, when: number, expressive?: TimedEvent["expressive"]) => void,
  ): void {
    const timed = this.trackEvents(runtime, host, map);
    const at = (beat: number) => slice.when + (map.beatToSeconds(beat) - slice.start);
    const emit = (data: Uint8Array, when: number, expressive?: TimedEvent["expressive"]) => {
      if ((data[0] & 0xf0) === 0x90 && data[2] > 0 && !this.audible(runtime.id, data[1])) return;
      const moved = controllerRestOf(data);
      if (moved) {
        if (moved.atRest) rests.delete(moved.key);
        else rests.set(moved.key, moved.rest);
      }
      send(data, when, expressive);
    };
    const startBeat = map.secondsToBeat(range.start);
    const endBeat = map.secondsToBeat(range.end);
    const sliceStart = map.secondsToBeat(slice.start);
    // The last slice of a pass ends at the range end exactly; do not let tempo round-off leave a note out.
    const sliceEnd = slice.end >= range.end ? endBeat : map.secondsToBeat(slice.end);
    // A pass after the first begins by ending what the last one left held at the range end.
    if (begins && slice.cycle > 0) {
      const clipOwns = this.clipOwner(runtime);
      for (const data of loopWrapMessages(runtime.clips, { startBeat, endBeat }, map, timed)) if (clipOwns(data)) emit(data, slice.when);
    }
    let chased: Uint8Array[] = [];
    if (begins) {
      const needed = this.neededAt(runtime, sliceStart, map);
      chased = [...needed.values()];
      for (const [key, rest] of rests) if (!needed.has(key)) chased.push(rest);
    }
    const queue = this.spanMessages(runtime, timed, sliceStart, sliceEnd, begins, chased, []).map((message) => ({
      ...message,
      when: at(message.beat),
    }));
    queue.sort((a, b) => a.when - b.when || a.rank - b.rank);
    for (const { data, when, expressive } of queue) emit(data, when, expressive);
  }

  /**
   * The state the Arrangement needs on `runtime`'s track at `beat`: the latest message for each controller key the clips set before it (a lane replaces its clips'
   * events for its controller, with its value in force or its rest value before its first point).
   */
  /** The latest tempo map arrangement windows were scheduled with: a seconds MIDI clip is placed through it. */
  private tempo: TempoMap = new TempoMap(120);

  /** The events of every MIDI clip of the track on the beat axis, with expressive notes as MPE unless `host` applies them itself. */
  private trackEvents(runtime: TrackRuntime, host: MidiSink, map: TempoMap): readonly TimedEvent[] {
    const events: TimedEvent[] = [];
    for (const clip of runtime.clips) if (clip.kind === "midi") events.push(...clipTimedEvents(clip, map, runtime.tuning));
    return host.appliesExpression ? events : mpeEvents(events, map);
  }

  private neededAt(runtime: TrackRuntime, beat: number, map: TempoMap = this.tempo): Map<string, Uint8Array> {
    const laneKeys = new Set(runtime.controllerLanes.map(controllerLaneKey));
    const events: Array<{ beat: number; data: Uint8Array }> = [];
    for (const clip of runtime.clips)
      if (clip.kind === "midi")
        for (const event of clipTimedEvents(clip, map)) {
          const key = messageLaneKey(event.data);
          if (key === undefined || !laneKeys.has(key)) events.push({ beat: event.beat, data: event.data });
        }
    const needed = new Map<string, Uint8Array>();
    for (const { data } of chaseMessages(events, beat - 1e-8)) needed.set(controllerStateKey(data)!, data);
    for (const lane of runtime.controllerLanes) {
      const start = controllerStartMessage(lane, beat);
      if (start) needed.set(controllerStateKey(start)!, start);
    }
    return needed;
  }

  /**
   * A Session clip stopped or ended and `runtime`'s track returns to the Arrangement at audio time `when`, which plays `beat`: the device is sent everything the
   * Arrangement needs there, whatever the Session clip left on it (the Session scheduler plays outside this one, so what it set is not known here). Returns the
   * scheduled messages so a withdrawn change can cancel them.
   */
  handBack(runtime: TrackRuntime, when: number, beat: number): Array<{ cancel(): void }> {
    const host = runtime.midi;
    if (!host) return [];
    const handles: Array<{ cancel(): void }> = [];
    for (const data of this.neededAt(runtime, beat).values()) {
      handles.push(host.scheduleMidi(data, when));
      // The Session clip that just stopped puts back its controllers a moment later; what the Arrangement needs stays.
      claimController(host, data, when);
      this.messaged.add(host);
      this.note(host, data, when);
    }
    return handles;
  }

  /** The next window of the arrangement begins a run on every track: it brings each device to what its position needs (the arrangement was switched back on). */
  requestChase(): void {
    this.chasePending = true;
  }

  /**
   * A seek silenced the devices. A sampler's `allNotesOff` also lifts its pedal (the one thing it forgets), so the pedal state it was last sent is no longer where
   * it stands and the run that follows sends the position's pedal again; a plug-in keeps its pedal through all-notes-off, and its state stays.
   */
  forgetPedals(): void {
    for (const [host, states] of this.state)
      if (host instanceof SamplerSink) for (const key of [...states.keys()]) if (key.endsWith(":64") && key.startsWith("cc:")) states.delete(key);
  }

  /** Records that `data` was sent to `host` for `when`, if it sets something a later run has to compare with. */
  private note(host: MidiSink, data: Uint8Array, when: number): void {
    const key = controllerStateKey(data);
    if (key === undefined) return;
    const states = this.state.get(host) ?? new Map<string, DeviceState>();
    this.state.set(host, states);
    if (when < (states.get(key)?.when ?? -Infinity)) return;
    const moved = controllerRestOf(data);
    states.set(key, { data, rest: moved?.rest, atRest: moved?.atRest ?? false, when });
  }

  /**
   * What a run that begins at the device `host` has to send, in order, given the `needed` state at its position (one message per state key). A key the device
   * was last sent exactly this value for, at or before `now`, is skipped; every other needed key is sent. A controller playback moved that nothing at the position
   * drives goes back to its rest value (only the curated performance controllers have one; selectors, data entry, banks and programs stay where they are).
   */
  private chase(host: MidiSink, needed: ReadonlyMap<string, Uint8Array>, now: number): Uint8Array[] {
    const states = this.state.get(host);
    const out: Uint8Array[] = [];
    for (const [key, data] of needed) {
      const held = states?.get(key);
      if (held && held.when <= now + 1e-6 && sameMessage(held.data, data)) continue;
      out.push(data);
    }
    if (states)
      for (const [key, held] of states) {
        if (needed.has(key) || !held.rest) continue;
        if (held.atRest && held.when <= now + 1e-6) continue;
        out.push(held.rest);
      }
    return out;
  }

  /**
   * Puts every performance controller playback moved off rest back, on each device a message was sent to, at `when`: pedal up, pitch bend centre, pressure and
   * the controllers of the curated list (`controllerRestValue`) at their rest value. A controller whose last message was a rest value sent at or before `when` is
   * left alone, and one without a rest value (bank select, data entry, RPN and NRPN selectors, programs) is never touched. A stop or a pause calls it after
   * the devices' own all-notes-off; a seek does not, because the run that follows chases the position (`chase`).
   */
  resetControllers(when: number): void {
    for (const [host, states] of this.state) {
      for (const [key, held] of states) {
        if (!held.rest || (held.atRest && held.when <= when)) continue;
        try {
          host.scheduleMidi(held.rest, when);
          this.messaged.add(host);
        } catch {
          // A device that was disposed has nothing to reset.
        }
        states.set(key, { data: held.rest, rest: held.rest, atRest: true, when });
      }
    }
  }

  /**
   * Resolves when every media source scheduled so far has its chunk and every device that was sent MIDI has handled it. An offline render awaits this
   * while suspended, so a slow media read or a queued device message cannot land after the render has passed its start time.
   */
  async settled(): Promise<void> {
    while (this.loading.size) await Promise.all([...this.loading]);
    await this.warps.settled();
    for (const { error, skipping } of this.failures.values()) if (skipping) throw error;
    const hosts = [...this.messaged];
    this.messaged.clear();
    // Port messages are handled in order, so this reply proves the scheduled events arrived.
    await Promise.all(hosts.map((host) => host.messagesHandled()));
  }

  /** Load media needed at the transport boundary before it starts. */
  prefetchMediaAt(tracks: Iterable<TrackRuntime>, position: number, map: TempoMap = this.tempo): Promise<void> | undefined {
    tracks = [...tracks];
    this.prune(tracks);
    const reads: Promise<AudioBuffer | void>[] = [];
    const warped = this.prepareWarpedAt(tracks, position, map);
    if (warped) reads.push(warped);
    for (const track of tracks) {
      for (const stored of track.clips) {
        const clip = stored.kind === "audio" ? this.unwarped(stored, map) : stored;
        if (
          clip.kind !== "audio" ||
          !clip.media ||
          clip.media.pending ||
          this.isSkipped(clip) ||
          clip.time >= position + 0.5 ||
          position >= clip.time + clip.duration
        )
          continue;
        if (clip.loop) {
          const plan = audioLoopFrames(clip as AudioClip & { loop: SecondsRange });
          const from = Math.min(plan.entry, plan.loopStart);
          reads.push(
            this.loadMediaRange(clip.media, from, plan.loopEnd - from, clip.sampleRate).then(
              () => this.recovered(clip),
              (error: unknown) => this.mediaError(clip, error),
            ),
          );
          continue;
        }
        const first = Math.floor(Math.max(0, position - clip.time) / audioChunkSeconds);
        const last = Math.min(Math.ceil(clip.duration / audioChunkSeconds), Math.ceil((position + 0.5 - clip.time) / audioChunkSeconds));
        for (let index = first; index < last; index++)
          reads.push(
            this.loadMediaBuffer(clip, index).then(
              () => this.recovered(clip),
              (error: unknown) => this.mediaError(clip, error),
            ),
          );
      }
    }
    if (reads.length) return Promise.all(reads).then(() => undefined);
  }

  /** Warped clips as the last tempo map places them, as plain clips at the recording's own speed: only to find the clips that abut and the media a window may need. */
  private readonly unwarpedViews = new WeakMap<AudioClip, { tempo: TempoMap; view: AudioClip }>();

  /**
   * A warped clip as a plain clip at its place in seconds, playing its window once at the recording's speed (a warp and a loop are not applied).
   * Any other clip is returned as it is. The same view is returned until the tempo map changes.
   */
  private unwarped(clip: AudioClip, tempo: TempoMap = this.tempo): AudioClip {
    if (!clip.warp) return clip;
    const known = this.unwarpedViews.get(clip);
    if (known?.tempo === tempo) return known.view;
    const { warp: _warp, loop: _loop, ...rest } = clip;
    const view = Object.freeze({
      ...rest,
      time: tempo.beatToSeconds(clip.time),
      duration: audioFrameCount(clip) / clip.sampleRate,
    }) as AudioClip;
    this.unwarpedViews.set(clip, { tempo, view });
    return view;
  }

  private isSkipped(clip: AudioClip): boolean {
    const failure = this.failures.get(clip.id);
    return failure?.clip === clip && failure.skipping;
  }

  private mediaError(clip: AudioClip, cause: unknown): void {
    if (this.isSkipped(clip)) return;
    const error = new Error(`Audio clip ${clip.id} could not read its media: ${String(cause)}`, { cause });
    this.failures.set(clip.id, { clip, error, skipping: true });
    this.publishFailures();
  }

  /** A read after `retryFailures()` succeeded: the clip is healthy again. A success from before the retry says nothing. */
  private recovered(clip: AudioClip): void {
    const failure = this.failures.get(clip.id);
    if (failure?.clip !== clip || failure.skipping) return;
    this.failures.delete(clip.id);
    this.publishFailures();
  }

  private publishFailures(): void {
    this.reportError(this.failures.values().next().value?.error ?? null);
  }

  /** Let the next read of every failed clip through. Call at an explicit play or seek; the failure stays reported until a read succeeds. */
  retryFailures(): void {
    for (const failure of this.failures.values()) failure.skipping = false;
  }

  /** Drop failures of clips that are no longer in the arrangement (removed or replaced). */
  prune(tracks: Iterable<TrackRuntime>): void {
    if (!this.failures.size) return;
    const live = new Set<AudioClip>();
    for (const track of tracks) for (const clip of track.clips) if (clip.kind === "audio") live.add(clip);
    let changed = false;
    for (const [id, { clip }] of this.failures)
      if (!live.has(clip)) {
        this.failures.delete(id);
        changed = true;
      }
    if (changed) this.publishFailures();
  }

  /** Apply a gain automation edit to already scheduled arrangement sources. */
  setGainAutomation(edits: ReadonlyMap<string, AudioClipGainAutomation | undefined>): void {
    for (const handle of this.scheduled.values()) if (edits.has(handle.clipId)) handle.setGainAutomation(edits.get(handle.clipId));
  }

  /**
   * `clipIds` names the clips a live edit replaces; their sounding sources crossfade into the new ones when the next
   * window is scheduled. `crossfade` does the same for every source (a seek while playing: the new position fades in over the
   * old one fading out, and a source that starts soon after, once its media is read, fades in too); `waits` is false when
   * that media has still to be read, so the old sources fade now.
   * A stop or pause fades the sources out alone, and an offline render keeps exact start times.
   */
  cancelAudio(clipIds?: ReadonlySet<string>, crossfade = false, at?: number, waits = clipIds !== undefined): void {
    const offline = typeof OfflineAudioContext !== "undefined" && this.context instanceof OfflineAudioContext;
    const cutAt = (clipIds || crossfade) && !offline ? (at ?? this.context.currentTime + playbackLead) : undefined;
    this.seekFade = crossfade && !offline;
    if (waits && cutAt !== undefined) {
      if (!this.leaving.size) this.cut = null;
      this.releaseAt = Math.max(cutAt, this.releaseAt ?? 0);
      this.cancelHandles(clipIds, this.releaseAt, crossfade);
      if (!this.leaving.size) this.releaseLeaving();
      // The refill is a microtask; a transport call that cancels it leaves nothing else to end them.
      else setTimeout(() => this.releaseLeaving());
      return;
    }
    this.releaseLeaving(cutAt ?? this.context.currentTime + 0.01);
    this.cut = null;
    if (cutAt !== undefined) this.refade(cutAt);
    this.cancelHandles(clipIds, cutAt, crossfade);
  }

  private cancelHandles(clipIds: ReadonlySet<string> | undefined, cutAt: number | undefined, loose = false): void {
    this.cutAt = cutAt;
    this.cutLoose = loose;
    try {
      for (const [key, handle] of this.scheduled) {
        if (clipIds && !clipIds.has(handle.clipId)) continue;
        this.scheduled.delete(key);
        handle.cancel();
      }
    } finally {
      this.cutAt = undefined;
      this.cutLoose = false;
    }
  }

  /** A release the page has come too close to moves ahead again, with the cut: the sources that wait for it still sound. */
  private keepReleaseAhead(): void {
    const now = this.context.currentTime;
    if (this.releaseAt === undefined || this.releaseAt >= now + minLead) return;
    this.releaseAt = now + playbackLead;
    if (this.cut) this.cut = { ...this.cut, at: this.releaseAt, until: this.cut.until + this.releaseAt - this.cut.at };
  }

  private releaseLeaving(at?: number): void {
    if (this.releaseAt === undefined) return;
    if (at === undefined) this.keepReleaseAhead();
    const from = at ?? this.releaseAt;
    this.releaseAt = undefined;
    this.refade(from);
    for (const fade of this.leaving) fade(from);
    this.leaving.clear();
  }

  /** Ends a cancelled voice that sounds: at the cut, or with the others that wait for the refill. */
  private leave(fade: (at: number) => void): void {
    if (this.cutAt === undefined) return fade(this.context.currentTime + 0.01);
    // A batch of cancellations that overruns its lead moves the cut forward for the sources still to come, and the sources they are replaced by follow it.
    const at = (this.cutAt = Math.max(this.cutAt, this.context.currentTime + minLead));
    this.cut = { at, until: at + (this.cutLoose ? 0.3 : 0.5), loose: this.cutLoose };
    if (this.releaseAt === undefined) return fade(at);
    this.releaseAt = at;
    this.leaving.add(fade);
  }

  /** Fades out the sources of a track that leaves. The other tracks have no part in it: a clip of theirs that starts in the next moments does not fade in. */
  retireAudio(clipIds: ReadonlySet<string>): void {
    const { cut, releaseAt } = this;
    this.releaseAt = undefined;
    const at = this.context.currentTime + playbackLead;
    this.refade(at);
    this.cancelHandles(clipIds, at);
    this.cut = cut;
    this.releaseAt = releaseAt;
  }

  /**
   * A tempo edit moved the playhead along the beat axis: every source that is placed in seconds (an unwarped clip) is crossfaded out, and the refill starts it again at the offset
   * the new playhead gives. A warped clip plays on, because it is placed in beats.
   */
  cancelSecondsAudio(at: number): void {
    const ids = new Set<string>();
    for (const handle of this.scheduled.values()) if (!(handle instanceof WarpVoice)) ids.add(handle.clipId);
    if (ids.size) this.cancelAudio(ids, false, at);
  }

  /** A tempo edit takes effect at arrangement beat `beat`, audio time `time`: until then the audio clock plays the tempo it played before. */
  noteTempoEdit(beat: number, time: number): void {
    this.tempoAnchors.push({ beat, time });
  }

  /** A cut at `at` finds sources still fading out from an earlier one: they fall on from their level there, over a fresh fade, as the new sources fade in. */
  private refade(at: number): void {
    for (const voice of this.fading) {
      if (voice.lane.end <= at) this.fading.delete(voice);
      else voice.source.stop(voice.lane.fadeOut(at, fadeSeconds));
    }
  }

  /**
   * The loop changed: sources already sounding keep playing and take the new stop time. Their keys move to the new fold's first pass, so
   * the refill recognises them instead of starting the same audio again.
   */
  refold(stopTime: number | null): void {
    // Within one clip the newest cycle is the one sounding; an older source may have finished with its `ended` event still queued.
    const newest = new Map<string, { key: string; cycle: number }>();
    for (const [key, handle] of this.scheduled) {
      handle.setStop(stopTime);
      if (key.startsWith("old:")) continue;
      const match = /^(\d+):/.exec(key);
      const plain = match ? key.slice(match[0].length) : key;
      const cycle = match ? Number(match[1]) : -1;
      const best = newest.get(plain);
      if (!best || cycle > best.cycle) newest.set(plain, { key, cycle });
    }
    const keep = new Set([...newest.values()].map(({ key }) => key));
    let aside = 0;
    for (const [key, handle] of [...this.scheduled]) {
      if (key.startsWith("old:") || keep.has(key)) continue;
      this.scheduled.delete(key);
      this.scheduled.set(`old:${this.refolds}:${aside++}`, handle);
    }
    this.refolds++;
    for (const [plain, { key }] of newest) {
      if (key === plain) continue;
      const handle = this.scheduled.get(key)!;
      this.scheduled.delete(key);
      this.scheduled.set(plain, handle);
    }
  }

  /** Forget scheduled handles without cancelling them (their tracks are being disposed). */
  forget(): void {
    this.scheduled.clear();
    this.leaving.clear();
    this.releaseAt = undefined;
    if (this.failures.size) {
      this.failures.clear();
      this.publishFailures();
    }
  }

  /** The transport (re)starts at `when` after a seek that crossfaded: sources starting within 0.3 s of it fade in. */
  armSeekFade(when: number): void {
    if (!this.seekFade) return;
    this.seekFade = false;
    this.cut = { at: when, until: when + 0.3, loose: true };
  }

  /** When a source started at `start` for `length` seconds ends, counting a stop time. */
  private endOf(clip: AudioClip, start: number, length: number, stop: number | null): number | null {
    // A clip another clip continues from (a split) ends without a fade: the next one starts there.
    if (this.abutting.has(clip.id)) return null;
    return stop === null ? start + length : Math.min(start + length, Math.max(start, stop));
  }

  /** The live cut still in force, if any. */
  private activeCut(): { at: number; loose: boolean } | null {
    return this.cut && this.context.currentTime < this.cut.until ? this.cut : null;
  }

  /**
   * Where a source planned for `when` really starts, and how far into its clip. A source that is late (its time has passed, or the cut of a live edit
   * lies ahead) starts at the cut or now, advanced by the lateness so it stays on the clip's timeline; live, it also fades in.
   */
  private join(
    when: number,
    offset: number,
    clipId?: string,
  ): {
    start: number;
    offset: number;
    fadeIn: boolean;
    /** The level a continuing piece starts at, and when it reaches full. */ ramp?: { from: number; until: number };
  } {
    this.keepReleaseAhead();
    const now = this.context.currentTime;
    const cut = this.activeCut();
    const live = !(typeof OfflineAudioContext !== "undefined" && this.context instanceof OfflineAudioContext);
    // A start that reaches the audio thread after its time plays late at the offset planned for that time, and stays out of step with the song. A clip already under the
    // playhead has no beginning to lose, so it gets the longer lead; one still ahead gives up no more of its beginning than `minLead`.
    const late = live && !cut && when < now + minLead && (offset > 0 || when < now);
    const start = Math.max(when, cut?.at ?? 0, live ? now + (late ? playbackLead : minLead) : now);
    // A source that joins its clip part-way (offset > 0) has no start of its own to be hard: after a stall, when the refill came later than the cut, it
    // still replaces the audio the cut faded out, so it fades in too instead of stepping to full level.
    const fadeIn = cut ? when <= cut.at + 1e-6 || offset > 0 || (cut.loose && when <= now + 0.1) : late;
    // The second half of a split begins inside the crossfade, where the source it replaces is still fading out: it joins the ramp where it stands
    // (not from silence, not at full), so the levels of the old source and the two halves keep adding up to one across the seam.
    const inside = cut !== null && clipId !== undefined && this.continued.has(clipId) && when > cut.at + 1e-6 && when < cut.at + fadeSeconds - 1e-6;
    const ramp = inside ? { from: (when - cut.at) / fadeSeconds, until: cut.at + fadeSeconds } : undefined;
    return { start, offset: offset + Math.max(0, start - when), fadeIn: fadeIn || inside, ramp };
  }

  scheduleAudioClipWindow(
    clip: AudioClip,
    destination: AudioNode,
    span: AudioClipWindow,
    window: TickWindow<Record<never, never>>,
    scheduled: Map<string, AudioHandle>,
  ): void {
    if (clip.time >= span.end || clip.time + clip.duration <= span.start) return;
    const stopAt = Number.isFinite(span.stop) ? span.audioTime(span.stop) : null;
    const own = (key: string, handle: AudioHandle, when: number) => {
      scheduled.set(key, handle);
      handle.onEnded(() => {
        // A loop change may have re-keyed this handle since it was scheduled.
        for (const [current, value] of scheduled)
          if (value === handle) {
            scheduled.delete(current);
            break;
          }
      });
      window.own(handle, when);
    };
    if (clip.loop) {
      // One source plays the whole looped clip from here on: it loops itself, so the repeats have no seams.
      const key = `${span.keyPrefix}${clip.id}`;
      if (scheduled.has(key) || this.isSkipped(clip)) return;
      const from = Math.max(clip.time, span.start);
      const when = span.audioTime(from);
      own(key, this.scheduleLoopedAudio(clip as AudioClip & { loop: SecondsRange }, destination, when, from - clip.time, stopAt), when);
      return;
    }
    if (clip.media) {
      if (this.isSkipped(clip)) return;
      const framesPerChunk = clip.sampleRate * audioChunkSeconds;
      const first = Math.floor((Math.max(0, span.start - clip.time) * clip.sampleRate) / framesPerChunk);
      const last = Math.min(Math.ceil(clip.frameCount / framesPerChunk), Math.ceil(((span.end - clip.time) * clip.sampleRate) / framesPerChunk));
      for (let index = first; index < last; index++) {
        const key = `${span.keyPrefix}${clip.id}:${index}`;
        if (scheduled.has(key)) continue;
        const chunkTime = clip.time + index * audioChunkSeconds;
        const from = Math.max(chunkTime, span.start);
        const when = span.audioTime(from);
        own(key, this.scheduleMediaAudio(clip, index, destination, when, from - chunkTime, stopAt), when);
      }
    } else {
      const key = `${span.keyPrefix}${clip.id}`;
      if (scheduled.has(key)) return;
      const from = Math.max(clip.time, span.start);
      const when = span.audioTime(from);
      own(key, this.scheduleAudio(clip, destination, when, from - clip.time, stopAt), when);
    }
  }

  loadMediaBuffer(clip: AudioClip & { media: AudioMedia; startFrame: number; frameCount: number }, index: number): Promise<AudioBuffer> {
    const framesPerChunk = clip.sampleRate * audioChunkSeconds;
    const offset = index * framesPerChunk;
    const count = Math.min(framesPerChunk, clip.frameCount - offset);
    if (count < 1) return Promise.reject(new RangeError("Workspace media chunk is outside the clip."));
    return this.loadMediaRange(clip.media, clip.startFrame + offset, count, clip.sampleRate);
  }

  /** `count` frames of a media file from `startFrame`, as one buffer. Reads are cached per file. */
  private loadMediaRange(media: AudioMedia, startFrame: number, count: number, sampleRate: number): Promise<AudioBuffer> {
    let cache = this.mediaBuffers.get(media);
    if (!cache) this.mediaBuffers.set(media, (cache = new Map()));
    const key = `${startFrame}:${count}`;
    const existing = cache.get(key);
    if (existing) return existing;
    const pending = media
      .readFrames(startFrame, count)
      .then((channels) => {
        const buffer = this.context.createBuffer(channels.length, count, sampleRate);
        channels.forEach((samples, channel) => buffer.copyToChannel(samples as Float32Array<ArrayBuffer>, channel));
        return buffer;
      })
      .catch((error: unknown) => {
        cache!.delete(key);
        throw error;
      });
    cache.set(key, pending);
    if (cache.size > 8) cache.delete(cache.keys().next().value!);
    return pending;
  }

  private connectClipSource(
    source: AudioBufferSourceNode,
    destination: AudioNode,
    clip: AudioClip,
    when: number,
    offset: number,
    length: number,
    /** A source that takes over from a faded one: fades in from `when`, and out before `end` so a clip trimmed at the playhead does not stop hard. */
    fadeIn: { end: number | null; ramp?: { from: number; until: number } } | false = false,
  ): { setAutomation(automation: AudioClipGainAutomation | undefined): void; stop(): void; dispose(): void } {
    let output: AudioNode = source;
    let envelopeGain: GainNode | undefined;
    if (clip.envelope) {
      envelopeGain = this.context.createGain();
      envelopeGain.gain.value = clipGainAt(clip.envelope, clip.duration, offset);
      scheduleClipEnvelope(envelopeGain.gain, clip.envelope, clip.duration, { when, offset, length });
      output = source.connect(envelopeGain);
    }
    const cancellation = this.context.createGain();
    const lane = new VoiceGain(cancellation.gain, when);
    if (fadeIn) {
      // Silent until the fade begins: the source may start a sample before the first gain event takes hold, and the default gain of 1 would let that sample through.
      const from = fadeIn.ramp?.from ?? 0;
      lane.setInitialValue(from);
      lane.setValueAtTime(from, when);
      // Too short to fade both ways: the source it replaces is still fading out, which covers it.
      if (fadeIn.ramp) lane.linearRampToValueAtTime(1, fadeIn.ramp.until);
      else if (fadeIn.end === null) lane.linearRampToValueAtTime(1, when + fadeSeconds);
      else if (fadeIn.end - when >= 2 * fadeSeconds) {
        lane.linearRampToValueAtTime(1, when + fadeSeconds);
        lane.setValueAtTime(1, fadeIn.end - fadeSeconds);
        lane.linearRampToValueAtTime(0, fadeIn.end);
      }
    }
    output.connect(cancellation).connect(destination);
    let timeMap: ReturnType<typeof audioClipTimeMap> | undefined;
    let gain: GainNode | undefined;
    let binding: AutomationBinding | undefined;
    const setAutomation = (automation: AudioClipGainAutomation | undefined) => {
      if (!automation) {
        binding?.dispose();
        binding = undefined;
        gain?.gain.setValueAtTime(1, this.context.currentTime);
        return;
      }
      if (!(length > 0)) return;
      // A looped clip reads the curve at its place in the recording, so the curve repeats with the loop.
      let points: readonly AutomationPoint[];
      if (clip.loop) points = loopedGainPoints(clip as AudioClip & { loop: SecondsRange }, automation);
      else points = (timeMap ??= audioClipTimeMap(clip)).projectGain(automation.points, automation.sourceStart);
      if (binding) {
        binding.curve.value = points;
        return;
      }
      if (!gain) {
        gain = this.context.createGain();
        output.disconnect(cancellation);
        output.connect(gain).connect(cancellation);
      }
      binding = new AutomationBinding(this.context, new AutomationCurve(points), audioParamTarget(gain.gain));
      const elapsed = Math.max(0, this.context.currentTime - when);
      const to = offset + length;
      binding.start({ when, from: Math.min(to, offset + elapsed), to });
    };
    return {
      setAutomation,
      stop: () => {
        const now = this.context.currentTime;
        if (when > (this.cutAt === undefined ? now : Math.max(this.cutAt, now + minLead))) return source.stop(now);
        this.leave((at) => {
          source.stop(lane.fadeOut(at, fadeSeconds));
          for (const voice of this.fading) if (voice.lane.end <= this.context.currentTime) this.fading.delete(voice);
          this.fading.add({ lane, source });
        });
      },
      dispose() {
        binding?.dispose();
        envelopeGain?.disconnect();
        gain?.disconnect();
        cancellation.disconnect();
      },
    };
  }

  scheduleMediaAudio(
    clip: AudioClip & { media: AudioMedia; startFrame: number; frameCount: number },
    index: number,
    destination: AudioNode,
    when: number,
    offset: number,
    stopAt: number | null = null,
  ): AudioHandle {
    let cancelled = false;
    let stopTime = stopAt;
    let naturalEnd = 0;
    let ended = false;
    let source: AudioBufferSourceNode | undefined;
    let stage: ReturnType<ClipScheduler["connectClipSource"]> | undefined;
    let automation = clip.gainAutomation;
    const listeners = new Set<() => void>();
    const releaseOwnership = () => {
      for (const listener of listeners) listener();
      listeners.clear();
    };
    const end = () => {
      if (ended) return;
      ended = true;
      source?.disconnect();
      stage?.dispose();
      releaseOwnership();
    };
    const loading = this.loadMediaBuffer(clip, index)
      .then((buffer) => {
        if (cancelled) return end();
        this.recovered(clip);
        source = this.context.createBufferSource();
        source.buffer = buffer;
        source.onended = end;
        const { start, offset: adjustedOffset, fadeIn } = this.join(when, offset, clip.id);
        const length = buffer.duration - adjustedOffset;
        if (length <= 0 || (stopTime !== null && stopTime <= start)) return end();
        stage = this.connectClipSource(source, destination, clip, start, index * audioChunkSeconds + adjustedOffset, length, fadeIn && { end: null });
        stage.setAutomation(automation);
        source.start(start, adjustedOffset, length);
        naturalEnd = start + length;
        if (stopTime !== null && stopTime < naturalEnd) source.stop(stopTime);
      })
      .catch((error: unknown) => {
        if (!cancelled) this.mediaError(clip, error);
        end();
      });
    this.loading.add(loading);
    void loading.finally(() => this.loading.delete(loading));
    return {
      clipId: clip.id,
      setGainAutomation: (next) => {
        automation = next;
        stage?.setAutomation(next);
      },
      cancel: () => {
        if (cancelled || ended) return;
        cancelled = true;
        releaseOwnership();
        if (stage) stage.stop();
        else end();
      },
      setStop: (time) => {
        stopTime = time;
        if (!source || !naturalEnd || cancelled || ended) return;
        source.stop(Math.max(this.context.currentTime, Math.min(time ?? naturalEnd, naturalEnd)));
      },
      onEnded: (listener) => {
        if (ended || cancelled) listener();
        else listeners.add(listener);
      },
    };
  }

  /**
   * A looped clip from `offset` seconds into it to its end, as one source that loops natively. A file-backed clip reads only the frames from
   * its entry point to the loop end, once, and loops that buffer.
   */
  scheduleLoopedAudio(
    clip: AudioClip & { loop: SecondsRange },
    destination: AudioNode,
    when: number,
    offset: number,
    stopAt: number | null = null,
  ): AudioHandle {
    const rate = clip.sampleRate;
    const plan = audioLoopFrames(clip);
    const bufferStart = clip.media ? Math.min(plan.entry, plan.loopStart) : 0;
    let cancelled = false;
    let stopTime = stopAt;
    let naturalEnd = 0;
    let ended = false;
    let source: AudioBufferSourceNode | undefined;
    let stage: ReturnType<ClipScheduler["connectClipSource"]> | undefined;
    let automation = clip.gainAutomation;
    const listeners = new Set<() => void>();
    const releaseOwnership = () => {
      for (const listener of listeners) listener();
      listeners.clear();
    };
    const end = () => {
      if (ended) return;
      ended = true;
      source?.disconnect();
      stage?.dispose();
      releaseOwnership();
    };
    const loading = (
      clip.media
        ? this.loadMediaRange(clip.media, bufferStart, plan.loopEnd - bufferStart, rate)
        : Promise.resolve(this.bufferFor(audioRecording(clip).source as Pick<PcmAudioClip, "channels" | "sampleRate">))
    )
      .then((buffer) => {
        if (cancelled) return end();
        this.recovered(clip);
        const { start, offset: localOffset, fadeIn } = this.join(when, offset, clip.id);
        const length = clip.duration - localOffset;
        if (length <= 0 || (stopTime !== null && stopTime <= start)) return end();
        source = this.context.createBufferSource();
        source.buffer = buffer;
        source.loop = true;
        source.loopStart = (plan.loopStart - bufferStart) / rate;
        source.loopEnd = (plan.loopEnd - bufferStart) / rate;
        source.onended = end;
        stage = this.connectClipSource(source, destination, clip, start, localOffset, length, fadeIn && { end: null });
        stage.setAutomation(automation);
        source.start(start, (audioLoopSourceFrame(plan, Math.round(localOffset * rate)) - bufferStart) / rate, length);
        naturalEnd = start + length;
        if (stopTime !== null && stopTime < naturalEnd) source.stop(stopTime);
      })
      .catch((error: unknown) => {
        if (!cancelled) this.mediaError(clip, error);
        end();
      });
    this.loading.add(loading);
    void loading.finally(() => this.loading.delete(loading));
    return {
      clipId: clip.id,
      setGainAutomation: (next) => {
        automation = next;
        stage?.setAutomation(next);
      },
      cancel: () => {
        if (cancelled || ended) return;
        cancelled = true;
        releaseOwnership();
        if (stage) stage.stop();
        else end();
      },
      setStop: (time) => {
        stopTime = time;
        if (!source || !naturalEnd || cancelled || ended) return;
        source.stop(Math.max(this.context.currentTime, Math.min(time ?? naturalEnd, naturalEnd)));
      },
      onEnded: (listener) => {
        if (ended || cancelled) listener();
        else listeners.add(listener);
      },
    };
  }

  bufferFor(clip: Pick<PcmAudioClip, "channels" | "sampleRate">): AudioBuffer {
    let buffer = this.audioBuffers.get(clip.channels);
    if (!buffer) {
      buffer = this.context.createBuffer(clip.channels.length, clip.channels[0].length, clip.sampleRate);
      clip.channels.forEach((samples, index) => buffer!.getChannelData(index).set(samples));
      this.audioBuffers.set(clip.channels, buffer);
    }
    return buffer;
  }

  /** A looped clip's Session audio: its whole recording at the clip's gain and gain automation (read at recording seconds). Fades follow the Arrangement only. */
  sessionLoopBufferFor(clip: PcmAudioClip): AudioBuffer {
    const whole = audioRecording(clip).source as Pick<PcmAudioClip, "channels" | "sampleRate">;
    const gain = clip.envelope?.gain ?? 1;
    const automation = clip.gainAutomation;
    if (gain === 1 && !automation) return this.bufferFor(whole);
    const curve = automation && new AutomationCurve(automation.points);
    const shift = automation ? automation.sourceStart - clip.sourceOffset : 0;
    let buffer = this.sessionAudioBuffers.get(clip);
    if (!buffer) {
      buffer = this.context.createBuffer(whole.channels.length, whole.channels[0].length, whole.sampleRate);
      whole.channels.forEach((samples, index) => {
        const out = buffer!.getChannelData(index);
        for (let frame = 0; frame < out.length; frame++) out[frame] = samples[frame] * gain * (curve?.valueAt(frame / whole.sampleRate + shift) ?? 1);
      });
      this.sessionAudioBuffers.set(clip, buffer);
    }
    return buffer;
  }

  /** A warped clip's Session audio: its window at the clip's gain and gain automation (read at recording seconds). Fades follow the Arrangement only. */
  sessionWarpedBufferFor(clip: PcmAudioClip): AudioBuffer {
    const gain = clip.envelope?.gain ?? 1;
    const automation = clip.gainAutomation;
    if (gain === 1 && !automation) return this.bufferFor(clip);
    const curve = automation && new AutomationCurve(automation.points);
    let buffer = this.sessionAudioBuffers.get(clip);
    if (!buffer) {
      buffer = this.context.createBuffer(clip.channels.length, clip.channels[0].length, clip.sampleRate);
      clip.channels.forEach((samples, index) => {
        const out = buffer!.getChannelData(index);
        for (let frame = 0; frame < out.length; frame++)
          out[frame] = samples[frame] * gain * (curve?.valueAt(frame / clip.sampleRate + automation!.sourceStart) ?? 1);
      });
      this.sessionAudioBuffers.set(clip, buffer);
    }
    return buffer;
  }

  sessionBufferFor(clip: PcmAudioClip): AudioBuffer {
    const { envelope, gainAutomation } = clip;
    if (!envelope && !gainAutomation) return this.bufferFor(clip);
    let buffer = this.sessionAudioBuffers.get(clip);
    if (!buffer) {
      buffer = this.context.createBuffer(clip.channels.length, clip.channels[0].length, clip.sampleRate);
      const output = clip.channels.map((_, index) => buffer!.getChannelData(index));
      const curve = gainAutomation && new AutomationCurve(audioClipTimeMap(clip).projectGain(gainAutomation.points, gainAutomation.sourceStart));
      for (let frame = 0; frame < buffer.length; frame++) {
        const time = frame / clip.sampleRate;
        const gain = (envelope ? clipGainAt(envelope, clip.duration, time) : 1) * (curve?.valueAt(time) ?? 1);
        for (let channel = 0; channel < output.length; channel++) output[channel][frame] = clip.channels[channel][frame] * gain;
      }
      this.sessionAudioBuffers.set(clip, buffer);
    }
    return buffer;
  }

  scheduleAudio(clip: PcmAudioClip, destination: AudioNode, when: number, offset: number, stopAt: number | null = null): AudioHandle {
    const source = this.context.createBufferSource();
    source.buffer = this.bufferFor(clip);
    const { start, offset: late, fadeIn, ramp } = this.join(when, offset, clip.id);
    const adjustedOffset = Math.min(clip.duration, late);
    const length = Math.max(0, clip.duration - adjustedOffset);
    const stage = this.connectClipSource(
      source,
      destination,
      clip,
      start,
      adjustedOffset,
      length,
      fadeIn && { end: this.activeCut() && this.endOf(clip, start, length, stopAt), ramp },
    );
    stage.setAutomation(clip.gainAutomation);
    let ended = false;
    const listeners = new Set<() => void>();
    const releaseOwnership = () => {
      for (const listener of listeners) listener();
      listeners.clear();
    };
    const end = () => {
      if (ended) return;
      ended = true;
      source.onended = null;
      source.disconnect();
      stage.dispose();
      releaseOwnership();
    };
    source.onended = end;
    source.start(start, adjustedOffset, length);
    const naturalEnd = start + length;
    if (stopAt !== null && stopAt < naturalEnd) source.stop(Math.max(start, stopAt));
    let cancelled = false;
    return {
      clipId: clip.id,
      setGainAutomation: (automation) => stage.setAutomation(automation),
      cancel: () => {
        if (ended || cancelled) return;
        cancelled = true;
        releaseOwnership();
        stage.stop();
      },
      setStop: (time) => {
        if (ended || cancelled) return;
        source.stop(Math.max(this.context.currentTime, Math.min(time ?? naturalEnd, naturalEnd)));
      },
      onEnded: (listener) => {
        if (ended || cancelled) listener();
        else listeners.add(listener);
      },
    };
  }
}
