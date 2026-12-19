import { untracked } from "@audiorective/core";
import type { Project } from "@audiorective/daw/project";
import type { Workspace } from "@audiorective/daw/runtime";

/**
 * The `Workspace` argument `mcpTools` asks for, without audio. The page's real `Workspace` plays the playback Project (an unrolled copy),
 * but an agent must read and edit the written one, and `mcpTools` takes both from `workspace.project`.
 *
 * The tools this module serves touch only these members of the Workspace: `project`, `position`, `player.isPlaying`, `cells.needsSync`,
 * `cells.error` and `editStatus` (the playback line of an edit receipt). A second real Workspace would build a second audio graph, load
 * the samples twice and need an AudioContext (so no node test), to answer questions no tool served here asks. The tools that do need one
 * (`listen`, `export_stems`, `save_as`, `read_device_params`) are left out of the list.
 *
 * Any other member throws, so a library change that makes a served tool reach for one fails loudly instead of answering wrongly.
 */
export function writtenWorkspace(project: Project): Workspace {
  const stand = {
    project,
    position: 0,
    player: { isPlaying: { value: false } },
    cells: { needsSync: { value: false }, error: { value: null } },
    /** Playback follows the written Project through the host's mirror; there is no audio here to flush. */
    editStatus: async (version: string) => (untracked(() => project.cells.version.value) === version ? "applied" : "superseded"),
  } as const;
  return new Proxy(stand, {
    get(target, key) {
      if (key in target) return target[key as keyof typeof target];
      throw new Error(`agent-bridge: a served tool used Workspace.${String(key)}, which the written-score stand-in does not provide.`);
    },
  }) as unknown as Workspace;
}
