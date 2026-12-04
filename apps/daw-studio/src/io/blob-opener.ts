/** Lets other views open a project file through the file IO (set by mountIo) without importing its internals. */
export interface BlobOpener {
  openBlob(file: Blob, name?: string): Promise<void>;
  dirty(): boolean;
}
let opener: BlobOpener | null = null;
export const setBlobOpener = (o: BlobOpener | null) => void (opener = o);
export const getBlobOpener = () => opener;
