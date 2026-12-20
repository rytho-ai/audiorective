import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import { describe, expect, test } from "vitest";
import { Project, openDawProject, portabilityReport, saveDawProject, type TrackSamplerInput } from "../src";
import { apply, applyAndUndo, fingerprint, reject, version } from "./edit-ops-support";

/** A MIDI track's saved sampler: the model, its edits, undo, operations, overview, and the file. */
const RATE = 48_000;
const ramp = (frames: number, scale: number) => Float32Array.from({ length: frames }, (_, i) => ((i % 97) / 97 - 0.5) * scale);
const audio = (frames = 480, scale = 0.5) => ({ sampleRate: RATE, channels: [ramp(frames, scale)] });
const stereo = (frames = 480) => ({ sampleRate: RATE, channels: [ramp(frames, 0.5), ramp(frames, 0.25)] });
const pitched: TrackSamplerInput = {
  zones: [{ id: "piano", name: "Piano", audio: audio(960), rootNote: 62, lowNote: 40, highNote: 90, release: 0.2, volume: 0.8 }],
};
const kit: TrackSamplerInput = {
  zones: [
    { id: "kick", name: "Kick", audio: audio(240, 0.9), lowNote: 36, highNote: 36 },
    { id: "snare", name: "Snare", audio: stereo(360), lowNote: 38, highNote: 38, volume: 0.7 },
    { id: "hat", audio: audio(120, 0.3), lowNote: 42, highNote: 42, release: 0.01 },
  ],
};

function song() {
  const project = new Project({ bpm: 120 });
  const keys = project.addTrack("Keys", "midi");
  const drums = project.addTrack("Drums", "midi");
  const vocal = project.addTrack("Vocal", "audio");
  return { project, keys, drums, vocal };
}

describe("setTrackSampler", () => {
  test("stores a frozen copy with defaults filled in, a drum zone rooting on its own key", () => {
    const { project, drums } = song();
    const input = audio(100);
    project.setTrackSampler(drums.id, { zones: [{ audio: input, lowNote: 36, highNote: 36 }, { audio: audio(50) }] });
    const sampler = project.tracks[1].sampler!;
    expect(sampler.zones.map((zone) => zone.id)).toEqual(["z1", "z2"]);
    expect(sampler.zones[0]).toMatchObject({ rootNote: 36, lowNote: 36, highNote: 36, release: 0.005, volume: 1 });
    expect(sampler.zones[1]).toMatchObject({ rootNote: 60, lowNote: 0, highNote: 127 });
    // The audio is a copy: changing the caller's array does not change the song.
    input.channels[0][0] = 99;
    expect(sampler.zones[0].audio.channels[0][0]).not.toBe(99);
    expect(Object.isFrozen(sampler)).toBe(true);
    expect(Object.isFrozen(sampler.zones[0])).toBe(true);
    expect(project.tracks[0].sampler).toBeNull();
  });

  test("a write is a new version and one undo step; undo and redo restore the exact earlier state", () => {
    const { project, keys } = song();
    const before = fingerprint(project);
    const v = version(project);
    project.edit("Sample it", () => project.setTrackSampler(keys.id, pitched));
    expect(version(project)).not.toBe(v);
    expect(project.cells.history.value.undo).toBe("Sample it");
    const after = fingerprint(project);
    expect(project.undo().status).toBe("applied");
    expect(fingerprint(project)).toBe(before);
    expect(project.tracks[0].sampler).toBeNull();
    expect(project.redo().status).toBe("applied");
    expect(fingerprint(project)).toBe(after);
    expect(project.tracks[0].sampler!.zones[0].rootNote).toBe(62);
  });

  test("writing what the track already has changes nothing: no version, no history entry", () => {
    const { project, keys, drums } = song();
    project.setTrackSampler(keys.id, pitched);
    project.setTrackSampler(drums.id, kit);
    const v = version(project);
    const entries = project.cells.historyEntries.value.length;
    const held = project.tracks[0].sampler;
    // The same content in new arrays, then null on a track without one.
    project.setTrackSampler(keys.id, { zones: [{ ...pitched.zones[0], audio: audio(960) }] });
    project.setTrackSampler(drums.id, { zones: kit.zones.map((zone) => ({ ...zone })) });
    project.setTrackSampler(project.tracks[2].id, null);
    expect(version(project)).toBe(v);
    expect(project.cells.historyEntries.value).toHaveLength(entries);
    expect(project.tracks[0].sampler).toBe(held);
    // Keeping a zone's audio by id and changing nothing else is the same write.
    project.setTrackSampler(keys.id, { zones: [{ id: "piano", name: "Piano", rootNote: 62, lowNote: 40, highNote: 90, release: 0.2, volume: 0.8 }] });
    expect(version(project)).toBe(v);
    // The same through operations: the receipt makes no entry.
    const receipt = project.applyEdits({
      expectedVersion: v,
      label: "Same",
      ops: [
        {
          type: "setTrackSampler",
          trackId: keys.id,
          sampler: { zones: [{ id: "piano", name: "Piano", rootNote: 62, lowNote: 40, highNote: 90, release: 0.2, volume: 0.8 }] },
        },
      ],
    });
    expect(receipt).toMatchObject({ status: "applied", version: v, changedTracks: [] });
  });

  test("a zone named by id without audio keeps its sample and takes the new range", () => {
    const { project, keys } = song();
    project.setTrackSampler(keys.id, pitched);
    const sample = project.tracks[0].sampler!.zones[0].audio;
    project.setTrackSampler(keys.id, { zones: [{ id: "piano", lowNote: 50, highNote: 60 }] });
    const zone = project.tracks[0].sampler!.zones[0];
    expect(zone).toMatchObject({ lowNote: 50, highNote: 60, rootNote: 60, release: 0.005, volume: 1 });
    expect(zone.audio).toBe(sample);
  });

  test("null removes it; clearing and replacing are undoable", () => {
    const { project, keys } = song();
    project.edit("Set", () => project.setTrackSampler(keys.id, pitched));
    project.edit("Clear", () => project.setTrackSampler(keys.id, null));
    expect(project.tracks[0].sampler).toBeNull();
    expect(project.undo().status).toBe("applied");
    expect(project.tracks[0].sampler!.zones).toHaveLength(1);
    project.edit("Replace", () => project.setTrackSampler(keys.id, kit));
    expect(project.tracks[0].sampler!.zones).toHaveLength(3);
    expect(project.undo().status).toBe("applied");
    expect(project.tracks[0].sampler!.zones[0].id).toBe("piano");
  });

  test("undo conflicts with a later change to the same track's sampler, and not with another track's", () => {
    const { project, keys, drums } = song();
    project.edit("Keys", () => project.setTrackSampler(keys.id, pitched));
    project.edit("Drums", () => project.setTrackSampler(drums.id, kit));
    // Each entry touches its own track: the newest undoes while the older sampler stays.
    expect(project.undo().status).toBe("applied");
    expect(project.tracks[1].sampler).toBeNull();
    expect(project.tracks[0].sampler).not.toBeNull();
    // A later change to the keys track's sampler makes undoing the step that set it a conflict, and leaves the later change.
    project.edit("Range", () => project.setTrackSampler(keys.id, { zones: [{ id: "piano", lowNote: 0, highNote: 10 }] }));
    expect(project.undo().status).toBe("applied");
    expect(project.tracks[0].sampler!.zones[0].highNote).toBe(90);
    project.edit("Again", () => project.setTrackSampler(keys.id, { zones: [{ id: "piano", lowNote: 1, highNote: 11 }] }));
    project.setTrackSampler(keys.id, { zones: [{ id: "piano", lowNote: 2, highNote: 12 }] });
    expect(project.undo().status).toBe("conflict");
    expect(project.tracks[0].sampler!.zones[0]).toMatchObject({ lowNote: 2, highNote: 12 });
  });

  test("removing the track and undoing brings the sampler back", () => {
    const { project, keys } = song();
    project.setTrackSampler(keys.id, kit);
    project.edit("Remove", () => project.removeTrack(keys.id));
    expect(project.tracks.map(({ name }) => name)).toEqual(["Drums", "Vocal"]);
    expect(project.undo().status).toBe("applied");
    expect(project.tracks.find((track) => track.id === keys.id)!.sampler!.zones.map((zone) => zone.id)).toEqual(["kick", "snare", "hat"]);
  });

  test("a snapshot carries the sampler", () => {
    const { project, keys } = song();
    project.setTrackSampler(keys.id, kit);
    const copy = project.snapshot();
    expect(copy.tracks[0].sampler!.zones.map((zone) => zone.id)).toEqual(["kick", "snare", "hat"]);
    copy.dispose();
  });
});

describe("setTrackSampler validation", () => {
  const throws = (input: unknown, message: RegExp, trackKind: "midi" | "audio" = "midi") => {
    const { project, keys, vocal } = song();
    const id = trackKind === "midi" ? keys.id : vocal.id;
    const v = version(project);
    expect(() => project.setTrackSampler(id, input as TrackSamplerInput)).toThrow(message);
    expect(version(project)).toBe(v);
    expect(project.tracks.find((track) => track.id === id)!.sampler).toBeNull();
  };

  test("refuses an unknown track, a track that is not MIDI, and a sampler that is not { zones }", () => {
    const { project } = song();
    expect(() => project.setTrackSampler("nope", pitched)).toThrow("needs an existing track");
    throws(pitched, /needs a MIDI track/, "audio");
    throws({}, /must be \{ zones: \[\.\.\.\] \} or null/);
    throws({ zones: [] }, /needs 1 to 128 zones; pass null to remove it/);
    throws({ zones: Array.from({ length: 129 }, () => ({ audio: audio(10) })) }, /needs 1 to 128 zones/);
    throws({ zones: [{ audio: audio(10) }], extra: 1 }, /no field "extra"/);
  });

  test("names the zone and the field in every zone error", () => {
    const base = { id: "a", audio: audio(10) };
    throws({ zones: [{ id: "a" }] }, /zone "a" needs audio/);
    throws({ zones: [{ ...base, rootNote: 128 }] }, /zone "a" rootNote must be an integer MIDI note from 0 to 127/);
    throws({ zones: [{ ...base, lowNote: 1.5 }] }, /zone "a" lowNote must be an integer MIDI note/);
    throws({ zones: [{ ...base, lowNote: 60, highNote: 40 }] }, /zone "a" lowNote 60 is above highNote 40/);
    throws({ zones: [{ ...base, release: -1 }] }, /zone "a" release must be seconds from 0 to 30/);
    throws({ zones: [{ ...base, release: 31 }] }, /zone "a" release must be seconds from 0 to 30/);
    throws({ zones: [{ ...base, volume: 1.5 }] }, /zone "a" volume must be from 0 to 1/);
    throws({ zones: [{ ...base, name: 5 }] }, /zone "a" name must be a string/);
    throws({ zones: [{ ...base, loopLength: 1 }] }, /zone 0 has no field "loopLength"/);
    throws({ zones: [{ id: "bad id", audio: audio(10) }] }, /zone 0 id must be 1 to 64 letters/);
    throws({ zones: [base, base] }, /ids must be unique; "a" is repeated/);
    throws({ zones: [5] }, /zone 0 must be an object/);
  });

  test("checks the audio", () => {
    const zone = (a: unknown) => ({ zones: [{ id: "a", audio: a }] });
    throws(zone({ sampleRate: RATE }), /audio must be \{ sampleRate, channels/);
    throws(zone({ sampleRate: 100, channels: [new Float32Array(4)] }), /sampleRate must be an integer from 8000 to 192000/);
    throws(zone({ sampleRate: RATE, channels: [] }), /needs 1 or 2 channels/);
    throws(zone({ sampleRate: RATE, channels: [new Float32Array(1), new Float32Array(1), new Float32Array(1)] }), /needs 1 or 2 channels/);
    throws(zone({ sampleRate: RATE, channels: [new Float32Array(4), new Float32Array(5)] }), /Float32Arrays of equal length/);
    throws(zone({ sampleRate: RATE, channels: [[0, 1]] }), /Float32Arrays of equal length/);
    throws(zone({ sampleRate: RATE, channels: [new Float32Array(0)] }), /at least one frame/);
    throws(zone({ sampleRate: RATE, channels: [Float32Array.of(0, Number.NaN)] }), /not finite/);
    throws(zone({ sampleRate: 8000, channels: [new Float32Array(8000 * 60 + 1)] }), /longer than 60 seconds/);
  });

  test("a failed write inside project.edit rolls the whole group back", () => {
    const { project, keys } = song();
    const before = fingerprint(project);
    expect(() =>
      project.edit("Two", () => {
        project.setTrackSampler(keys.id, pitched);
        project.setTrackSampler(keys.id, { zones: [{ id: "x" }] });
      }),
    ).toThrow(/needs audio/);
    expect(fingerprint(project)).toBe(before);
  });
});

describe("the setTrackSampler operation", () => {
  const wire = (frames = 4) => ({ sampleRate: RATE, channels: [Array.from({ length: frames }, (_, i) => i / frames)] });

  test("sets, changes and clears a sampler as one undoable step each", () => {
    const { project, drums } = song();
    const receipt = applyAndUndo(project, [
      {
        type: "setTrackSampler",
        trackId: drums.id,
        sampler: {
          zones: [
            { id: "kick", audio: wire(), lowNote: 36, highNote: 36 },
            { id: "snare", audio: wire(8), lowNote: 38, highNote: 38 },
          ],
        },
      },
    ]);
    expect(receipt.changedTracks).toContain(drums.id);
    const zone = project.tracks[1].sampler!.zones[0];
    expect(zone.audio.channels[0]).toBeInstanceOf(Float32Array);
    expect(Array.from(zone.audio.channels[0])).toEqual([0, 0.25, 0.5, 0.75]);
    applyAndUndo(project, [{ type: "setTrackSampler", trackId: drums.id, sampler: { zones: [{ id: "kick", lowNote: 35, highNote: 37 }] } }]);
    expect(project.tracks[1].sampler!.zones).toHaveLength(1);
    expect(project.tracks[1].sampler!.zones[0]).toMatchObject({ lowNote: 35, highNote: 37 });
    applyAndUndo(project, [{ type: "setTrackSampler", trackId: drums.id, sampler: null }]);
    expect(project.tracks[1].sampler).toBeNull();
  });

  test("works on a track an earlier operation made", () => {
    const { project } = song();
    apply(project, [
      { type: "addTrack", name: "Pad", kind: "midi", as: "pad" },
      { type: "setTrackSampler", trackId: { fromCopy: "pad" }, sampler: { zones: [{ audio: wire() }] } },
    ]);
    expect(project.tracks.at(-1)!.sampler!.zones).toHaveLength(1);
  });

  test("rejects a bad sampler with the rule in the reason and changes nothing", () => {
    const { project, keys, vocal } = song();
    expect(reject(project, { type: "setTrackSampler", trackId: "nope", sampler: null })).toMatchObject({ code: "track-not-found" });
    expect(reject(project, { type: "setTrackSampler", trackId: keys.id, sampler: 5 })).toMatchObject({ code: "invalid-operation" });
    expect(reject(project, { type: "setTrackSampler", trackId: keys.id, sampler: { zones: [], more: 1 } })).toMatchObject({
      code: "invalid-operation",
    });
    expect(
      reject(project, { type: "setTrackSampler", trackId: keys.id, sampler: { zones: [{ audio: { sampleRate: RATE, channels: [["x"]] } }] } }),
    ).toMatchObject({
      code: "invalid-operation",
      reason: expect.stringContaining("arrays of numbers"),
    });
    expect(reject(project, { type: "setTrackSampler", trackId: keys.id, sampler: { zones: [{ audio: wire(), rootNote: 200 }] } })).toMatchObject({
      code: "edit-failed",
      reason: expect.stringContaining('zone "z1" rootNote'),
    });
    expect(reject(project, { type: "setTrackSampler", trackId: vocal.id, sampler: { zones: [{ audio: wire() }] } })).toMatchObject({
      code: "edit-failed",
      reason: expect.stringContaining("needs a MIDI track"),
    });
    expect(reject(project, { type: "setTrackSampler", trackId: keys.id })).toMatchObject({ code: "invalid-operation" });
  });
});

describe("overview shows zones without samples", () => {
  test("keys, level and length per zone; null for a track without one", () => {
    const { project, keys, drums } = song();
    project.setTrackSampler(drums.id, kit);
    const overview = project.overview();
    expect(overview.tracks.find((track) => track.id === keys.id)!.sampler).toBeNull();
    const zones = overview.tracks.find((track) => track.id === drums.id)!.sampler!.zones;
    expect(zones.map((zone) => [zone.id, zone.name, zone.lowNote, zone.highNote, zone.channels, zone.frames])).toEqual([
      ["kick", "Kick", 36, 36, 1, 240],
      ["snare", "Snare", 38, 38, 2, 360],
      ["hat", undefined, 42, 42, 1, 120],
    ]);
    expect(zones[0].seconds).toBeCloseTo(240 / RATE, 12);
    expect(JSON.stringify(overview)).not.toContain("Float32Array");
    expect(JSON.stringify(overview).length).toBeLessThan(4000);
  });
});

describe("the file", () => {
  const entriesOf = (bytes: Uint8Array) => unzipSync(bytes);

  test("zone audio is stored as WAV entries, not base64, and the state names them", async () => {
    const { project, keys, drums } = song();
    project.setTrackSampler(keys.id, pitched);
    project.setTrackSampler(drums.id, kit);
    const files = entriesOf(saveDawProject(project));
    const wavs = Object.keys(files).filter((path) => path.startsWith("audiorective/sampler/"));
    expect(wavs.sort()).toEqual(
      [
        `audiorective/sampler/${drums.id}/hat.wav`,
        `audiorective/sampler/${drums.id}/kick.wav`,
        `audiorective/sampler/${drums.id}/snare.wav`,
        `audiorective/sampler/${keys.id}/piano.wav`,
      ].sort(),
    );
    for (const path of wavs) expect(strFromU8(files[path].subarray(0, 4))).toBe("RIFF");
    const state = strFromU8(files["audiorective/state.json"]);
    expect(state).toContain('"samplers"');
    // No samples inline: the state is small however long the audio is.
    expect(state.length).toBeLessThan(3000);
    expect(JSON.parse(state).samplers[drums.id].zones[0]).toMatchObject({
      id: "kick",
      lowNote: 36,
      highNote: 36,
      path: `audiorective/sampler/${drums.id}/kick.wav`,
    });
  });

  test("opens with the same zones, sample for sample, and no warning", async () => {
    const { project, keys, drums } = song();
    project.setTrackSampler(keys.id, pitched);
    project.setTrackSampler(drums.id, kit);
    const opened = await openDawProject(saveDawProject(project));
    expect(opened.warnings).toEqual([]);
    for (const [index, track] of project.tracks.entries()) {
      const read = opened.project.tracks[index];
      expect(read.sampler === null).toBe(track.sampler === null);
      if (!track.sampler) continue;
      expect(read.sampler!.zones.length).toBe(track.sampler.zones.length);
      for (const [z, zone] of track.sampler.zones.entries()) {
        const other = read.sampler!.zones[z];
        expect({ ...other, audio: undefined }).toEqual({ ...zone, audio: undefined });
        expect(other.audio.sampleRate).toBe(zone.audio.sampleRate);
        expect(other.audio.channels.map((channel) => Array.from(channel))).toEqual(zone.audio.channels.map((channel) => Array.from(channel)));
      }
    }
    expect(fingerprint(opened.project)).toBe(fingerprint(project));
    opened.project.dispose();
  });

  test("a sampler removed before the next save leaves no WAV behind, also from a file that had it", async () => {
    const { project, keys } = song();
    project.setTrackSampler(keys.id, pitched);
    const opened = await openDawProject(saveDawProject(project));
    opened.project.setTrackSampler(keys.id, null);
    const files = entriesOf(saveDawProject(opened.project));
    expect(Object.keys(files).filter((path) => path.startsWith("audiorective/sampler/"))).toEqual([]);
    expect(JSON.parse(strFromU8(files["audiorective/state.json"])).samplers).toBeUndefined();
    opened.project.dispose();
  });

  test("a sample that cannot be read is skipped with a warning and the other zones stay", async () => {
    const { project, drums } = song();
    project.setTrackSampler(drums.id, kit);
    const files = entriesOf(saveDawProject(project));
    files[`audiorective/sampler/${drums.id}/snare.wav`] = strToU8("not a wav file at all, certainly not forty-four bytes of header");
    delete files[`audiorective/sampler/${drums.id}/hat.wav`];
    const opened = await openDawProject(zipSync(files));
    expect(opened.project.tracks[1].sampler!.zones.map((zone) => zone.id)).toEqual(["kick"]);
    expect(opened.warnings.filter((warning) => warning.includes("sampler"))).toHaveLength(2);
    expect(opened.warnings.join("\n")).toContain("zone snare");
    expect(opened.warnings.join("\n")).toContain("zone hat");
    opened.project.dispose();
  });

  test("a damaged zone row is skipped with a warning", async () => {
    const { project, drums } = song();
    project.setTrackSampler(drums.id, kit);
    const files = entriesOf(saveDawProject(project));
    const state = JSON.parse(strFromU8(files["audiorective/state.json"]));
    state.samplers[drums.id].zones[0].lowNote = 999;
    state.samplers[drums.id].zones[1].path = "../../escape.wav";
    files["audiorective/state.json"] = strToU8(JSON.stringify(state));
    const opened = await openDawProject(zipSync(files));
    expect(opened.warnings.length).toBeGreaterThan(0);
    expect(opened.project.tracks[1].sampler === null || opened.project.tracks[1].sampler!.zones.every((zone) => zone.id === "hat")).toBe(true);
    opened.project.dispose();
  });

  test("the portability report says other DAWs will not hear it, and only when a sampler is saved", () => {
    const { project, keys } = song();
    const says = () => portabilityReport(project).limitations.some((line) => line.includes("saved sampler"));
    expect(says()).toBe(false);
    project.setTrackSampler(keys.id, pitched);
    expect(says()).toBe(true);
    expect(portabilityReport(project).limitations.find((line) => line.includes("saved sampler"))).toContain("another DAW");
  });
});

describe("choke groups", () => {
  const hats: TrackSamplerInput = {
    zones: [
      { id: "closed", audio: audio(120), lowNote: 42, highNote: 42, chokeGroup: "hat" },
      { id: "open", audio: audio(480), lowNote: 46, highNote: 46, chokeGroup: "hat" },
      { id: "kick", audio: audio(240), lowNote: 36, highNote: 36 },
    ],
  };

  test("a zone keeps its chokeGroup; a zone without one has no such field", () => {
    const { project, drums } = song();
    project.setTrackSampler(drums.id, hats);
    const zones = project.tracks[1].sampler!.zones;
    expect(zones.map((zone) => zone.chokeGroup)).toEqual(["hat", "hat", undefined]);
    expect("chokeGroup" in zones[2]).toBe(false);
  });

  test("a group is a string of 1 to 64 letters, digits, - or _, and the error names the zone", () => {
    const { project, drums } = song();
    for (const bad of ["", " ", "a b", "x".repeat(65), 3, null, ["hat"]])
      expect(() => project.setTrackSampler(drums.id, { zones: [{ id: "z", audio: audio(), chokeGroup: bad as string }] })).toThrow(
        /zone "z" chokeGroup/,
      );
    expect(project.tracks[1].sampler).toBeNull();
    project.setTrackSampler(drums.id, { zones: [{ id: "z", audio: audio(), chokeGroup: "Hat_1-b" }] });
    expect(project.tracks[1].sampler!.zones[0].chokeGroup).toBe("Hat_1-b");
  });

  test("changing only a chokeGroup is one undo step and a new version; writing the same group is no version", () => {
    const { project, drums } = song();
    project.setTrackSampler(drums.id, hats);
    const v = version(project);
    const entries = project.cells.historyEntries.value.length;
    project.setTrackSampler(drums.id, {
      zones: hats.zones
        .map((zone) => ({ ...zone, audio: undefined }) as never)
        .map((zone, i) => ({ ...zone, id: hats.zones[i].id, chokeGroup: hats.zones[i].chokeGroup })),
    });
    expect(version(project)).toBe(v);
    expect(project.cells.historyEntries.value).toHaveLength(entries);
    project.edit("Regroup", () =>
      project.setTrackSampler(drums.id, {
        zones: [
          { id: "open", chokeGroup: "cymbal" },
          { id: "closed", chokeGroup: "hat" },
        ],
      }),
    );
    expect(version(project)).not.toBe(v);
    expect(project.tracks[1].sampler!.zones.map((zone) => zone.chokeGroup)).toEqual(["cymbal", "hat"]);
    expect(project.cells.history.value.undo).toBe("Regroup");
    expect(project.undo().status).toBe("applied");
    expect(project.tracks[1].sampler!.zones.map((zone) => zone.chokeGroup)).toEqual(["hat", "hat", undefined]);
    expect(project.redo().status).toBe("applied");
    expect(project.tracks[1].sampler!.zones[0].chokeGroup).toBe("cymbal");
  });

  test("the operation accepts chokeGroup and reports a bad one", () => {
    const { project, drums } = song();
    const wire = { sampleRate: RATE, channels: [[0, 0.5, -0.5]] };
    applyAndUndo(project, [{ type: "setTrackSampler", trackId: drums.id, sampler: { zones: [{ id: "a", audio: wire, chokeGroup: "hat" }] } }]);
    apply(project, [{ type: "setTrackSampler", trackId: drums.id, sampler: { zones: [{ id: "a", audio: wire, chokeGroup: "hat" }] } }]);
    expect(project.tracks[1].sampler!.zones[0].chokeGroup).toBe("hat");
    expect(reject(project, { type: "setTrackSampler", trackId: drums.id, sampler: { zones: [{ id: "a", chokeGroup: 4 }] } })).toMatchObject({
      code: "edit-failed",
      reason: expect.stringContaining('zone "a" chokeGroup'),
    });
  });

  test("overview shows the group on the zone", () => {
    const { project, drums } = song();
    project.setTrackSampler(drums.id, hats);
    const zones = project.overview().tracks.find((track) => track.id === drums.id)!.sampler!.zones;
    expect(zones.map((zone) => zone.chokeGroup)).toEqual(["hat", "hat", undefined]);
    expect(Object.keys(zones[2])).not.toContain("chokeGroup");
  });

  test("the file keeps the group and opens it back", async () => {
    const { project, drums } = song();
    project.setTrackSampler(drums.id, hats);
    const bytes = saveDawProject(project);
    const state = JSON.parse(strFromU8(unzipSync(bytes)["audiorective/state.json"]));
    expect(state.samplers[drums.id].zones.map((zone: { chokeGroup?: string }) => zone.chokeGroup)).toEqual(["hat", "hat", undefined]);
    const opened = await openDawProject(bytes);
    expect(opened.warnings).toEqual([]);
    expect(opened.project.tracks.find((track) => track.name === "Drums")!.sampler!.zones.map((zone) => zone.chokeGroup)).toEqual([
      "hat",
      "hat",
      undefined,
    ]);
  });
});

describe("sustain loops and velocity layers", () => {
  // 960 frames at 48 kHz is exactly 0.02 s.
  const base = { id: "a", audio: audio(960) };
  const seconds = 960 / RATE;
  const withZone = (extra: Record<string, unknown>) => {
    const { project, keys } = song();
    return { project, keys, set: () => project.setTrackSampler(keys.id, { zones: [{ ...base, ...extra }] }) };
  };

  test("a zone keeps the four fields; a zone that sets none has none of them", () => {
    const { project, keys } = song();
    project.setTrackSampler(keys.id, {
      zones: [
        { ...base, loopStart: 0.005, loopEnd: seconds, lowVelocity: 0.25, highVelocity: 0.75 },
        { id: "plain", audio: audio(480) },
      ],
    });
    const [looped, plain] = project.tracks[0].sampler!.zones;
    expect(looped).toMatchObject({ loopStart: 0.005, loopEnd: seconds, lowVelocity: 0.25, highVelocity: 0.75 });
    for (const field of ["loopStart", "loopEnd", "lowVelocity", "highVelocity"]) expect(field in plain).toBe(false);
  });

  test("refuses a loop with one bound, an empty or backwards loop, and a loop beyond the sample, naming the zone", () => {
    expect(() => withZone({ loopStart: 0.005 }).set()).toThrow(/zone "a" needs both loopStart and loopEnd/);
    expect(() => withZone({ loopEnd: 0.01 }).set()).toThrow(/needs both loopStart and loopEnd/);
    expect(() => withZone({ loopStart: 0.01, loopEnd: 0.01 }).set()).toThrow(/zone "a" loopStart 0.01 must be below loopEnd/);
    expect(() => withZone({ loopStart: 0.015, loopEnd: 0.01 }).set()).toThrow(/must be below loopEnd/);
    expect(() => withZone({ loopStart: 0, loopEnd: seconds + 0.001 }).set()).toThrow(/zone "a" loopEnd .* beyond the end of the sample/);
    expect(() => withZone({ loopStart: -0.1, loopEnd: 0.01 }).set()).toThrow(/zone "a" loopStart must be seconds/);
    expect(() => withZone({ loopStart: 0, loopEnd: Number.NaN }).set()).toThrow(/loopEnd must be seconds/);
    expect(() => withZone({ loopStart: "0", loopEnd: 0.01 }).set()).toThrow(/loopStart must be seconds/);
    expect(() => withZone({ loopStart: 0, loopEnd: seconds }).set()).not.toThrow();
  });

  test("refuses velocities outside 0 to 1, not numbers, or a low above the high", () => {
    expect(() => withZone({ lowVelocity: -0.1 }).set()).toThrow(/zone "a" lowVelocity must be a velocity from 0 to 1/);
    expect(() => withZone({ highVelocity: 1.01 }).set()).toThrow(/zone "a" highVelocity must be a velocity from 0 to 1/);
    expect(() => withZone({ highVelocity: Number.NaN }).set()).toThrow(/highVelocity/);
    expect(() => withZone({ lowVelocity: "0.2" }).set()).toThrow(/lowVelocity/);
    expect(() => withZone({ lowVelocity: 0.6, highVelocity: 0.5 }).set()).toThrow(/zone "a" lowVelocity 0.6 is above highVelocity 0.5/);
    expect(() => withZone({ lowVelocity: 0.6 }).set()).not.toThrow();
    expect(() => withZone({ highVelocity: 0 }).set()).not.toThrow();
    expect(() => withZone({ lowVelocity: 0.5, highVelocity: 0.5 }).set()).not.toThrow();
  });

  test("a failed write changes nothing", () => {
    const { project, keys } = song();
    project.setTrackSampler(keys.id, pitched);
    const before = fingerprint(project);
    expect(() => project.setTrackSampler(keys.id, { zones: [{ ...base, loopStart: 0.01 }] })).toThrow();
    expect(fingerprint(project)).toBe(before);
  });

  test("a zone named by id without audio keeps its sample and the loop is checked against it", () => {
    const { project, keys } = song();
    project.setTrackSampler(keys.id, { zones: [base] });
    project.setTrackSampler(keys.id, { zones: [{ id: "a", loopStart: 0, loopEnd: 0.01, lowVelocity: 0.5 }] });
    expect(project.tracks[0].sampler!.zones[0]).toMatchObject({ loopStart: 0, loopEnd: 0.01, lowVelocity: 0.5 });
    expect(project.tracks[0].sampler!.zones[0].audio.channels[0]).toHaveLength(960);
    expect(() => project.setTrackSampler(keys.id, { zones: [{ id: "a", loopStart: 0, loopEnd: 0.5 }] })).toThrow(/beyond the end/);
  });

  test("changing only a loop or a velocity is one Undo step and a new version; the same values change nothing", () => {
    for (const change of [{ loopStart: 0.002, loopEnd: 0.01 }, { lowVelocity: 0.3 }, { highVelocity: 0.9 }]) {
      const { project, keys } = song();
      project.setTrackSampler(keys.id, { zones: [base] });
      applyAndUndo(project, [{ type: "setTrackSampler", trackId: keys.id, sampler: { zones: [{ id: "a", ...change }] } }]);
      expect(project.tracks[0].sampler!.zones[0]).toMatchObject(change);
    }
    const { project, keys } = song();
    project.setTrackSampler(keys.id, { zones: [base] });
    project.edit("loop", () => project.setTrackSampler(keys.id, { zones: [{ id: "a", loopStart: 0.002, loopEnd: 0.01 }] }));
    const looped = version(project);
    project.setTrackSampler(keys.id, { zones: [{ id: "a", loopStart: 0.002, loopEnd: 0.01 }] });
    expect(version(project)).toEqual(looped);
    project.undo();
    expect("loopStart" in project.tracks[0].sampler!.zones[0]).toBe(false);
  });

  test("the operation accepts the fields and reports a bad one with the rule", () => {
    const { project, keys } = song();
    const wire = { sampleRate: RATE, channels: [Array.from({ length: 960 }, (_, i) => Math.sin(i / 10))] };
    applyAndUndo(project, [
      {
        type: "setTrackSampler",
        trackId: keys.id,
        sampler: { zones: [{ id: "a", audio: wire, loopStart: 0.004, loopEnd: 0.016, highVelocity: 0.5 }] },
      },
    ]);
    apply(project, [
      {
        type: "setTrackSampler",
        trackId: keys.id,
        sampler: { zones: [{ id: "a", audio: wire, loopStart: 0.004, loopEnd: 0.016, highVelocity: 0.5 }] },
      },
    ]);
    expect(project.tracks[0].sampler!.zones[0]).toMatchObject({ loopStart: 0.004, loopEnd: 0.016, highVelocity: 0.5 });
    expect(reject(project, { type: "setTrackSampler", trackId: keys.id, sampler: { zones: [{ id: "a", loopStart: 0.004 }] } })).toMatchObject({
      code: "edit-failed",
      reason: expect.stringContaining("needs both loopStart and loopEnd"),
    });
    expect(reject(project, { type: "setTrackSampler", trackId: keys.id, sampler: { zones: [{ id: "a", lowVelocity: 2 }] } })).toMatchObject({
      code: "edit-failed",
      reason: expect.stringContaining('zone "a" lowVelocity'),
    });
    expect(reject(project, { type: "setTrackSampler", trackId: keys.id, sampler: { zones: [{ id: "a", loopStart: 0, loopEnd: 5 }] } })).toMatchObject(
      {
        reason: expect.stringContaining("beyond the end"),
      },
    );
  });

  test("overview shows the fields on the zone that has them only", () => {
    const { project, keys } = song();
    project.setTrackSampler(keys.id, {
      zones: [
        { ...base, loopStart: 0.004, loopEnd: 0.016, lowVelocity: 0.5 },
        { id: "b", audio: audio(480) },
      ],
    });
    const [a, b] = project.overview().tracks.find((track) => track.id === keys.id)!.sampler!.zones;
    expect(a).toMatchObject({ loopStart: 0.004, loopEnd: 0.016, lowVelocity: 0.5 });
    expect(Object.keys(a)).not.toContain("highVelocity");
    for (const field of ["loopStart", "loopEnd", "lowVelocity", "highVelocity"]) expect(Object.keys(b)).not.toContain(field);
  });

  test("the file writes the fields only where set, opens them back, and an older file opens unchanged", async () => {
    const { project, keys, drums } = song();
    project.setTrackSampler(keys.id, {
      zones: [
        { ...base, loopStart: 0.004, loopEnd: 0.016, lowVelocity: 0.25, highVelocity: 0.75 },
        { id: "b", audio: audio(480) },
      ],
    });
    project.setTrackSampler(drums.id, kit);
    const bytes = saveDawProject(project);
    const state = JSON.parse(strFromU8(unzipSync(bytes)["audiorective/state.json"]));
    expect(state.samplers[keys.id].zones[0]).toMatchObject({ loopStart: 0.004, loopEnd: 0.016, lowVelocity: 0.25, highVelocity: 0.75 });
    for (const zone of [state.samplers[keys.id].zones[1], ...state.samplers[drums.id].zones])
      for (const field of ["loopStart", "loopEnd", "lowVelocity", "highVelocity"]) expect(field in zone).toBe(false);
    const opened = await openDawProject(bytes);
    expect(opened.warnings).toEqual([]);
    expect(opened.project.tracks[0].sampler!.zones[0]).toMatchObject({ loopStart: 0.004, loopEnd: 0.016, lowVelocity: 0.25, highVelocity: 0.75 });
    expect(fingerprint(opened.project)).toBe(fingerprint(project));
    opened.project.dispose();

    // A file written by code that knew none of the four fields: state rows without them.
    const old = saveDawProject(
      (() => {
        const p = song();
        p.project.setTrackSampler(p.keys.id, pitched);
        return p.project;
      })(),
    );
    const files = unzipSync(old);
    expect(strFromU8(files["audiorective/state.json"])).not.toMatch(/loopStart|lowVelocity|highVelocity|loopEnd/);
    const reopened = await openDawProject(old);
    expect(reopened.warnings).toEqual([]);
    const zone = reopened.project.tracks[0].sampler!.zones[0];
    for (const field of ["loopStart", "loopEnd", "lowVelocity", "highVelocity"]) expect(field in zone).toBe(false);
    reopened.project.dispose();
  });

  test("a file whose loop does not fit its sample skips that sampler with a warning instead of failing", async () => {
    const { project, keys } = song();
    project.setTrackSampler(keys.id, { zones: [{ ...base, loopStart: 0.004, loopEnd: 0.016 }] });
    const files = unzipSync(saveDawProject(project));
    const state = JSON.parse(strFromU8(files["audiorective/state.json"]));
    state.samplers[keys.id].zones[0].loopEnd = 3;
    files["audiorective/state.json"] = strToU8(JSON.stringify(state));
    const opened = await openDawProject(zipSync(files));
    expect(opened.warnings.join("\n")).toMatch(/Invalid Audiorective sampler/);
    expect(opened.project.tracks[0].sampler).toBeNull();
    opened.project.dispose();
  });
});
