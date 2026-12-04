// engine/models.ts: where each Beat This! model comes from. OpenMIRLab exports, verifies and publishes them on Hugging Face
// (openmirlab/beat-this-onnx); the default small0 (10 MB) is also committed under public/models so the app works offline, final0 (83 MB)
// is fetched from the pinned revision the first time it is chosen (Hugging Face sends CORS headers) and the browser caches it. The
// vendored OpenMIRLab entry checks every download against the sha256 before a session is created: it pins both models itself, and the
// committed copy is passed as a custom `modelUrl` with its own sha256 (public/models/NOTICES.md).
export const MODEL_CARD = "https://huggingface.co/openmirlab/beat-this-onnx";

export interface BeatModel {
  /** the committed copy, relative to the page; absent when the model is downloaded from the pinned Hugging Face revision */
  url?: string;
  sha256: string;
  bytes: number;
}

export const BEAT_MODELS: Record<"small0" | "final0", BeatModel> = {
  small0: { url: "models/beat_this_small0.onnx", sha256: "74b5d843cf6ace5fd67045b3fa3825a1ed1d4c04ccc6063631484efa2455846d", bytes: 10557237 },
  final0: { sha256: "44405c59fe2448e89bada9b2aba865268f510a4e7643cec91023fdf92497981d", bytes: 83164295 },
};
