/** The per-part notation choice: stored in the song, one undo step per author, refused for drums, and visible to the agent. */
import { describe, expect, it } from "vitest";
import { readParts } from "@audiorective/daw/score";
import { AGENT, YOU } from "../src/authors";
import { agentTools } from "../src/agent-bridge";
import { notationExt, notationOf, offersNumbered } from "../src/notation";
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
