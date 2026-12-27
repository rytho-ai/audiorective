declare module "node:fs" {
  export function readFileSync(path: URL): Uint8Array<ArrayBuffer>;
}
declare module "node:zlib" {
  export function gunzipSync(data: Uint8Array): { toString(): string };
}
