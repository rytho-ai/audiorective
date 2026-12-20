/** The per-part notation choice: stored in the song, one undo step per author, refused for drums, and visible to the agent. */
import { describe, expect, it } from "vitest";
import { readParts } from "@audiorective/daw/score";
import { AGENT, YOU } from "../src/authors";
import { agentTools } from "../src/agent-bridge";
import {
  notationExt,
  notationMetadata,
  notationOf,
  notationWords,
  offersNumbered,
  readNotationMetadata,
  staffKey,
  staffNotations,
} from "../src/notation";
import { exportScore, importScore } from "@audiorective/daw/score";
import { Project } from "@audiorective/daw/project";
import { importMusicXml } from "@audiorective/score/musicxml";
import { appRegistry } from "../src/app-marks";
import { instrumentName } from "../src/names";
import { scoreApp } from "./harness/score-app";

describe("notation of a part", () => {
  it("is the staff until chosen, then numbered or both, and each choice is one undo step of its author", () => {
    const { project } = scoreApp("satb");
    const [s, a] = readParts(project);
    expect(notationOf(project, s.trackId)).toBe("staff");
    project.edit("n", () => void project.operations.call("score.setNotation", { clipId: s.clipId, notation: "numbered" }), { author: YOU });
    project.edit("n", () => void project.operations.call("score.setNotation", { clipId: a.clipId, notation: "both" }), { author: AGENT });
    expect(project.extension(notationExt).value).toEqual({ [s.trackId]: "numbered", [a.trackId]: "both" });
    project.undo({ author: AGENT });
    expect(project.extension(notationExt).value).toEqual({ [s.trackId]: "numbered" });
    project.edit("n", () => void project.operations.call("score.setNotation", { clipId: s.clipId, notation: "staff" }), { author: YOU });
    expect(project.extension(notationExt).value).toEqual({});
  });

  it("is refused for a drum part, and drums do not offer it", () => {
    const { project } = scoreApp("rock");
    const drums = readParts(project).find((p) => p.instrument === "drums")!;
    expect(offersNumbered("drums")).toBe(false);
    expect(offersNumbered("guitar")).toBe(true);
    expect(() => project.operations.call("score.setNotation", { clipId: drums.clipId, notation: "numbered" })).toThrow(/scale degrees/);
  });

  it("is named in score_status and the agent can set it through run_operation", async () => {
    const { project } = scoreApp();
    const tools = agentTools({ project, mode: () => "live", proposals: { propose: () => {} }, save: () => {} });
    const call = (name: string, args: unknown = {}) => tools.find((t) => t.name === name)!.call(args);
    const flute = readParts(project)[0].clipId;
    expect(((await call("score_status")).data as { parts: string }).parts).not.toContain("notation");
    const res = await call("run_operation", { name: "score.setNotation", args: { clipId: 0, notation: "numbered" } });
    expect(res.isError).toBeFalsy();
    expect(((await call("score_status")).data as { parts: string }).parts).toContain(`${flute}, notation numbered`);
    expect((await call("score_guide")).content).toContain("notation numbered");
  });
});

describe("notation of one staff of a part", () => {
  const piano = () => {
    const { project } = scoreApp("piano");
    const [p] = readParts(project);
    const set = (args: object, author = YOU) =>
      project.edit("n", () => void project.operations.call("score.setNotation", { clipId: p.clipId, ...args }), { author });
    return { project, p, set, value: () => project.extension(notationExt).value };
  };

  it("numbers only the right hand and stores it under the staff's own key", () => {
    const { project, p, set, value } = piano();
    set({ notation: "numbered", staff: 0 });
    expect(value()).toEqual({ [staffKey(p.trackId, 0)]: "numbered" });
    expect(staffNotations(value(), p.trackId, p.instrument)).toEqual(["numbered", "staff"]);
    expect(notationOf(project, p.trackId, 0)).toBe("numbered");
    expect(notationOf(project, p.trackId, 1)).toBe("staff");
    set({ notation: "both", staff: 1 });
    expect(value()).toEqual({ [staffKey(p.trackId, 0)]: "numbered", [staffKey(p.trackId, 1)]: "both" });
  });

  it("folds back to the one whole-part key when both hands agree, and to nothing when both are on the staff", () => {
    const { p, set, value } = piano();
    set({ notation: "numbered", staff: 0 });
    set({ notation: "numbered", staff: 1 });
    expect(value()).toEqual({ [p.trackId]: "numbered" });
    set({ notation: "staff", staff: 0 });
    expect(value()).toEqual({ [staffKey(p.trackId, 1)]: "numbered" });
    set({ notation: "staff", staff: 1 });
    expect(value()).toEqual({});
  });

  it("reads a song saved before staves had their own choice: the whole-part key means every staff", () => {
    const { project, p, set, value } = piano();
    project.extension(notationExt).set({ [p.trackId]: "both" });
    expect(staffNotations(value(), p.trackId, p.instrument)).toEqual(["both", "both"]);
    set({ notation: "staff", staff: 1 });
    expect(value()).toEqual({ [staffKey(p.trackId, 0)]: "both" });
    const saved = {
      [p.trackId]: "numbered",
      [staffKey(p.trackId, 1)]: "both",
      "x#bad": "numbered",
      [`${p.trackId}#x`]: "both",
      [p.trackId + "2"]: "plaid",
    };
    expect(notationExt.validate?.(saved, 1)).toEqual({ [p.trackId]: "numbered", [staffKey(p.trackId, 1)]: "both" });
    expect(project).toBeTruthy();
  });

  it("without `staff` changes every staff of the part, replacing the per-staff choices", () => {
    const { p, set, value } = piano();
    set({ notation: "numbered", staff: 0 });
    set({ notation: "both" });
    expect(value()).toEqual({ [p.trackId]: "both" });
    set({ notation: "staff" });
    expect(value()).toEqual({});
  });

  it("keeps each author's undo: the agent's staff change undoes alone, the person's stays", () => {
    const { p, set, project, value } = piano();
    set({ notation: "numbered", staff: 0 }, YOU);
    set({ notation: "numbered", staff: 1 }, AGENT);
    expect(value()).toEqual({ [p.trackId]: "numbered" });
    project.undo({ author: AGENT });
    expect(value()).toEqual({ [staffKey(p.trackId, 0)]: "numbered" });
    project.undo({ author: YOU });
    expect(value()).toEqual({});
  });

  it("refuses a staff that does not exist, a tab staff and a drum part, and ignores a tab staff in a stored value", () => {
    const { project, set } = piano();
    expect(() => set({ notation: "numbered", staff: 2 })).toThrow(/staff must be 0 to 1/);
    expect(() => set({ notation: "numbered", staff: -1 })).toThrow(/staff must be/);
    const guitar = scoreApp("guitar").project;
    const [g] = readParts(guitar);
    expect(() => guitar.operations.call("score.setNotation", { clipId: g.clipId, notation: "numbered", staff: 1 })).toThrow(/tab staff/);
    guitar.operations.call("score.setNotation", { clipId: g.clipId, notation: "numbered", staff: 0 });
    expect(guitar.extension(notationExt).value).toEqual({ [g.trackId]: "numbered" });
    expect(staffNotations({ [g.trackId]: "numbered" }, g.trackId, g.instrument)).toEqual(["numbered", "staff"]);
    expect(project).toBeTruthy();
  });

  it("is told to the agent per staff, and the guide says how to set it", async () => {
    const { project, p, set } = piano();
    const tools = agentTools({ project, mode: () => "live", proposals: { propose: () => {} }, save: () => {} });
    const call = (name: string, args: unknown = {}) => tools.find((t) => t.name === name)!.call(args);
    set({ notation: "numbered", staff: 0 });
    expect(((await call("score_status")).data as { parts: string }).parts).toContain(`${p.clipId}, notation staff 0 numbered / staff 1 staff`);
    expect(notationWords({ [p.trackId]: "both" }, p.trackId, p.instrument)).toBe("both");
    expect(notationWords({}, p.trackId, p.instrument)).toBe("");
    const guide = (await call("score_guide")).content as string;
    expect(guide).toContain("right hand");
    expect(guide).toContain("staff?");
    const res = await call("run_operation", { name: "score.setNotation", args: { clipId: 0, notation: "staff", staff: 0 } });
    expect(res.isError).toBeFalsy();
  });
});

describe("the notation choice in MusicXML", () => {
  const field = (xml: string, name: string) =>
    new RegExp(`<miscellaneous-field name="${name.replace(/\./g, "\\.")}">([^<]*)</miscellaneous-field>`).exec(xml)?.[1];
  const env = { registry: appRegistry(), beatsPerSecond: 2, instrumentName };

  it("writes one miscellaneous field per staff that is off the five-line staff, with the part id and the staff from 1", () => {
    const { project, p } = (() => {
      const { project } = scoreApp("piano");
      return { project, p: readParts(project)[0] };
    })();
    project.extension(notationExt).set({ [staffKey(p.trackId, 0)]: "numbered" });
    const { xml } = exportScore(project, { metadata: notationMetadata });
    expect(field(xml, "audiorective:notation.P1.1")).toBe("numbered");
    expect(xml).not.toContain("audiorective:notation.P1.2");
    project.extension(notationExt).set({ [p.trackId]: "both" });
    const both = exportScore(project, { metadata: notationMetadata }).xml;
    expect([field(both, "audiorective:notation.P1.1"), field(both, "audiorective:notation.P1.2")]).toEqual(["both", "both"]);
    project.extension(notationExt).set({});
    expect(exportScore(project, { metadata: notationMetadata }).xml).not.toContain("audiorective");
  });

  it("reads it back into each imported part, replacing whatever the song held before", () => {
    const a = scoreApp("satb").project;
    const parts = readParts(a);
    a.extension(notationExt).set({ [parts[0].trackId]: "numbered", [parts[2].trackId]: "both" });
    const xml = exportScore(a, { metadata: notationMetadata }).xml;
    const b = new Project({ title: "blank", bpm: 100, signature: [4, 4] });
    b.extension(notationExt).set({ stale: "numbered" });
    importScore(b, xml, { env, readMetadata: readNotationMetadata });
    const back = readParts(b);
    expect(b.extension(notationExt).value).toEqual({ [back[0].trackId]: "numbered", [back[2].trackId]: "both" });
  });

  it("round-trips a piano with only the right hand numbered, and a file without the fields stays on the staff", () => {
    const a = scoreApp("piano").project;
    const [p] = readParts(a);
    a.extension(notationExt).set({ [staffKey(p.trackId, 0)]: "numbered" });
    const xml = exportScore(a, { metadata: notationMetadata }).xml;
    const b = new Project({ title: "blank", bpm: 100, signature: [4, 4] });
    importScore(b, xml, { env, readMetadata: readNotationMetadata });
    const [q] = readParts(b);
    expect(staffNotations(b.extension(notationExt).value, q.trackId, q.instrument)).toEqual(["numbered", "staff"]);
    importScore(b, exportScore(a).xml, { env, readMetadata: readNotationMetadata });
    expect(b.extension(notationExt).value).toEqual({});
    expect(importMusicXml(xml).doc.metadata).toEqual({ "audiorective:notation.P1.1": "numbered" });
  });

  it("ignores a field for a part or staff the file does not have, a tab staff and an unknown value", () => {
    const a = scoreApp("guitar").project;
    const xml = exportScore(a, {
      metadata: () => ({
        "audiorective:notation.P1.1": "numbered",
        "audiorective:notation.P1.2": "numbered",
        "audiorective:notation.P9.1": "numbered",
        "audiorective:notation.P1.x": "numbered",
        "audiorective:notation.P1.3": "bold",
        "other:thing": "kept by the file only",
      }),
    }).xml;
    const b = new Project({ title: "blank", bpm: 100, signature: [4, 4] });
    importScore(b, xml, { env, readMetadata: readNotationMetadata });
    const [g] = readParts(b);
    expect(b.extension(notationExt).value).toEqual({ [g.trackId]: "numbered" });
  });
});
