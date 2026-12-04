// features/library/folders.ts: dropping a folder. The app's own window drop handler only sees `dataTransfer.files`, where a folder is an
// empty entry, so a drop that carries a directory is taken here first (capture phase), the folder is walked, and every audio file inside
// is imported into a crate named after the folder. Drops of plain files fall through to the app (and to the deck zones) unchanged.
import type { App } from "../../core/app";
import { t } from "../../core/i18n";
import type { LibraryController } from "./controller";

type FsEntry = FileSystemEntry & { file?: (ok: (f: File) => void, err: (e: unknown) => void) => void };

const readAll = (dir: FileSystemDirectoryEntry): Promise<FileSystemEntry[]> =>
  new Promise((resolve, reject) => {
    const reader = dir.createReader();
    const out: FileSystemEntry[] = [];
    const next = () =>
      reader.readEntries((batch) => {
        if (!batch.length) return resolve(out);
        out.push(...batch);
        next();
      }, reject);
    next();
  });
const fileOf = (e: FsEntry) => new Promise<File>((resolve, reject) => (e as FileSystemFileEntry).file(resolve, reject));

/** every file under `entry`, depth first */
async function walk(entry: FsEntry, out: File[]): Promise<void> {
  if (entry.isFile) out.push(await fileOf(entry));
  else if (entry.isDirectory) for (const child of await readAll(entry as FileSystemDirectoryEntry)) await walk(child, out);
}

/** a File[] from a `<input webkitdirectory>` pick: the crate is named after the top folder */
export function folderOfPick(files: File[]): { crateName: string | undefined } {
  const top = files.find((f) => f.webkitRelativePath)?.webkitRelativePath.split("/")[0];
  return { crateName: top || undefined };
}

export function installFolderDrop(app: App, lib: LibraryController): () => void {
  const onDrop = (e: DragEvent) => {
    const items = Array.from(e.dataTransfer?.items ?? []);
    // webkitGetAsEntry must be called inside the event: the items are gone afterwards
    const entries = items.map((i) => (i.kind === "file" ? (i.webkitGetAsEntry() as FsEntry | null) : null));
    if (!entries.some((x) => x?.isDirectory)) return;
    e.preventDefault();
    e.stopPropagation();
    void (async () => {
      try {
        for (const entry of entries) {
          if (!entry) continue;
          const files: File[] = [];
          await walk(entry, files);
          if (entry.isDirectory) await lib.importFiles(files, { crateName: entry.name });
          else await lib.importFiles(files);
        }
      } catch (err) {
        app.notifyText(t("lib.notice.folderFailed", { reason: (err as Error).message }));
      }
    })();
  };
  window.addEventListener("drop", onDrop, true);
  return () => window.removeEventListener("drop", onDrop, true);
}
