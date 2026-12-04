/** Crash-recovery checkpoints: a recoverable copy of the project streamed to OPFS after each completed take. */
import { translate } from "../../i18n";
import { saveWorkspaceTo } from "@audiorective/daw";
import type { Workspace } from "@audiorective/daw/runtime";

const EXT = ".dawproject";

function directory(): Promise<FileSystemDirectoryHandle> {
  return navigator.storage.getDirectory().then((root) => root.getDirectoryHandle("studio-recovery", { create: true }));
}

/** Checkpoint file name for a project: title and a random id, so each opened song keeps its own checkpoint. */
export function newCheckpointName(title: string): string {
  const t = title
    .replace(/[^\p{L}\p{N} _-]/gu, "_")
    .replace(/-+/g, "-")
    .slice(0, 48);
  return `${t || translate("zh-Hant", "app.untitled")}--${crypto.randomUUID()}${EXT}`;
}

/** The project name part of a checkpoint file name. */
export const checkpointTitle = (name: string) => name.split("--")[0] ?? name;

/** Write (replace) the checkpoint; the previous copy stays until the new archive closed successfully. */
export async function checkpointTake(ws: Workspace, name: string): Promise<void> {
  const handle = await (await directory()).getFileHandle(name, { create: true });
  const stream = await handle.createWritable();
  try {
    await saveWorkspaceTo(ws, stream);
  } catch (error) {
    await stream.abort().catch(() => undefined);
    throw error;
  }
}

export async function listCheckpoints(): Promise<File[]> {
  if (!navigator.storage?.getDirectory) return [];
  const files: File[] = [];
  const dir = (await directory()) as FileSystemDirectoryHandle & { values(): AsyncIterable<FileSystemFileHandle | FileSystemDirectoryHandle> };
  for await (const handle of dir.values()) {
    if (handle.kind !== "file" || !handle.name.endsWith(EXT)) continue;
    const file = await (handle as FileSystemFileHandle).getFile().catch(() => undefined);
    if (file?.size) files.push(file);
  }
  return files.sort((a, b) => b.lastModified - a.lastModified);
}

export async function removeCheckpoint(name: string): Promise<void> {
  await (await directory()).removeEntry(name);
}
