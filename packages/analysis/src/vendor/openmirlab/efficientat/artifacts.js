/** Immutable verified mn04 HF assets. Every mirror override needs a URL/hash pair.
 * Reads: no runtime dependencies; all URLs share one publication commit.
 */
const REPO = 'openmirlab/efficientat-onnx';
const REVISION = 'd6ba82db26b1edb479db7281f40ff839cf29d877';
const asset = (file, sha256) => Object.freeze({
  url: `https://huggingface.co/${REPO}/resolve/${REVISION}/${file}`, sha256,
});
export const ARTIFACTS = Object.freeze({
  model: asset('efficientat-mn04.onnx', '9e0ae96a80492e8d0d1d80777cd2899490b5b463d4544f67be589533e8443e04'),
  frontend: asset('frontend.json', '85a292543d0773a6b6602c902ea2b12619ceae3396a2af2dd11a3fb19237044a'),
  labels: asset('labels.json', '4b1d62bc36855a053d516caabf1d5c97904148778176f34bd6b1356de92f2399'),
  mids: asset('mids.json', 'a103aa5b915da2043010de5abcaff2f3c1b8403c785d029ff353c3ccd6fde524'),
});
