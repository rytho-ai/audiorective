/** Immutable verified artifacts; changing a model requires a new revision and digest. */
const revision = "1677583e5382330c61ea206c5b84a1460f5cbe0a";
const model = (file, sha256, bytes) => Object.freeze({
  url: `https://huggingface.co/openmirlab/beat-this-onnx/resolve/${revision}/${file}`,
  revision, file, sha256, bytes,
});
export const MODELS = Object.freeze({
  small0: model("beat_this_small0.onnx", "74b5d843cf6ace5fd67045b3fa3825a1ed1d4c04ccc6063631484efa2455846d", 10557237),
  final0: model("beat_this_final0.onnx", "44405c59fe2448e89bada9b2aba865268f510a4e7643cec91023fdf92497981d", 83164295),
});
