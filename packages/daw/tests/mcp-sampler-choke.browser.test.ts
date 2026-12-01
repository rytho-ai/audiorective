import { decode } from "@toon-format/toon";
import { afterEach, describe, expect, test } from "vitest";
import { Project, Workspace } from "../src";
import { mcpTools, type McpToolResult } from "../src/mcp";

/** A saved sampler's choke groups through the page tools: apply_edits takes them and read_project shows them. */
const RATE = 48_000;
const cleanups: Array<() => Promise<void> | void> = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

describe("choke groups through the tools", () => {
  test("setTrackSampler takes chokeGroup and read_project lists it per zone", async () => {
    const project = new Project({ bpm: 120 });
    const kit = project.addTrack("Kit", "midi");
    const context = new AudioContext({ sampleRate: RATE });
    const workspace = await Workspace.create(context, project);
    cleanups.push(async () => {
      workspace.dispose();
      project.dispose();
      await context.close();
    });
    const tools = mcpTools(workspace);
    const call = (name: string, args: unknown): Promise<McpToolResult> => tools.find((tool) => tool.name === name)!.call(args);
    const audio = { sampleRate: RATE, channels: [[0, 0.5, -0.5, 0.25]] };
    const receipt = JSON.parse(
      (
        await call("apply_edits", {
          expectedVersion: project.cells.version.value,
          label: "Hats",
          ops: [
            {
              type: "setTrackSampler",
              trackId: kit.id,
              sampler: {
                zones: [
                  { id: "closed", audio, lowNote: 42, highNote: 42, chokeGroup: "hat" },
                  { id: "open", audio, lowNote: 46, highNote: 46, chokeGroup: "hat" },
                  { id: "kick", audio, lowNote: 36, highNote: 36 },
                ],
              },
            },
          ],
        })
      ).content,
    );
    expect(receipt.status).toBe("applied");
    const view = decode((await call("read_project", {})).content) as {
      tracks: Array<{ sampler?: { zones: Array<{ id: string; chokeGroup?: string }> } }>;
    };
    expect(view.tracks[0].sampler!.zones.map((zone) => [zone.id, zone.chokeGroup])).toEqual([
      ["closed", "hat"],
      ["open", "hat"],
      ["kick", undefined],
    ]);
  });
});
