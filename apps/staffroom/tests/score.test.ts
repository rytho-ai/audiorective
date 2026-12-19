import { describe, expect, it } from "vitest";
import { TASKS } from "../src/agent";
import { fretsExt, measureCount, midiClip, marksExt, readParts } from "@audiorective/daw/score";
import { onStaff } from "@audiorective/score";
import { TEMPLATES, createScore } from "../src/templates";

describe("templates", () => {
  it.each(TEMPLATES.map((t) => [t.id]))("%s opens as a Project with one MIDI clip per part and 8 bars", (id) => {
    const { project, template } = createScore(id);
    const parts = readParts(project);
    expect(parts.map((p) => p.instrument)).toEqual(template.parts.map((p) => p.instrument));
    expect(measureCount(project, parts)).toBe(8);
    expect(project.cells.historyEntries.value).toEqual([]);
  });

  it("keeps the guitar riff's chosen strings and frets and the lick's technique marks", () => {
    const { project } = createScore("guitar");
    const frets = project.extension(fretsExt).value;
    const marks = project.extension(marksExt).value.notes;
    const notes = midiClip(project, readParts(project)[0].clipId)!.midi.notes.value;
    const open = [64, 59, 55, 50, 45, 40];
    for (const n of notes) expect(open[frets[n.id].string - 1] + frets[n.id].fret).toBe(n.pitch);
    expect(new Set(Object.values(marks).flatMap((t) => Object.keys(t)))).toEqual(
      new Set(["guitar.bend", "guitar.legato", "guitar.slide", "guitar.pm", "guitar.vibrato"]),
    );
  });

  it("splits piano notes at middle C and keeps every note on other instruments' staves", () => {
    expect([onStaff("piano", 0, 60), onStaff("piano", 1, 59), onStaff("piano", 0, 59)]).toEqual([true, true, false]);
    expect([onStaff("guitar", 0, 40), onStaff("guitar", 1, 40)]).toEqual([true, true]);
  });
});

/** Chords of four voices sounding together at each half-note beat. */
function chords(voices: { start: number; pitch: number; duration: number }[][], from: number, to: number) {
  const out: number[][] = [];
  for (let t = from; t < to; t += 2) out.push(voices.map((v) => v.find((n) => n.start <= t && n.start + n.duration > t)!.pitch));
  return out;
}

function voiceLeadingProblems(progression: number[][]): string[] {
  const problems: string[] = [];
  progression.forEach((c, i) => {
    const [s, a, t, b] = c;
    if (!(s >= a && a >= t && t >= b)) problems.push(`crossing at chord ${i}`);
    if (s - a > 12 || a - t > 12) problems.push(`spacing at chord ${i}`);
    if (i === 0) return;
    const prev = progression[i - 1];
    for (let x = 0; x < 4; x++)
      for (let y = x + 1; y < 4; y++) {
        const before = (prev[x] - prev[y]) % 12;
        const now = (c[x] - c[y]) % 12;
        const moved = prev[x] !== c[x] && prev[y] !== c[y];
        if (moved && before === now && (now === 0 || now === 7))
          problems.push(`parallel ${now === 0 ? "octave" : "fifth"} voices ${x}-${y} into chord ${i}`);
      }
  });
  return problems;
}

describe("the SATB chorale and the agent's continuation", () => {
  it("has no voice crossing, wide spacing or parallel fifths and octaves", () => {
    const { project } = createScore("satb");
    const voices: { start: number; pitch: number; duration: number }[][] = readParts(project).map((p) => [
      ...midiClip(project, p.clipId)!.midi.notes.value,
    ]);
    expect(voiceLeadingProblems(chords(voices, 0, 16))).toEqual([]);

    // add the scripted agent's bars 5-8 and check the whole eight bars
    const task = TASKS.find((t) => t.id === "satb")!;
    const order = ["soprano", "alto", "tenor", "bass"];
    task.steps.forEach((step) => voices[order.indexOf(step.instrument!)].push(...step.notes));
    expect(voiceLeadingProblems(chords(voices, 0, 32))).toEqual([]);
  });
});

describe("the voice-leading check itself", () => {
  it("catches parallel octaves, parallel fifths, crossing and wide spacing", () => {
    expect(
      voiceLeadingProblems([
        [67, 64, 60, 48],
        [69, 65, 62, 50],
      ]),
    ).toContain("parallel octave voices 2-3 into chord 1");
    expect(
      voiceLeadingProblems([
        [67, 60, 55, 48],
        [69, 62, 57, 50],
      ]),
    ).toContain("parallel fifth voices 0-1 into chord 1");
    expect(voiceLeadingProblems([[60, 64, 55, 48]])).toContain("crossing at chord 0");
    expect(voiceLeadingProblems([[84, 64, 55, 48]])).toContain("spacing at chord 0");
  });
});
