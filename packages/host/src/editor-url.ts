/** The address of an editor page inside the bundle. A plug-in names it as a path from the root it was started with, `/`, also written as a `file:` URI; a full address is kept. */
export function editorUrl(bundleUrl: string, uri: string): string {
  return new URL(uri.replace(/^file:\/\//, "").replace(/^\/+/, ""), `${bundleUrl}/`).href;
}
