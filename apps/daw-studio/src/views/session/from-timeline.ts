import { sliceExpression, type NoteInit } from "@audiorective/midi";
import type { PCMData } from "@audiorective/core";
import { sessionFor, warpBeatToSource } from "@audiorective/daw/project";
import type { AudioClip, MidiClip, Project, ProjectClip, ProjectMidiEvent, ProjectTrack, SessionScene } from "@audiorective/daw/project";
import { renderMixRange, Workspace } from "@audiorective/daw/runtime";
import type { App } from "../../app";
import { t, translate } from "../../i18n";
import { windowSeconds } from "../../clip-units";
import { clipSpanBeats } from "../../layout";
import { loopRegionExt } from "../arrange/loop-region";

/**
 * Timeline to Session: a stretch of the song becomes one scene. Every slot lasts exactly the stretch, so the tracks of a scene stay together however
 * long it loops. The timeline is only read.
 */
export interface TimelineSpan {
  name: string;
  startBeat: number;
  endBeat: number;
}

/** What the song offers to turn into scenes. An empty list means there is nothing of that kind. */
export interface TimelineSpans {
  /** One per marker, to the next marker; the part before the first one too when it has clips. */
  sections: TimelineSpan[];
  /** The loop range of the ruler. */
  loop: TimelineSpan[];
  /** The song cut every `BLOCK_BARS` bars. */
  blocks: TimelineSpan[];
  song: TimelineSpan[];
}

export const BLOCK_BARS = 8;
const EPS = 1e-6;
/** Beats (half a millisecond at 120 BPM): a clip that reaches into a span by less was rounded to whole frames, and does not sound there. */
const FRAMES = 1e-3;
/** Markers are seconds: after a tempo change they can miss their bar line by a rounding error. */
const NEAR_BAR = 0.01;

const playable = (project: Project) => project.tracks.filter((track) => track.kind !== "bus");

/** The timeline clips of `track` that sound in the span. */
function clipsIn(project: Project, track: ProjectTrack, { startBeat, endBeat }: TimelineSpan): ProjectClip[] {
  return track.clips.filter((clip) => {
    const { start, end } = clipSpanBeats(project, clip);
    return end - start > EPS && end > startBeat + FRAMES && start < endBeat - FRAMES;
  });
}

export function timelineSpans(project: Project): TimelineSpans {
  const meter = project.meterMap;
  const ends = playable(project).flatMap((track) => track.clips.map((clip) => clipSpanBeats(project, clip).end));
  const end = ends.length ? meter.ceilToBar(Math.max(0, Math.max(...ends) - FRAMES)) : 0;
  const full = (spans: TimelineSpan[]) =>
    spans.filter((span) => span.endBeat > span.startBeat + EPS && playable(project).some((track) => clipsIn(project, track, span).length));

  const onBar = (beat: number) => {
    const { bar, beatInBar } = meter.beatToBar(beat);
    const line = meter.barToBeat(beatInBar > meter.barBeatsAt(beat) / 2 ? bar + 1 : bar);
    return Math.abs(line - beat) < NEAR_BAR ? line : beat;
  };
  const starts = project.markers
    .map(({ name, time }) => ({ name, beat: onBar(project.tempoMap.secondsToBeat(time)) }))
    .filter(({ beat }) => beat < end - EPS);
  if (starts.length && starts[0]!.beat > EPS) starts.unshift({ name: t("arrange.toSession.start"), beat: 0 });
  const sections = starts.map(({ name, beat }, i) => ({ name, startBeat: beat, endBeat: starts[i + 1]?.beat ?? end }));

  const blocks: TimelineSpan[] = [];
  for (let bar = 1; meter.barToBeat(bar) < end - EPS; bar += BLOCK_BARS) {
    const span = { name: "", startBeat: meter.barToBeat(bar), endBeat: Math.min(meter.barToBeat(bar + BLOCK_BARS), end) };
    blocks.push({ ...span, name: barsLabel(project, span) });
  }
  const region = project.extension(loopRegionExt).value;
  const loop = region ? [{ name: "", startBeat: region.startBeat, endBeat: region.endBeat }] : [];
  return {
    sections: full(sections),
    loop: full(loop.map((span) => ({ ...span, name: barsLabel(project, span) }))),
    blocks: full(blocks),
    song: full([{ name: project.title, startBeat: 0, endBeat: end }]),
  };
}

/** The name of a silent slot, in whichever language it was made. */
export const isRest = (name: string | undefined) =>
  !!name && (["zh-Hant", "en"] as const).some((lang) => name === translate(lang, "arrange.toSession.rest"));

/** "Bars 9–16", or one bar. */
export function barsLabel(project: Project, { startBeat, endBeat }: Pick<TimelineSpan, "startBeat" | "endBeat">): string {
  const from = project.meterMap.beatToBar(startBeat).bar;
  const to = project.meterMap.beatToBar(Math.max(startBeat, endBeat - EPS)).bar;
  return to > from ? t("arrange.toSession.bars", { from, to }) : t("arrange.toSession.bar", { bar: from });
}

// ---------------------------------------------------------------- what a slot needs

/** Whether the scene's audio has to follow the beat: the song's tempo moves, or the clip already does. */
const followsBeat = (project: Project, clip: AudioClip) => !!clip.warp || project.tempoMap.changes.length > 0;

/** Whether a slot can hold the recording itself: one clip fills the span, and the Session plays everything it has there. */
function keepsRecording(project: Project, clip: AudioClip, span: TimelineSpan): boolean {
  const map = project.tempoMap;
  const frame = 1 / clip.sampleRate;
  const at = clipSpanBeats(project, clip);
  const [from, to] = [map.beatToSeconds(at.start), map.beatToSeconds(at.end)];
  const [start, end] = [map.beatToSeconds(span.startBeat), map.beatToSeconds(span.endBeat)];
  if (clip.loop || from > start + frame || to < end - frame) return false;
  const { fadeIn = 0, fadeOut = 0 } = clip.envelope ?? {};
  // The Session plays a clip that follows the beat at one speed and without fades.
  if (followsBeat(project, clip)) return !fadeIn && !fadeOut && steady(clip, span) && !clip.stretch?.anchors?.length;
  // Trimming takes a fade off the moved edge, so a fade that reaches into the span from outside has to be rendered.
  const cutsFadeIn = from < start - frame && from + fadeIn > start + frame;
  const cutsFadeOut = to > end + frame && to - fadeOut < end - frame;
  const outlasts = (fadeIn > 0 && from + fadeIn > end + frame) || (fadeOut > 0 && to - fadeOut < start - frame);
  return !cutsFadeIn && !cutsFadeOut && !outlasts;
}

/** Whether a warped clip runs through its recording at one speed inside the span (within a millisecond). */
function steady(clip: AudioClip, { startBeat, endBeat }: TimelineSpan): boolean {
  const { warp } = clip;
  if (!warp) return true;
  const from = warpBeatToSource(warp, startBeat);
  const rate = (warpBeatToSource(warp, endBeat) - from) / (endBeat - startBeat);
  return warp.markers.every(
    ({ source, beat }) => beat <= startBeat || beat >= endBeat || Math.abs(source - (from + (beat - startBeat) * rate)) < 0.001,
  );
}

type AudioPart = { kind: "keep"; clip: AudioClip } | { kind: "mix"; clips: AudioClip[]; audio?: PCMData };

/**
 * Renders the clips of the parts that no slot can hold as they are: gain, fades, loops, warp and the rests between them, before the track's own
 * effects, volume and pan, which the slot plays through again. It works on a copy of the song in a silent Workspace.
 */
async function mixDown(app: App, jobs: { trackId: string; span: TimelineSpan; part: Extract<AudioPart, { kind: "mix" }> }[]): Promise<void> {
  const copy = app.project.snapshot();
  // One clean track for the clips. Before inserts, which get a mono clip at its own level, the mono clips have one of their own: a strip plays them 3 dB down.
  const clean = new Map<string, { mono: string; stereo: string }>();
  for (const { trackId } of jobs) {
    if (clean.has(trackId)) continue;
    const { clips, effects, devices } = copy.tracks.find(({ id }) => id === trackId)!;
    const stereo = copy.addTrack("stereo", "audio").id;
    const lanes = { mono: effects.length + devices.length ? copy.addTrack("mono", "audio").id : stereo, stereo };
    clean.set(trackId, lanes);
    for (const clip of clips) copy.moveClip(clip.id, channelsOf(clip as AudioClip) === 1 ? lanes.mono : lanes.stereo, clip.time);
  }
  const wanted = new Set([...clean.values()].flatMap(({ mono, stereo }) => [mono, stereo]));
  for (const { id } of copy.tracks) if (!wanted.has(id)) copy.removeTrack(id);
  const ws = await Workspace.create(app.ctx, copy, { ownsProject: true });
  const render = async (trackId: string, { startBeat, endBeat }: TimelineSpan) => {
    const mix = await renderMixRange(ws, {
      expectedVersion: copy.cells.version.value,
      range: { startBeat, endBeat },
      trackIds: [trackId],
      includeMaster: false,
    });
    if (mix.status !== "rendered") throw new Error(mix.reason);
    return mix.audio;
  };
  try {
    for (const { trackId, span, part } of jobs) {
      const { mono, stereo } = clean.get(trackId)!;
      const monos = part.clips.filter((clip) => channelsOf(clip) === 1).length;
      if (monos === part.clips.length) {
        const { sampleRate, channels } = await render(mono, span);
        part.audio = { sampleRate, channels: [unpanned(channels[0]!)] };
        continue;
      }
      part.audio = await render(stereo, span);
      if (!monos || mono === stereo) continue;
      const add = (await render(mono, span)).channels.map(unpanned);
      part.audio = { ...part.audio, channels: part.audio.channels.map((side, at) => side.map((sample, i) => sample + add[at]![i]!)) };
    }
  } finally {
    ws.dispose();
  }
}

const channelsOf = (clip: AudioClip) => clip.media?.channelCount ?? clip.channels!.length;

/** One side of a mono clip rendered through a centred strip, at the level it had before: the strip pans mono at equal power, 3 dB down on each side. */
const unpanned = (side: Float32Array) => side.map((sample) => sample * Math.SQRT2);

// ---------------------------------------------------------------- MIDI

/** The notes a clip sounds, in its own units from its start: loop passes written out, notes cut where the clip cuts them. */
function soundingNotes(clip: MidiClip): NoteInit[] {
  const { loop, duration, sourceOffset } = clip;
  const out: NoteInit[] = [];
  let entering = !loop || sourceOffset < loop.endBeat;
  let from = entering ? sourceOffset : loop!.startBeat;
  for (let local = 0; local < duration - EPS; ) {
    const to = Math.min(loop?.endBeat ?? Infinity, from + duration - local);
    for (const { id: _, expression, ...note } of clip.midi.notes.value) {
      // A note held over the clip's start sounds from there; one held over a loop's start does not start again.
      if (note.start >= to - EPS || (!entering && note.start < from - EPS)) continue;
      const start = Math.max(note.start, from);
      const length = Math.min(note.start + note.duration, to) - start;
      if (length < EPS) continue;
      const kept = sliceExpression(expression, start - note.start, length);
      out.push({ ...note, ...(kept ? { expression: kept } : {}), start: local + start - from, duration: length });
    }
    local += to - from;
    from = loop?.startBeat ?? to;
    entering = false;
  }
  return out;
}

const isNote = (data: Uint8Array) => (data[0]! & 0xf0) === 0x80 || (data[0]! & 0xf0) === 0x90;

/** Notes and controllers of the clips in the span, in beats from its start. Call inside `project.edit`: it cuts throwaway copies of the clips. */
function midiIn(project: Project, clips: readonly MidiClip[], span: TimelineSpan) {
  const map = project.tempoMap;
  const notes: NoteInit[] = [];
  const events: ProjectMidiEvent[] = [];
  for (const source of clips) {
    const seconds = source.timeBase === "seconds";
    const edge = (beat: number) => (seconds ? map.beatToSeconds(beat) : beat);
    const copy = project.duplicateClip(source.id, source.time);
    const cut = project.resizeClip(copy.id, {
      start: Math.max(source.time, edge(span.startBeat)),
      end: Math.min(source.time + source.duration, edge(span.endBeat)),
    }) as MidiClip;
    const at = (local: number) => Math.max(0, (seconds ? map.secondsToBeat(cut.time + local) : cut.time + local) - span.startBeat);
    for (const { expression, ...note } of soundingNotes(cut)) {
      const start = at(note.start);
      const duration = at(note.start + note.duration) - start;
      const scale = duration / note.duration;
      const curve = (points: readonly { time: number; value: number }[] | undefined) =>
        points?.map((p) => ({ time: p.time * scale, value: p.value }));
      notes.push({
        ...note,
        ...(expression && {
          expression: scale === 1 ? expression : { pitch: curve(expression.pitch), gain: curve(expression.gain), timbre: curve(expression.timbre) },
        }),
        start,
        duration,
      });
    }
    // Controllers carry the state they have at the cut: a pedal held into the span is down at its start.
    for (const { beat, data } of cut.playbackEvents()) if (!isNote(data)) events.push({ time: at(beat), data });
    project.removeClip(cut.id);
  }
  return { notes, events: events.sort((a, b) => a.time - b.time) };
}

// ---------------------------------------------------------------- the edit

export type ToSessionResult =
  | { status: "done"; scenes: SessionScene[]; /** What does not come along, as sentences for the person. */ notes: string[] }
  | { status: "empty" | "pending" | "changed" };

/**
 * Adds one scene per span after the scenes there are, in one Undo step by `author`. Each track that has clips in the song gets a slot in every scene:
 * its MIDI merged into one clip, its recording as it is or, where one clip cannot say it, a render of its clips. A track that rests gets a silent clip,
 * because an empty slot would let the timeline through.
 */
export async function timelineToScenes(app: App, spans: readonly TimelineSpan[], author = app.author): Promise<ToSessionResult> {
  const { project } = app;
  if (!spans.length) return { status: "empty" };
  const version = project.cells.version.value;
  const waiting = new Set(project.cells.pendingClipIds.value);
  const tracks = playable(project).filter((track) => track.clips.length);
  const parts = new Map<string, AudioPart>();
  const key = (trackId: string, i: number) => `${i} ${trackId}`;
  const jobs: Parameters<typeof mixDown>[1] = [];
  for (const [i, span] of spans.entries())
    for (const track of tracks) {
      const clips = clipsIn(project, track, span);
      if (clips.some(({ id }) => waiting.has(id))) return { status: "pending" };
      if (track.kind !== "audio" || !clips.length) continue;
      const audio = clips as AudioClip[];
      const part: AudioPart =
        audio.length === 1 && keepsRecording(project, audio[0]!, span) ? { kind: "keep", clip: audio[0]! } : { kind: "mix", clips: audio };
      parts.set(key(track.id, i), part);
      if (part.kind === "mix") jobs.push({ trackId: track.id, span, part });
    }
  if (jobs.length) await mixDown(app, jobs);
  if (app.project !== project || project.cells.version.value !== version) return { status: "changed" };

  const session = sessionFor(project);
  const map = project.tempoMap;
  const scenes: SessionScene[] = [];
  project.edit(
    t("arrange.toSession.undo", { n: spans.length }),
    () => {
      for (const [i, span] of spans.entries()) {
        const scene = session.addScene({ name: span.name });
        scenes.push(scene);
        const beats = span.endBeat - span.startBeat;
        const seconds = map.beatToSeconds(span.endBeat) - map.beatToSeconds(span.startBeat);
        for (const track of tracks) {
          const slot = { trackId: track.id, sceneId: scene.id };
          const clips = clipsIn(project, track, span);
          // One name for the slot when its clips share one; otherwise the grid shows the track's.
          const names = new Set(clips.map(({ id }) => project.clipName(id)));
          const name = clips.length ? (names.size === 1 ? [...names][0] : undefined) : t("arrange.toSession.rest");
          if (track.kind === "midi") {
            session.setMidiClip(slot, { ...midiIn(project, clips as MidiClip[], span), duration: beats }, { name });
            continue;
          }
          const part = parts.get(key(track.id, i));
          if (!part) session.setAudioClip(slot, silence(seconds), { name });
          else if (part.kind === "keep") {
            const { clip } = part;
            const inBeats = !!clip.warp;
            const [start, end] = inBeats ? [span.startBeat, span.endBeat] : [map.beatToSeconds(span.startBeat), map.beatToSeconds(span.endBeat)];
            const copy = project.duplicateClip(clip.id, clip.time);
            const cut = project.resizeClip(copy.id, { start: Math.max(start, clip.time), end: Math.min(end, clip.time + clip.duration) });
            // Moving an edge by a frame takes its fade off; keepsRecording let only fades through that sound whole or not at all.
            const { envelope } = clip;
            const frame = 1 / clip.sampleRate;
            if (envelope && !inBeats) {
              const fadeIn = clip.time > start - frame ? Math.min(envelope.fadeIn, cut.duration) : 0;
              const fadeOut = clip.time + clip.duration < end + frame ? Math.min(envelope.fadeOut, cut.duration - fadeIn) : 0;
              project.setAudioClipEnvelope(copy.id, { gain: envelope.gain, fadeIn, fadeOut });
            }
            if (followsBeat(project, clip)) {
              const mode = clip.warp?.mode ?? "stretch";
              const warped = project.setClipWarp(copy.id, { mode });
              // The recording ends on a frame, not on the bar line: the markers make its window last the span exactly.
              project.setClipWarp(copy.id, { mode, markers: spanMarkers(span, warped.sourceOffset, windowSeconds(warped)) });
            }
            session.copyToSlot(copy.id, slot);
            project.removeClip(copy.id);
          } else if (!part.clips.some((clip) => followsBeat(project, clip))) session.setAudioClip(slot, part.audio!, { name });
          else {
            const { audio } = part;
            const markers = spanMarkers(span, 0, audio!.channels[0]!.length / audio!.sampleRate);
            const made = project.addAudioClip(track.id, audio!, span.startBeat, { name, warp: { mode: "stretch", markers } });
            session.copyToSlot(made.id, slot);
            project.removeClip(made.id);
          }
        }
      }
    },
    { author },
  );
  return { status: "done", scenes, notes: leftBehind(project, tracks, spans) };
}

const spanMarkers = ({ startBeat, endBeat }: TimelineSpan, from: number, seconds: number) => [
  { source: from, beat: startBeat },
  { source: from + seconds, beat: endBeat },
];

/** Silence of a length, at the lowest rate every browser takes. */
const silence = (seconds: number): PCMData => ({ sampleRate: 8000, channels: [new Float32Array(Math.max(1, Math.floor(seconds * 8000)))] });

/** What stays with the timeline, only where this song has it. */
function leftBehind(project: Project, tracks: readonly ProjectTrack[], spans: readonly TimelineSpan[]): string[] {
  const out: string[] = [];
  const automated = tracks.filter((track) => track.volumeAutomation.length || track.parameterAutomation.length || track.controllerLanes.length);
  if (automated.length)
    out.push(t("arrange.toSession.note.automation", { names: automated.map(({ name }) => name).join(t("arrange.toSession.comma")) }));
  const generated = playable(project).filter((track) => track.generator);
  if (generated.length)
    out.push(t("arrange.toSession.note.generator", { names: generated.map(({ name }) => name).join(t("arrange.toSession.comma")) }));
  const moves = project.tempoMap.changes;
  if (moves.some(({ beat }) => spans.some((span) => beat > span.startBeat + EPS && beat < span.endBeat - EPS)))
    out.push(t("arrange.toSession.note.tempoInside"));
  else if (moves.length) out.push(t("arrange.toSession.note.tempo"));
  return out;
}
