/**
 * The playback-only Project. A score with repeats sounds in a different order than it is written, and the daw
 * transport has no jumps, so Staffroom plays a second Project that holds the written one unrolled: the same tracks,
 * samplers, mixer and shared room (the effect bus and every part's send to it), the time signatures laid out along the playback order, and each part's notes (with their
 * curves and velocities) in the order they sound. Nothing is ever written back to the written Project.
 *
 * `refresh()` brings the mirror in step with the written Project and is cheap enough to call after every edit
 * (a few milliseconds for a couple of thousand notes). It changes only what differs, so a Workspace playing the
 * mirror hears an edit on its next pass and an untouched mixer is not rewritten.
 */
import { Project, type ProjectTrack, type TimeSignatureChange } from "@audiorective/daw/project";
import { DRUM_RING_SECONDS } from "../score/drums";
import { isKit } from "../score/instruments";
import { buildMeasureMapFor } from "../score/meter";
import { playbackOrder, unrollNotes } from "../score/repeats";
import { firstPlayedBeat, unrollPlan, type UnrollPlan } from "../score/unroll";
import { repeatsExt } from "./extensions";
import { readParts } from "./parts";

type WrittenClip = Extract<ProjectTrack["clips"][number], { kind: "midi" }>;
type NoteOut = Parameters<WrittenClip["midi"]["setNotes"]>[0][number];

export type PlaybackMirror = Readonly<{
  /** The Project to hand to a `Workspace` for playing. Same track and clip IDs as the written Project. */
  project: Project;
  /** The plan of the last refresh. */
  plan(): UnrollPlan;
  /** Bring the mirror in step with the written Project; returns the new plan. */
  refresh(): UnrollPlan;
  dispose(): void;
}>;

const midiClips = (track: ProjectTrack): WrittenClip[] => track.clips.filter((c): c is WrittenClip => c.kind === "midi");

export function createPlayback(written: Project): PlaybackMirror {
  const mirror = new Project({ title: "playback", bpm: written.tempoMap.initialBpm, signature: written.meterMap.initial });
  const lastSampler = new Map<string, ProjectTrack["sampler"]>();
  const lastNotes = new Map<string, string>();
  const lastBus = new Map<string, string>();
  let current!: UnrollPlan;

  /** The written piece's measures, from the Project's meter laid over its parts' length. */
  function measuresOf() {
    const clips = written.tracks.filter((t) => t.kind === "midi").flatMap(midiClips);
    const { initial, changes } = written.meterMap;
    return buildMeasureMapFor(initial, changes, clips.length ? Math.max(...clips.map((c) => c.duration)) : 0);
  }

  function refresh(): UnrollPlan {
    const tracks = written.tracks.filter((t) => t.kind === "midi");
    const map = measuresOf();
    const { order, problems } = playbackOrder(map.measures.length, written.extension(repeatsExt).value);
    const plan = unrollPlan(map, order, problems);

    // Tracks: the same IDs, the mixer copied where it differs, the sampler copied when it is a different one.
    const buses = written.tracks.filter((t) => t.kind === "bus");
    for (const t of mirror.tracks) if (!tracks.some((w) => w.id === t.id) && !buses.some((b) => b.id === t.id)) mirror.removeTrack(t.id);
    for (const w of tracks) {
      let m = mirror.tracks.find((t) => t.id === w.id);
      if (!m) m = mirror.addTrack(w.name, "midi", { id: w.id });
      if (m.volume !== w.volume) mirror.setTrackVolume(w.id, w.volume);
      if (m.pan !== w.pan) mirror.setTrackPan(w.id, w.pan);
      if (m.muted !== w.muted) mirror.setTrackMuted(w.id, w.muted);
      if (m.solo !== w.solo) mirror.setTrackSolo(w.id, w.solo);
      if (lastSampler.get(w.id) !== w.sampler) {
        mirror.setTrackSampler(w.id, w.sampler);
        lastSampler.set(w.id, w.sampler);
      }
    }
    // Buses (the room): the same IDs, role and inserts. Then each part's sends, now that their buses exist.
    for (const b of buses) {
      let m = mirror.tracks.find((t) => t.id === b.id);
      if (!m) m = mirror.addTrack(b.name, "bus", { id: b.id, ...(b.busRole ? { busRole: b.busRole } : {}) });
      if (m.volume !== b.volume) mirror.setTrackVolume(b.id, b.volume);
      if (lastBus.get(b.id) !== JSON.stringify(b.effects)) {
        mirror.setTrackEffects(b.id, b.effects);
        lastBus.set(b.id, JSON.stringify(b.effects));
      }
    }
    for (const w of tracks) {
      const m = mirror.tracks.find((t) => t.id === w.id)!;
      const sameRoute =
        m.routing.outputBusId === w.routing.outputBusId &&
        m.routing.sends.length === w.routing.sends.length &&
        m.routing.sends.every((s, i) => s.busId === w.routing.sends[i].busId);
      if (!sameRoute) mirror.setTrackRouting(w.id, w.routing);
      else for (const [i, s] of w.routing.sends.entries()) if (m.routing.sends[i].gain !== s.gain) mirror.setTrackSendGain(w.id, s.busId, s.gain);
    }
    if (mirror.masterVolume !== written.masterVolume) mirror.setMasterVolume(written.masterVolume);

    // Time: the written signatures, or those along the playback order; tempo changes land where they first sound.
    const meter: TimeSignatureChange[] = plan.straight
      ? [{ beat: 0, numerator: written.meterMap.initial[0], denominator: written.meterMap.initial[1] }, ...written.meterMap.changes]
      : [{ beat: 0, numerator: plan.initial[0], denominator: plan.initial[1] }, ...plan.changes];
    mirror.setTimeSignatureChanges(meter);
    const tempo = written.tempoMap.changes.flatMap((c) => {
      const beat = plan.straight ? c.beat : firstPlayedBeat(plan, c.beat);
      return beat === null || beat <= 0 ? [] : [{ beat, bpm: c.bpm }];
    });
    mirror.setTempoChanges([{ beat: 0, bpm: written.tempoMap.initialBpm }, ...tempo]);

    // A drum hit rings by itself (the written length does not shorten it), so a drum part plays every hit at least a ring long.
    const kitClips = new Set(readParts(written).flatMap((p) => (isKit(p.instrument) ? [p.clipId] : [])));
    const ringBeats = (DRUM_RING_SECONDS * Math.max(written.tempoMap.initialBpm, ...written.tempoMap.changes.map((c) => c.bpm))) / 60;

    // Parts: the notes in playback order. A note that plays again gets a new ID for each pass after the first.
    for (const w of tracks) {
      for (const clip of midiClips(w)) {
        const passes = new Map<string, number>();
        // A note that starts past the last measure never sounds when repeats are unrolled (it belongs to no measure).
        const end = plan.starts.length ? plan.starts[plan.starts.length - 1] + plan.lastBeats : 0;
        const notes: NoteOut[] = (
          plan.straight
            ? clip.midi.notes.value.map((n) => ({ ...n }))
            : unrollNotes(
                clip.midi.notes.value.filter((n) => n.start < end - 1e-9),
                plan.order,
                plan.lastBeats,
                plan.starts,
              ).map((n) => {
                const pass = (passes.get(n.id) ?? 0) + 1;
                passes.set(n.id, pass);
                return pass > 1 ? { ...n, id: `${n.id}~${pass}` } : { ...n };
              })
        ).map((n) => (kitClips.has(clip.id) && n.duration < ringBeats ? { ...n, duration: ringBeats } : n));
        const key = JSON.stringify(notes);
        let m = mirror.tracks.find((t) => t.id === w.id)!.clips.find((c) => c.id === clip.id);
        if (!m) m = mirror.addMidiClip(w.id, { duration: plan.totalBeats, notes }, 0, { id: clip.id, name: "playback" });
        else if (m.kind === "midi" && lastNotes.get(clip.id) !== key) {
          if (plan.totalBeats > m.duration) mirror.resizeClip(clip.id, { end: plan.totalBeats });
          m.midi.setNotes(notes);
          if (plan.totalBeats < m.duration) mirror.resizeClip(clip.id, { end: plan.totalBeats });
        } else if (m.duration !== plan.totalBeats) mirror.resizeClip(clip.id, { end: plan.totalBeats });
        lastNotes.set(clip.id, key);
      }
    }
    return (current = plan);
  }

  current = refresh();
  return { project: mirror, plan: () => current, refresh, dispose: () => mirror.dispose() };
}
