/** Natural vibrato as a rule: which notes get it, what replaces it, and that it never overrides a note's own curve. */
import { Project } from "@audiorective/daw/project";
import { describe, expect, it } from "vitest";
import { appRegistry } from "../src/app-marks";
import { editNotes, layersExt, marksExt, partsExt, setMark, setNaturalVibrato, syncScore, type MidiProjectClip } from "../src/binding";
import { INSTRUMENTS, type InstrumentId } from "../src/score/instruments";
import { NATURAL_MIN_SECONDS, naturalVibratoCurve } from "../src/score/vibrato";
import { readScore } from "../src/score/read";
import { buildMeasureMap } from "../src/score/meter";

const BPM = 120; // two beats to the second
const env = { registry: appRegistry(), beatsPerSecond: BPM / 60 };
const MANUAL = {
  pitch: [
    { time: 0, value: 0 },
    { time: 2, value: -30 },
  ],
};

/** A part of `instrument` with notes of the given lengths in beats. */
function song(instrument: InstrumentId, durations: number[], first: object = {}) {
  const project = new Project({ bpm: BPM });
  const track = project.addTrack("Part", "midi");
  let start = 0;
  const notes = durations.map((duration, i) => {
    const n = { pitch: 69, velocity: 0.8, start, duration, ...(i === 0 ? first : {}) };
    start += duration;
    return n;
  });
  project.addMidiClip(track.id, { duration: 64, notes }, 0);
  project.extension(partsExt).set({ [track.id]: instrument });
  const clip = project.tracks[0].clips[0] as MidiProjectClip;
  const sync = () => project.edit("sync", () => syncScore(project, env));
  const notesNow = () => clip.midi.notes.value;
  return {
    project,
    clip,
    track,
    sync,
    notesNow,
    mark: (args: Parameters<typeof setMark>[3]) => project.edit("mark", () => void setMark(project, [clip], env, args)),
  };
}

describe("which notes get a natural vibrato", () => {
  it("a long note of a flute: flat until the delay, then a sine growing to the instrument's depth", () => {
    const s = song("flute", [4]);
    s.sync();
    const curve = s.notesNow()[0].expression!.pitch!;
    const v = INSTRUMENTS.flute.vibrato!;
    expect(curve[0]).toEqual({ time: 0, value: 0 });
    const delayBeats = v.delay * env.beatsPerSecond;
    for (const p of curve.filter((q) => q.time <= delayBeats + 1e-9)) expect(p.value).toBe(0);
    const peak = Math.max(...curve.map((p) => Math.abs(p.value)));
    expect(peak).toBeLessThanOrEqual(v.depth);
    expect(peak).toBeGreaterThanOrEqual(v.depth - 1);
    expect(curve.at(-1)!.time).toBe(4); // runs to the end of the note
  });

  it("only a note sounding over 0.6 s", () => {
    const s = song("violin", [1, 1.2, 1.3, 4]);
    s.sync();
    const has = s.notesNow().map((n) => !!n.expression?.pitch);
    expect(NATURAL_MIN_SECONDS).toBe(0.6);
    expect(has).toEqual([false, false, true, true]); // 0.5 s, 0.6 s, 0.65 s, 2 s
  });

  it("flute, trumpet, violin, viola, cello and the voices; not clarinet, piano or the guitars", () => {
    const got = (Object.keys(INSTRUMENTS) as InstrumentId[]).filter((id) => {
      const s = song(id, [4]);
      s.sync();
      return !!s.notesNow()[0].expression?.pitch;
    });
    expect(got.sort()).toEqual(["alto", "bass", "cello", "flute", "soprano", "tenor", "trumpet", "viola", "violin"]);
    expect(INSTRUMENTS.trumpet.vibrato!.depth).toBeLessThan(INSTRUMENTS.violin.vibrato!.depth / 2); // light on the trumpet
  });

  it("starts after its delay at every depth: the curve is flat before it", () => {
    for (const id of ["flute", "trumpet", "violin", "viola", "cello", "soprano"] as const) {
      const v = INSTRUMENTS[id].vibrato!;
      const curve = naturalVibratoCurve(6, env.beatsPerSecond, v);
      const before = curve.filter((p) => p.time / env.beatsPerSecond < v.delay - 1e-9);
      expect(
        before.every((p) => p.value === 0),
        id,
      ).toBe(true);
      expect(
        curve.some((p) => p.value !== 0),
        id,
      ).toBe(true);
    }
  });
});

describe("what replaces it or leaves it alone", () => {
  it("a note with a curve of its own keeps it, through syncs and through the switch", () => {
    const s = song("cello", [4, 4], { expression: MANUAL });
    s.sync();
    expect(s.notesNow()[0].expression).toEqual(MANUAL);
    expect(s.notesNow()[1].expression?.pitch?.length).toBeGreaterThan(10); // the other long note still gets it
    s.project.edit("off", () => setNaturalVibrato(s.project, env, false));
    s.project.edit("on", () => setNaturalVibrato(s.project, env, true));
    expect(s.notesNow()[0].expression).toEqual(MANUAL);
    expect(s.project.extension(layersExt).value[s.notesNow()[0].id!]).toBeUndefined(); // never managed
  });

  it("a gain-only curve of its own counts as its own: no vibrato is added", () => {
    const gain = {
      gain: [
        { time: 0, value: 0.5 },
        { time: 4, value: 1 },
      ],
    };
    const s = song("violin", [4], { expression: gain });
    s.sync();
    expect(s.notesNow()[0].expression).toEqual(gain);
  });

  it("an explicit vibrato, bend or slide mark replaces the default on that note, and removing it brings the default back", () => {
    const s = song("flute", [4, 4]);
    s.sync();
    const [a, b] = s.notesNow().map((n) => n.id!);
    const natural = JSON.stringify(s.notesNow()[0].expression);
    s.mark({ mark: "guitar.bend", noteIds: [a], data: { semitones: 2 } });
    s.mark({ mark: "guitar.vibrato", noteIds: [b] });
    const bent = s.notesNow()[0].expression!.pitch!;
    expect(bent.at(-1)!.value).toBe(200); // a whole tone and nothing on top
    expect(bent.every((p) => p.value >= 0)).toBe(true);
    expect(s.notesNow()[1].expression!.pitch!.some((p) => p.value === 35)).toBe(true); // the mark's own ±35 cents, not the flute's ±16
    expect(Math.max(...s.notesNow()[1].expression!.pitch!.map((p) => Math.abs(p.value)))).toBe(35);
    s.mark({ mark: "guitar.bend", noteIds: [a], clear: true });
    expect(JSON.stringify(s.notesNow()[0].expression)).toBe(natural);
  });

  it("a curve someone writes over it afterwards is theirs and is not reported as detached", () => {
    const s = song("violin", [4]);
    s.sync();
    const id = s.notesNow()[0].id!;
    s.project.edit("draw", () => s.clip.midi.edit((d) => void (d.find((n) => n.id === id)!.expression = MANUAL)), { author: "you" });
    const detached = syncScore(s.project, env).detached;
    expect(detached).toEqual([]);
    expect(s.notesNow()[0].expression).toEqual(MANUAL);
  });

  it("goes with the length: a note cut short is laid again for its new length or loses it, a lengthened one gains it", () => {
    const s = song("viola", [8, 1, 1]);
    s.sync();
    const [a, b, c] = s.notesNow().map((n) => n.id!);
    const full = s.notesNow()[0].expression!.pitch!;
    s.project.edit("resize", () =>
      editNotes(s.project, s.clip, env, (d) => {
        d.find((n) => n.id === a)!.duration = 2; // still over 0.6 s
        d.find((n) => n.id === b)!.duration = 4;
        d.find((n) => n.id === c)!.duration = 1;
      }),
    );
    const [x, y] = s.notesNow();
    expect(x.expression!.pitch!.at(-1)!.time).toBe(2);
    expect(x.expression!.pitch!.length).toBeLessThan(full.length);
    expect(y.expression!.pitch!.at(-1)!.time).toBe(4);
    expect(syncScore(s.project, env).detached).toEqual([]);
    s.project.edit("short", () => editNotes(s.project, s.clip, env, (d) => void (d.find((n) => n.id === a)!.duration = 1)));
    expect(s.notesNow()[0].expression).toBeUndefined(); // half a second: none
  });

  it("cuts a curve of the note's own to its new length and keeps it", () => {
    const s = song("flute", [2]);
    s.sync();
    const own = {
      pitch: [
        { time: 0, value: 0 },
        { time: 2, value: -40 },
      ],
    };
    s.project.edit("draw", () => s.clip.midi.edit((d) => void (d[0].expression = own)), { author: "you" });
    s.project.edit("short", () => editNotes(s.project, s.clip, env, (d) => void (d[0].duration = 1)));
    expect(s.notesNow()[0].expression!.pitch!.at(-1)).toEqual({ time: 1, value: -20 });
    expect(syncScore(s.project, env).detached).toEqual([]);
  });

  it("follows the part's instrument", () => {
    const s = song("flute", [4]);
    s.sync();
    expect(s.notesNow()[0].expression?.pitch).toBeDefined();
    s.project.extension(partsExt).set({ [s.track.id]: "clarinet" });
    s.sync();
    expect(s.notesNow()[0].expression).toBeUndefined();
  });

  it("combines with a gain curve from the dynamics, and a second sync changes nothing", () => {
    const s = song("trumpet", [4, 4]);
    s.project.edit("mode", () => {
      const cell = s.project.extension(marksExt);
      cell.set({ ...cell.value, settings: { dynamicsMode: "gain" } });
    });
    s.mark({ mark: "dynamic", noteIds: [s.notesNow()[0].id!], data: { level: "pp" } });
    s.mark({ mark: "dynamic", noteIds: [s.notesNow()[1].id!], data: { level: "ff" } });
    const [a, b] = s.notesNow();
    expect(a.expression!.pitch!.length).toBeGreaterThan(10);
    expect(a.expression!.gain!.map((p) => p.value)).toEqual([0.45, 0.45]);
    expect(b.expression!.gain!.map((p) => p.value)).toEqual([1.4, 1.4]);
    expect(syncScore(s.project, env).detached).toEqual([]);
  });
});

describe("the song's switch", () => {
  it("off hands the notes back, on restores them; on is stored as no setting", () => {
    const s = song("flute", [4]);
    s.sync();
    s.project.edit("off", () => setNaturalVibrato(s.project, env, false));
    expect(s.project.extension(marksExt).value.settings).toEqual({ naturalVibrato: false });
    expect(s.notesNow()[0].expression).toBeUndefined();
    s.project.edit("on", () => setNaturalVibrato(s.project, env, true));
    expect(s.project.extension(marksExt).value.settings).toEqual({});
    expect(s.notesNow()[0].expression?.pitch?.length).toBeGreaterThan(10);
  });

  it("is one Undo step", () => {
    const s = song("flute", [4]);
    s.sync();
    s.project.clearHistory();
    s.project.edit("自然抖音", () => setNaturalVibrato(s.project, env, false));
    expect(s.project.undo().status).toBe("applied");
    expect(s.notesNow()[0].expression?.pitch?.length).toBeGreaterThan(10);
  });
});

describe("score.read", () => {
  const read = (settings: object, instrument: InstrumentId) =>
    readScore({
      parts: [{ clipId: "c", instrument, notes: [] }],
      map: buildMeasureMap([4, 4], [], 1),
      marks: { notes: {}, ranges: [], settings },
      registry: env.registry,
      spelling: {},
    });

  it("tells an agent when natural vibrato is on, for which instruments, and when it is off", () => {
    expect(read({}, "violin")).toContain("Natural vibrato is on");
    expect(read({}, "violin")).toContain("here: violin");
    expect(read({ naturalVibrato: false }, "violin")).toContain("Natural vibrato is off");
  });
});
