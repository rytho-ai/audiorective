import { describe, expect, it } from "vitest";
import { Project } from "@audiorective/daw/project";
import { createPlayback, repeatsExt, type MidiProjectClip } from "../src/binding";
import { createScore } from "../src/templates";
import type { RepeatMarks } from "../src/score/repeats";
import { writtenAt } from "../src/score/unroll";

/** A 4/4 piece of `bars` bars, one part, a quarter note on each beat with the bar number as its pitch (so bars are told apart). */
function piece(bars: number, marks: RepeatMarks = {}, extra: (project: Project, clip: MidiProjectClip) => void = () => {}) {
  const project = new Project({ title: "t", bpm: 120, signature: [4, 4] });
  const track = project.addTrack("Piano", "midi", { volume: 0.7 });
  const notes = Array.from({ length: bars * 4 }, (_, i) => ({
    pitch: 40 + (Math.floor(i / 4) % 80),
    velocity: 0.6 + (i % 4) * 0.05,
    start: i,
    duration: 1,
  }));
  project.addMidiClip(track.id, { duration: bars * 4, notes }, 0);
  const clip = project.tracks[0].clips[0] as MidiProjectClip;
  project.extension(repeatsExt).set(marks);
  extra(project, clip);
  return { project, clip, track };
}
const clipOf = (p: Project) => p.tracks[0].clips[0] as MidiProjectClip;
const bar = (p: Project, from: number, to: number) =>
  clipOf(p)
    .midi.notes.value.filter((n) => n.start >= from * 4 - 1e-9 && n.start < to * 4 - 1e-9)
    .map((n) => n.pitch - 40);
/** The pitches (bar numbers from 0) in the order the playback Project plays them, one per bar. */
const barsPlayed = (p: Project) => [
  ...new Set(
    clipOf(p)
      .midi.notes.value.slice()
      .sort((a, b) => a.start - b.start)
      .map((n) => n.pitch - 40 + 1),
  ),
];
const barSequence = (p: Project) =>
  clipOf(p)
    .midi.notes.value.slice()
    .sort((a, b) => a.start - b.start)
    .filter((_, i) => i % 4 === 0)
    .map((n) => n.pitch - 40 + 1);

describe("the playback Project", () => {
  it("without repeat marks holds the written notes, tempo and meter unchanged", () => {
    const { project } = piece(4);
    const mirror = createPlayback(project);
    const a = clipOf(project).midi.notes.value;
    const b = clipOf(mirror.project).midi.notes.value;
    expect(b).toEqual(a);
    expect(clipOf(mirror.project).duration).toBe(16);
    expect(mirror.project.tempoMap.initialBpm).toBe(120);
    expect(mirror.project.meterMap.initial).toEqual([4, 4]);
    expect(mirror.plan().straight).toBe(true);
    expect(mirror.plan().totalBeats).toBe(16);
    expect(mirror.project.tracks[0].id).toBe(project.tracks[0].id);
    expect(clipOf(mirror.project).id).toBe(clipOf(project).id);
  });

  it("a simple repeat plays bars 1-2 again: 6 bars", () => {
    const { project } = piece(4, { 0: { startRepeat: true }, 1: { endRepeat: { times: 2 } } });
    const mirror = createPlayback(project);
    expect(barSequence(mirror.project)).toEqual([1, 2, 1, 2, 3, 4]);
    expect(clipOf(mirror.project).duration).toBe(24);
    expect(mirror.plan().totalBeats).toBe(24);
    expect(mirror.plan().order).toEqual([0, 1, 0, 1, 2, 3]);
    // The second pass of bar 1 starts at beat 8 and carries the same velocities as the first.
    const notes = clipOf(mirror.project).midi.notes.value;
    const first = notes.filter((n) => n.start < 4).map((n) => n.velocity);
    const again = notes.filter((n) => n.start >= 8 && n.start < 12).map((n) => n.velocity);
    expect(again).toEqual(first);
    expect(new Set(notes.map((n) => n.id)).size).toBe(notes.length); // every note of every pass has its own ID
  });

  it("first and second endings: the first ending is skipped the second time", () => {
    const { project } = piece(8, { 0: { startRepeat: true }, 2: { endRepeat: { times: 2 }, volta: { passes: [1] } }, 3: { volta: { passes: [2] } } });
    const mirror = createPlayback(project);
    expect(barSequence(mirror.project)).toEqual([1, 2, 3, 1, 2, 4, 5, 6, 7, 8]);
    expect(mirror.plan().totalBeats).toBe(40);
  });

  it("D.S. al Coda jumps back to the Segno, leaves at To Coda and plays the Coda", () => {
    const { project } = createScore("dscoda");
    const mirror = createPlayback(project);
    const clip = mirror.project.tracks[0].clips[0] as MidiProjectClip;
    expect(mirror.plan().order.map((m) => m + 1)).toEqual([1, 2, 3, 4, 5, 6, 2, 3, 4, 7, 8]);
    expect(clip.duration).toBe(44);
    // The G in the bass is written in bars 4 and 7: bar 4 plays twice (played bars 4 and 9), bar 7 once, after the jump (played bar 10).
    const bass = clip.midi.notes.value.filter((n) => n.pitch === 43);
    expect(bass.map((n) => n.start / 4)).toEqual([3, 8, 9]);
  });

  it("a meter change inside a repeated section is laid out each time it plays", () => {
    const { project } = piece(4, { 0: { startRepeat: true }, 3: { endRepeat: { times: 2 } } }, (p, clip) => {
      // Bars 3-4 in 3/4: the notes keep their beats, so the piece is 8 + 6 beats long.
      p.setTimeSignatureChanges([
        { beat: 0, numerator: 4, denominator: 4 },
        { beat: 8, numerator: 3, denominator: 4 },
      ]);
      p.edit("trim", () => {
        p.resizeClip(clip.id, { end: 14 });
        clip.midi.edit((d) => void d.splice(0, d.length, ...d.filter((n) => n.start < 14)));
      });
    });
    const mirror = createPlayback(project);
    const plan = mirror.plan();
    expect(plan.order).toEqual([0, 1, 2, 3, 0, 1, 2, 3]);
    expect(plan.initial).toEqual([4, 4]);
    expect(plan.changes).toEqual([
      { beat: 8, numerator: 3, denominator: 4 },
      { beat: 14, numerator: 4, denominator: 4 },
      { beat: 22, numerator: 3, denominator: 4 },
    ]);
    expect(mirror.project.meterMap.changes).toEqual(plan.changes);
    expect(clipOf(mirror.project).duration).toBe(28);
    expect(plan.totalBeats).toBe(28);
  });

  it("keeps expression curves, velocity and detune of every note, in each pass", () => {
    const { project } = piece(2, { 0: { startRepeat: true }, 0.5: {}, 1: { endRepeat: { times: 2 } } }, (p, clip) => {
      p.edit("curves", () =>
        clip.midi.edit((draft) => {
          draft[1].expression = {
            gain: [
              { time: 0, value: 1 },
              { time: 0.5, value: 0.25 },
            ],
            pitch: [
              { time: 0, value: 0 },
              { time: 1, value: 50 },
            ],
          };
          draft[1].velocity = 0.9;
          draft[1].detune = 12;
        }),
      );
    });
    const mirror = createPlayback(project);
    const notes = clipOf(mirror.project).midi.notes.value;
    const marked = notes.filter((n) => n.velocity === 0.9);
    expect(marked.map((n) => n.start)).toEqual([1, 9]);
    for (const n of marked) {
      expect(n.expression).toEqual({
        gain: [
          { time: 0, value: 1 },
          { time: 0.5, value: 0.25 },
        ],
        pitch: [
          { time: 0, value: 0 },
          { time: 1, value: 50 },
        ],
      });
      expect(n.detune).toBe(12);
    }
  });

  it("mirrors tempo, mixer state and samplers, and follows later changes without rewriting what did not change", () => {
    const { project, track } = piece(2, { 0: { startRepeat: true }, 1: { endRepeat: { times: 2 } } }, (p, clip) => {
      p.setTrackSampler(clip.id && p.tracks[0].id, { zones: [{ rootNote: 60, audio: { sampleRate: 8000, channels: [new Float32Array(800)] } }] });
      p.setTrackPan(p.tracks[0].id, -0.25);
    });
    const mirror = createPlayback(project);
    const m = () => mirror.project.tracks[0];
    expect([m().volume, m().pan, m().muted, m().solo]).toEqual([0.7, -0.25, false, false]);
    expect(m().sampler?.zones).toHaveLength(1);
    expect(m().sampler?.zones[0].audio.channels[0]).toHaveLength(800);

    project.setTrackMuted(track.id, true);
    project.setTrackSolo(track.id, true);
    project.setTrackVolume(track.id, 0.3);
    project.setTempoChanges([{ beat: 0, bpm: 90 }]);
    mirror.refresh();
    expect([m().volume, m().muted, m().solo]).toEqual([0.3, true, true]);
    expect(mirror.project.tempoMap.initialBpm).toBe(90);

    const revision = mirror.project.cells.revision.value;
    const sampler = m().sampler;
    mirror.refresh();
    expect(mirror.project.cells.revision.value).toBe(revision);
    expect(m().sampler).toBe(sampler);
    // Reading the mirror never writes the written Project.
    const written = project.cells.revision.value;
    mirror.refresh();
    expect(project.cells.revision.value).toBe(written);
  });

  it("refreshes after an edit of a note, of the repeats and of the length", () => {
    const { project, clip } = piece(4, { 0: { startRepeat: true }, 1: { endRepeat: { times: 2 } } });
    const mirror = createPlayback(project);
    expect(bar(mirror.project, 0, 1)).toEqual([0, 0, 0, 0]);

    // Change a note of bar 2: both passes of the mirror change.
    const id = clip.midi.notes.value[5].id;
    project.edit("note", () =>
      clip.midi.edit((draft) => {
        draft.find((n) => n.id === id)!.pitch = 80;
      }),
    );
    mirror.refresh();
    const sounded = clipOf(mirror.project)
      .midi.notes.value.filter((n) => n.pitch === 80)
      .map((n) => n.start);
    expect(sounded).toEqual([5, 13]);

    // Remove the repeat: straight playback again, 4 bars.
    project.extension(repeatsExt).set({});
    mirror.refresh();
    expect(mirror.plan().straight).toBe(true);
    expect(clipOf(mirror.project).duration).toBe(16);
    expect(
      clipOf(mirror.project)
        .midi.notes.value.filter((n) => n.pitch === 80)
        .map((n) => n.start),
    ).toEqual([5]);

    // Add a bar: the piece is 5 bars and a repeat of bar 5 makes 6.
    project.resizeClip(clip.id, { end: 20 });
    project.extension(repeatsExt).set({ 4: { startRepeat: true, endRepeat: { times: 2 } } });
    mirror.refresh();
    expect(mirror.plan().order).toEqual([0, 1, 2, 3, 4, 4]);
    expect(clipOf(mirror.project).duration).toBe(24);
  });

  it("a structure that cannot play (D.S. with no Segno) plays straight through and reports the problem", () => {
    const { project } = piece(4, { 2: { jump: "ds" } });
    const mirror = createPlayback(project);
    expect(mirror.plan().straight).toBe(true);
    expect(mirror.plan().problems.map((p) => p.code)).toEqual(["segno-missing"]);
    expect(clipOf(mirror.project).midi.notes.value).toEqual(clipOf(project).midi.notes.value);
  });

  it("maps a played position back to the written measure, through jumps", () => {
    const { project } = piece(8, { 0: { startRepeat: true }, 2: { endRepeat: { times: 2 }, volta: { passes: [1] } }, 3: { volta: { passes: [2] } } });
    const plan = createPlayback(project).plan();
    // Played bars: 1 2 3 | 1 2 4 5 ...: beat 12 is the start of the second pass of bar 1, beat 20 is bar 4 (written), beat 24 bar 5.
    expect(writtenAt(plan, 0)?.measure).toBe(0);
    expect(writtenAt(plan, 11.5)?.measure).toBe(2);
    expect(writtenAt(plan, 12)).toMatchObject({ measure: 0, offset: 0, writtenBeat: 0 });
    expect(writtenAt(plan, 21)).toMatchObject({ measure: 3, offset: 1, writtenBeat: 13 });
    expect(writtenAt(plan, 24)?.measure).toBe(4);
    expect(writtenAt(plan, plan.totalBeats)).toBeNull();
  });

  it("refreshes 2048 notes quickly", () => {
    const { project } = piece(512, { 0: { startRepeat: true }, 255: { endRepeat: { times: 2 } } });
    const mirror = createPlayback(project);
    const clip = clipOf(project);
    const t0 = performance.now();
    for (let i = 0; i < 5; i++) {
      project.edit("n", () => clip.midi.edit((d) => void (d[i].velocity = 0.5 + i / 20)));
      mirror.refresh();
    }
    const each = (performance.now() - t0) / 5;
    console.log(
      `PLAYBACK refresh ${each.toFixed(1)} ms for ${clip.midi.notes.value.length} written notes, ${clipOf(mirror.project).midi.notes.value.length} played`,
    );
    expect(each).toBeLessThan(150);
    void barsPlayed;
  });
});
