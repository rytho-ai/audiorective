/**
 * The metronome beside the playback Project: its accents fall on the bar lines of what is heard (repeats and a meter change
 * included), and it adds nothing to the playback Project or to the MIDI and MusicXML exports.
 */
import { Clock, ManualTickSource, Timeline } from "@audiorective/clock";
import { exportMidiFile } from "@audiorective/daw";
import { Project } from "@audiorective/daw/project";
import { describe, expect, test } from "vitest";
import { createPlayback, repeatsExt } from "../src/binding";
import { exportScore } from "../src/binding/musicxml";
import { Metronome } from "../src/metronome";
import { createScore } from "../src/templates";

/** A clock on the playback Project's meter, like the Workspace's transport, driven by hand; a recording metronome on it. */
function clockOn(mirror: Project) {
  const ctx = { currentTime: 0 };
  const source = new ManualTickSource();
  const clock = new Clock({
    timeline: new Timeline({ audioContext: ctx, bpm: 120 }),
    tickSource: source,
    lookAhead: 0.5,
    meter: mirror.meterMap.initial,
    meterChanges: mirror.meterMap.changes,
  });
  const heard: Array<{ beat: number; accent: boolean }> = [];
  const metronome = new Metronome({
    context: ctx as never,
    transport: clock,
    now: () => ctx.currentTime,
    wait: async (ms) => run(Math.min(ms, 50) / 1000),
    ticker: (when, kind) => {
      heard.push({ beat: Math.round(when * 2 * 1e6) / 1e6, accent: kind === "accent" });
      return { cancel: () => {} };
    },
  });
  function run(seconds: number) {
    for (const to = ctx.currentTime + seconds; ctx.currentTime < to; ) {
      ctx.currentTime += 0.02;
      source.tick();
    }
  }
  return { clock, metronome, heard, run, now: () => ctx.currentTime };
}

describe("accents on the bar lines of the playback order", () => {
  test("repeats that cross a meter change: every played bar starts with an accent", () => {
    // Written: two bars of 4/4 (beats 0-8), then two of 3/4 (8-14). Bars 2-3 repeat once more: 1 2 3 2 3 4.
    const written = new Project({ title: "t", bpm: 120, signature: [4, 4] });
    const track = written.addTrack("Piano", "midi");
    written.addMidiClip(track.id, { duration: 14, notes: [{ pitch: 60, velocity: 0.6, start: 0, duration: 1 }] }, 0);
    written.setTimeSignatureChanges([{ beat: 8, numerator: 3, denominator: 4 }]);
    written.extension(repeatsExt).set({ 1: { startRepeat: true }, 2: { endRepeat: { times: 2 } } });
    const mirror = createPlayback(written);
    const plan = mirror.plan();
    expect(plan.order).toEqual([0, 1, 2, 1, 2, 3]);
    // bars along the played order: 4 4 3 4 3 3 beats
    const lengths = [4, 4, 3, 4, 3, 3];
    const starts = lengths.map((_, i) => lengths.slice(0, i).reduce((a, b) => a + b, 0));
    expect(plan.totalBeats).toBe(21);

    const h = clockOn(mirror.project);
    h.metronome.setEnabled(true);
    h.clock.start(0);
    h.run(21 / 2 + 0.2);
    const accents = h.heard.filter((c) => c.accent).map((c) => c.beat);
    expect(accents.slice(0, 6)).toEqual(starts);
    expect(h.heard.slice(0, 21).map((c) => c.beat)).toEqual(Array.from({ length: 21 }, (_, i) => i));
    h.clock.dispose();
    mirror.dispose();
  });
});

describe("the click never reaches the score, the playback Project or an export", () => {
  test("turning it on and counting in changes neither the playback Project nor the MIDI or MusicXML written", async () => {
    const { project } = createScore("waltz");
    project.extension(repeatsExt).set({ 0: { startRepeat: true }, 3: { endRepeat: { times: 2 } } });
    const mirror = createPlayback(project);
    const snapshot = () => ({
      midi: [...exportMidiFile(project)],
      xml: exportScore(project).xml,
      tracks: project.tracks.map((t) => [t.id, t.kind, t.clips.length]),
      playing: mirror.project.tracks.map((t) => [t.id, t.kind, t.clips.length]),
      notes: JSON.stringify(mirror.project.tracks.flatMap((t) => t.clips.map((c) => (c.kind === "midi" ? c.midi.notes.value : [])))),
    });
    const before = snapshot();

    const h = clockOn(mirror.project);
    h.metronome.setEnabled(true);
    await h.metronome.countIn(0, 120, async () => h.clock.start(h.now() + 0.04));
    h.run(2);

    const after = snapshot();
    expect(after).toEqual(before);
    expect(h.heard.length).toBeGreaterThan(3); // it did click
    expect(mirror.project.tracks.length).toBe(project.tracks.length); // no click track
    h.clock.dispose();
    mirror.dispose();
  });
});
