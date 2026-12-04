/// <reference types="astro/client" />
/** onnxruntime-web's wasm and loader files as URLs (see vite-ort.mjs). */
declare module "ort-asset:*" {
  const url: string;
  export default url;
}
