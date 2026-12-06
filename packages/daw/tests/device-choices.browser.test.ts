import { decode } from "@toon-format/toon";
import { afterEach, describe, expect, test } from "vitest";
import { Project, Workspace, openWorkspace, effectDeviceId, saveWorkspace } from "../src";
import { mcpTools, type McpToolResult } from "../src/mcp";

const cleanups: Array<() => unknown> = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

async function start() {
  const project = new Project({ bpm: 120 });
  const track = project.addTrack("A", "audio");
  project.setTrackEffects(track.id, [{ id: "lp", type: "filter", enabled: true, wet: 1, mode: "lowpass", frequency: 1000, q: 1 }]);
  const context = new AudioContext({ sampleRate: 48_000, latencyHint: "interactive" });
  const workspace = await Workspace.create(context, project);
  cleanups.push(async () => {
    workspace.dispose();
    project.dispose();
    await context.close();
  });
  return { project, workspace, context, id: effectDeviceId(track.id, "lp") };
}
const call = (workspace: Workspace, name: string, args: unknown): Promise<McpToolResult> | McpToolResult =>
  mcpTools(workspace)
    .find((tool) => tool.name === name)!
    .call(args);

describe("choice parameters through the MCP", () => {
  test("read_device_params lists the filter mode as a choice row; apply_edits switches it by label and refuses a bad one", async () => {
    const { project, workspace, id } = await start();
    const read = decode((await call(workspace, "read_device_params", { deviceId: id })).content) as {
      parameters: Array<{ id: string; value: number; text?: string; choices?: string[] }>;
    };
    expect(read.parameters.find((row) => row.id === "mode")).toMatchObject({ value: 0, text: "lowpass", choices: ["lowpass", "highpass"] });
    expect(read.parameters.find((row) => row.id === "frequency")).not.toHaveProperty("choices");
    const set = await call(workspace, "apply_edits", {
      expectedVersion: project.cells.version.value,
      label: "Highpass",
      ops: [{ type: "setDeviceParameter", deviceId: id, parameterId: "mode", value: "highpass", expectedValue: "lowpass" }],
    });
    expect(JSON.parse(set.content)).toMatchObject({ status: "applied" });
    expect(project.tracks[0].effects[0]).toMatchObject({ mode: "highpass" });
    const bad = await call(workspace, "apply_edits", {
      expectedVersion: project.cells.version.value,
      label: "Bad",
      ops: [{ type: "setDeviceParameter", deviceId: id, parameterId: "mode", value: "notch" }],
    });
    expect(JSON.parse(bad.content)).toMatchObject({ status: "rejected", opIndex: 0 });
    expect(bad.content).toContain("takes one of the choices: lowpass, highpass");
    expect(project.tracks[0].effects[0]).toMatchObject({ mode: "highpass" });
    const tools = mcpTools(workspace);
    expect(tools.find((tool) => tool.name === "read_device_params")!.description).toContain("choices");
  });

  test("the chosen mode reaches the live filter and survives a workspace save and reopen", async () => {
    const { project, workspace, context } = await start();
    project.edit("Highpass", () => project.setDeviceParameter(effectDeviceId(project.tracks[0].id, "lp"), "mode", "highpass"));
    await workspace.sync?.();
    const bytes = await saveWorkspace(workspace);
    const reopened = await openWorkspace(context, bytes);
    cleanups.push(() => reopened.dispose());
    expect(reopened.project.tracks[0].effects[0]).toMatchObject({ mode: "highpass" });
    expect(reopened.deviceParameters(effectDeviceId(reopened.project.tracks[0].id, "lp")).find((row) => row.id === "mode")).toMatchObject({
      value: 1,
      text: "highpass",
    });
  });
});
