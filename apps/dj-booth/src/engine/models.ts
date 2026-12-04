// engine/models.ts: where each model comes from. OpenMIRLab exports, verifies and publishes them on Hugging Face
// (openmirlab/beat-this-onnx, openmirlab/skey-onnx). The beat model small0 (10 MB) and the key model S-KEY (328 KB) are also committed
// under public/models so the app works offline; final0 (83 MB) is fetched from its pinned revision the first time it is chosen
// (Hugging Face sends CORS headers) and the browser caches it. The vendored OpenMIRLab entries check every download against its sha256
// before a session is created: they pin the published models themselves, and a committed copy is passed as a custom `modelUrl` with
// its own sha256 (public/models/NOTICES.md).
export const MODEL_CARD = "https://huggingface.co/openmirlab/beat-this-onnx";

export interface ModelFile {
  /** the committed copy, relative to the page; absent when the model is downloaded from the pinned Hugging Face revision */
  url?: string;
  sha256: string;
  bytes: number;
}

export const BEAT_MODELS: Record<"small0" | "final0", ModelFile> = {
  small0: { url: "models/beat_this_small0.onnx", sha256: "74b5d843cf6ace5fd67045b3fa3825a1ed1d4c04ccc6063631484efa2455846d", bytes: 10557237 },
  final0: { sha256: "44405c59fe2448e89bada9b2aba865268f510a4e7643cec91023fdf92497981d", bytes: 83164295 },
};

/** S-KEY, the key model: the committed copy is byte-identical to `openmirlab/skey-onnx` at revision 399b821b */
export const KEY_MODEL: Required<ModelFile> = {
  url: "models/skey.onnx",
  sha256: "3255ada85908d37cc7ba2820e03637cab66558e5748f17542cefb7c9074fea88",
  bytes: 328055,
};
