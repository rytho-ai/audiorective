/** The page plays an unrolled copy of the score on one Workspace: a part that comes or goes while it plays must reach it on its own. */
import { expect, test } from "vitest";
import { Workspace } from "@audiorective/daw/runtime";
import { createPlayback } from "@audiorective/daw/score";
import { createScore } from "../src/templates";

test("a part added to or removed from the score reaches the running playback without stopping it", async () => {
  const { project } = createScore("demo");
  const playback = createPlayback(project);
  const context = new AudioContext();
  const workspace = await Workspace.create(context, playback.project);
  try {
    await workspace.play();
    const part = project.addTrack("Second", "midi");
    playback.refresh();
    await workspace.flush();
    expect(workspace.trackMixerOutput(part.id)).toBeDefined();
    expect(workspace.transport.state.value).toBe("playing");

    project.removeTrack(part.id);
    playback.refresh();
    await workspace.flush();
    expect(workspace.trackMixerOutput(part.id)).toBeUndefined();
    expect(workspace.transport.state.value).toBe("playing");
    expect(workspace.cells.needsSync.value).toBe(false);
  } finally {
    workspace.dispose();
    playback.dispose();
    project.dispose();
    await context.close();
  }
});
