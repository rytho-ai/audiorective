/**
 * Does the layered curve sound like base + mark? One 2-beat note at a known sine frequency plays through a saved
 * sampler with a hand-drawn pitch curve (0 to -50 cents) and a `bend: 2` mark; we measure the pitch of the render.
 */
import { expect, test } from "vitest";
import { Workspace, renderMixRange } from "@audiorective/daw";
import { Project } from "@audiorective/daw/project";
import { marksExt, syncScore, type MidiProjectClip } from "../src/binding";
import { builtinRegistry } from "../src/score/builtin";
import { evalAt } from "../src/score/layers";
import type { Point } from "../src/score/marks";

const RATE = 48000;
const BPM = 120; // 2 beats = 1 second
const HZ = 440;
const worklet = "/@fs" + new URL("../../../packages/host/dist/webclap-worklet.js", import.meta.url).pathname.replace(/^\/@fs/, "");

/** Mean frequency over [from, to) seconds from the upward zero crossings, with linear interpolation. */
function hertz(data: Float32Array, from: number, to: number): number {
  const crossings: number[] = [];
  for (let i = Math.round(from * RATE) + 1; i < Math.round(to * RATE); i++)
    if (data[i - 1]! < 0 && data[i]! >= 0) crossings.push(i - 1 + -data[i - 1]! / (data[i]! - data[i - 1]!));
  return ((crossings.length - 1) * RATE) / (crossings.at(-1)! - crossings[0]!);
}
const cents = (hz: number) => 1200 * Math.log2(hz / HZ);

async function measure(marks: "none" | "bend", manual: boolean) {
  const project = new Project({ bpm: BPM });
  const track = project.addTrack("Guitar", "midi");
  const manualCurve = {
    pitch: [
      { time: 0, value: 0 },
      { time: 2, value: -50 },
    ],
  };
  project.addMidiClip(
    track.id,
    { duration: 8, notes: [{ pitch: 69, velocity: 1, start: 0, duration: 2, ...(manual ? { expression: manualCurve } : {}) }] },
    0,
  );
  const sine = new Float32Array(4 * RATE).map((_, i) => Math.sin((2 * Math.PI * HZ * i) / RATE));
  project.setTrackSampler(track.id, { zones: [{ rootNote: 69, audio: { sampleRate: RATE, channels: [sine] } }] });
  const clip = project.tracks[0].clips[0] as MidiProjectClip;
  const id = clip.midi.notes.value[0].id;
  if (marks === "bend")
    project.edit("bend", () => {
      project.extension(marksExt).set({ notes: { [id]: { "guitar.bend": { semitones: 2 } } }, ranges: [], settings: {} });
      syncScore(project, { registry: builtinRegistry(), beatsPerSecond: BPM / 60 });
    });
  const curve = clip.midi.notes.value[0].expression?.pitch as readonly Point[] | undefined;

  const context = new AudioContext({ sampleRate: RATE });
  const workspace = await Workspace.create(context, project, { workletUrl: worklet });
  const rendered = await renderMixRange(workspace, {
    expectedVersion: workspace.project.cells.version.value,
    range: { startSeconds: 0, endSeconds: 1.2 },
    prerollSeconds: 0,
  });
  if (rendered.status !== "rendered") throw new Error(`render ${rendered.status}`);
  const channel = rendered.audio.channels[0]!;
  workspace.dispose();
  await context.close();
  project.dispose();
  // 25%, 50% and 90% of the note (1 s long), 60 ms windows centred on each
  return [0.25, 0.5, 0.9].map((fraction) => ({
    fraction,
    measured: cents(hertz(channel, fraction - 0.03, fraction + 0.03)),
    beat: fraction * 2,
    curve,
  }));
}

test("a manual pitch curve plus a bend mark sounds like their sum, within 5 cents", async () => {
  const plain = await measure("none", false);
  const layered = await measure("bend", true);
  const rows = layered.map((r, i) => {
    const manual = evalAt(
      [
        { time: 0, value: 0 },
        { time: 2, value: -50 },
      ],
      r.beat,
      0,
    );
    const mark = evalAt(
      [
        { time: 0, value: 0 },
        { time: 0.25, value: 200 },
        { time: 2, value: 200 },
      ],
      r.beat,
      0,
    );
    return { at: `${r.fraction * 100}%`, expected: manual + mark, measured: r.measured, unmarkedNoCurve: plain[i].measured };
  });
  console.log(
    "LAYERED_PITCH " +
      JSON.stringify(
        rows.map((r) => ({
          ...r,
          expected: +r.expected.toFixed(1),
          measured: +r.measured.toFixed(1),
          unmarkedNoCurve: +r.unmarkedNoCurve.toFixed(1),
        })),
      ),
  );
  for (const r of plain) expect(Math.abs(r.measured)).toBeLessThan(5); // the sampler plays the sine in tune
  for (const r of rows) expect(Math.abs(r.measured - r.expected)).toBeLessThan(5);
});
