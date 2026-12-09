import { describe, expect, test } from "vitest";
import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import { openDawProject, Project, saveDawProject } from "../src";

const names = (project: Project) => project.tracks.map((track) => track.name);
const setup = () => {
  const project = new Project({ bpm: 120 });
  const a = project.addTrack("A", "audio");
  const b = project.addTrack("B", "midi");
  const c = project.addTrack("C", "bus", { busRole: "submix" });
  const d = project.addTrack("D", "audio");
  return { project, a, b, c, d };
};

describe("track colour", () => {
  test("a new track has no colour; set normalises case, clear returns to null", () => {
    const { project, a } = setup();
    expect(a.color).toBeNull();
    project.setTrackColor(a.id, "#E5484D");
    expect(project.tracks[0].color).toBe("#e5484d");
    project.setTrackColor(a.id, null);
    expect(project.tracks[0].color).toBeNull();
    expect(project.addTrack("E", "audio", { color: "#ABCDEF" }).color).toBe("#abcdef");
  });

  test("anything but #rrggbb or null throws a RangeError and changes nothing", () => {
    const { project, a } = setup();
    const before = project.tracks;
    for (const color of ["red", "#fff", "#12345", "#1234567", "e5484d", "#gggggg", "", 5 as never, undefined as never])
      expect(() => project.setTrackColor(a.id, color)).toThrow(RangeError);
    expect(() => project.setTrackColor(a.id, "rgb(1,2,3)")).toThrow(/#rrggbb/);
    expect(() => project.setTrackColor("nope", "#000000")).toThrow(RangeError);
    expect(() => project.addTrack("E", "audio", { color: "blue" })).toThrow(RangeError);
    expect(project.tracks).toBe(before);
  });

  test("one undoable step; redo brings it back; setting the same colour records nothing", () => {
    const { project, a } = setup();
    project.edit("Colour", () => project.setTrackColor(a.id, "#112233"));
    project.edit("Same", () => project.setTrackColor(a.id, "#112233"));
    expect(project.cells.history.value.undo).toBe("Colour");
    expect(project.undo().status).toBe("applied");
    expect(project.tracks[0].color).toBeNull();
    expect(project.redo().status).toBe("applied");
    expect(project.tracks[0].color).toBe("#112233");
  });

  test("two authors' colours on different tracks undo independently; a later colour on the same track blocks the older undo", () => {
    const { project, a, b } = setup();
    project.edit("ann colours A", () => project.setTrackColor(a.id, "#111111"), { author: "ann" });
    project.edit("bob colours B", () => project.setTrackColor(b.id, "#222222"), { author: "bob" });
    expect(project.undo({ author: "ann" }).status).toBe("applied");
    expect(project.tracks.map((track) => track.color)).toEqual([null, "#222222", null, null]);
    project.edit("ann colours A", () => project.setTrackColor(a.id, "#111111"), { author: "ann" });
    project.edit("bob recolours A", () => project.setTrackColor(a.id, "#333333"), { author: "bob" });
    expect(project.undo({ author: "ann" }).status).toBe("conflict");
    expect(project.tracks[0].color).toBe("#333333");
  });
});

describe("moveTrack", () => {
  test("moves down, up and to both ends; the index is the position after the move", () => {
    const { project, a, b, c, d } = setup();
    project.moveTrack(a.id, 2);
    expect(names(project)).toEqual(["B", "C", "A", "D"]);
    project.moveTrack(d.id, 0);
    expect(names(project)).toEqual(["D", "B", "C", "A"]);
    project.moveTrack(d.id, 3);
    expect(names(project)).toEqual(["B", "C", "A", "D"]);
    project.moveTrack(c.id, 1);
    expect(names(project)).toEqual(["B", "C", "A", "D"]);
    project.moveTrack(b.id, 1);
    expect(names(project)).toEqual(["C", "B", "A", "D"]);
  });

  test("an unknown track or an index outside 0..length-1 throws a RangeError and changes nothing", () => {
    const { project, a } = setup();
    const before = project.tracks;
    for (const index of [-1, 4, 1.5, NaN]) expect(() => project.moveTrack(a.id, index)).toThrow(RangeError);
    expect(() => project.moveTrack(a.id, 4)).toThrow(/0 to 3/);
    expect(() => project.moveTrack("nope", 0)).toThrow(RangeError);
    expect(project.tracks).toBe(before);
  });

  test("the same position is no change and records no history", () => {
    const { project, b } = setup();
    project.edit("Stay", () => project.moveTrack(b.id, 1));
    expect(project.cells.history.value.undo).toBeUndefined();
  });

  test("one undoable step: undo and redo restore the order; routing and clips follow the IDs", () => {
    const { project, a, b, c } = setup();
    project.setTrackRouting(a.id, { outputBusId: c.id, sends: [] });
    project.edit("Reorder", () => project.moveTrack(c.id, 0));
    expect(names(project)).toEqual(["C", "A", "B", "D"]);
    expect(project.tracks[1].routing.outputBusId).toBe(c.id);
    expect(project.undo().status).toBe("applied");
    expect(names(project)).toEqual(["A", "B", "C", "D"]);
    expect(project.redo().status).toBe("applied");
    expect(names(project)).toEqual(["C", "A", "B", "D"]);
    project.edit("Reorder back", () => project.moveTrack(b.id, 0));
    expect(project.undo().status).toBe("applied");
    expect(names(project)).toEqual(["C", "A", "B", "D"]);
  });

  test("a move and a colour in one edit undo together", () => {
    const { project, a } = setup();
    project.edit("Both", () => {
      project.setTrackColor(a.id, "#445566");
      project.moveTrack(a.id, 3);
    });
    expect(names(project)).toEqual(["B", "C", "D", "A"]);
    project.undo();
    expect(names(project)).toEqual(["A", "B", "C", "D"]);
    expect(project.tracks[0].color).toBeNull();
  });

  test("undo leaves tracks added after the move alone, and refuses when someone else reordered since", () => {
    const { project, a } = setup();
    project.edit("Move A", () => project.moveTrack(a.id, 3), { author: "ann" });
    project.addTrack("E", "audio");
    expect(project.undo({ author: "ann" }).status).toBe("applied");
    expect(names(project)).toEqual(["A", "B", "C", "D", "E"]);
    project.redo({ author: "ann" });
    project.edit("Move D", () => project.moveTrack(project.tracks[0].id, 1), { author: "bob" });
    expect(project.undo({ author: "ann" }).status).toBe("conflict");
  });

  test("moving a track changes the track list that readers see (tracked)", () => {
    const { project, a } = setup();
    const seen: string[][] = [];
    const stop = project.cells.revision.subscribe(() => seen.push(names(project)));
    project.moveTrack(a.id, 3);
    stop();
    expect(seen.at(-1)).toEqual(["B", "C", "D", "A"]);
  });
});

describe("DAWproject", () => {
  const xmlOf = (bytes: Uint8Array) => strFromU8(unzipSync(bytes)["project.xml"]);
  const reopen = (project: Project) => openDawProject(saveDawProject(project));

  test("colour and order round trip, and a song without colour writes and opens none", () => {
    const { project, a, b, c } = setup();
    project.setTrackColor(a.id, "#E5484D");
    project.setTrackColor(c.id, "#00aa11");
    project.moveTrack(b.id, 3);
    const saved = saveDawProject(project);
    expect(xmlOf(saved)).toContain('color="#e5484d"');
    const { project: reopened, warnings } = openDawProject(saved);
    expect(warnings).toEqual([]);
    expect(names(reopened)).toEqual(["A", "C", "D", "B"]);
    expect(reopened.tracks.map((track) => track.color)).toEqual(["#e5484d", "#00aa11", null, null]);
    const again = reopen(reopened).project;
    expect(again.tracks.map((track) => [track.name, track.color])).toEqual(reopened.tracks.map((track) => [track.name, track.color]));
    const plain = setup().project;
    expect(xmlOf(saveDawProject(plain))).not.toContain("color=");
    expect(reopen(plain).project.tracks.map((track) => track.color)).toEqual([null, null, null, null]);
  });

  test("a Track colour that is not #rrggbb is not carried and is listed in the warnings", () => {
    const files = unzipSync(saveDawProject(setup().project));
    files["project.xml"] = strToU8(xmlOf(zipSync(files)).replace('<Track id="track1"', '<Track color="orange" id="track1"'));
    const { project, warnings } = openDawProject(zipSync(files));
    expect(project.tracks[0].color).toBeNull();
    expect(warnings.join(" ")).toContain("Track colour");
  });

  test("an opened file saved again keeps its order and picks up a later move and colour", () => {
    const opened = reopen(setup().project).project;
    opened.setTrackColor(opened.tracks[0].id, "#abcdef");
    opened.moveTrack(opened.tracks[3].id, 0);
    const back = reopen(opened).project;
    expect(back.tracks.map((track) => [track.name, track.color])).toEqual([
      ["D", null],
      ["A", "#abcdef"],
      ["B", null],
      ["C", null],
    ]);
    // a moved colour edit on an already-coloured track rewrites the file's attribute
    back.setTrackColor(back.tracks[1].id, null);
    expect(reopen(back).project.tracks[1].color).toBeNull();
  });
});
