/** The Soxr loader `vendor/openmirlab/lv-chordia/tools/prepare-assets.mjs` generates (an ES module whose default export builds the wasm module). */
declare module "*/soxr-factory.mjs" {
  const factory: (options: { wasmBinary: Uint8Array }) => Promise<unknown>;
  export default factory;
}
