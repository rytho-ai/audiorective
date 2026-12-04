// engine/models.ts: what the app knows about models that the analysis package cannot. The package catalog (`catalog("beats")`,
// `catalog("key")`) lists every analyzer with its name, licence and download size and downloads each model from its pinned Hugging
// Face revision (openmirlab/beat-this-onnx, openmirlab/skey-onnx; Hugging Face sends CORS headers, the browser caches the file).
// The app commits two copies under public/models so it works offline: small0 (10 MB) and S-KEY (328 KB). A catalog id listed here is
// loaded from that copy, with the sha256 it must have (public/models/NOTICES.md); any other id (final0) comes from the package default.
import type { AnalysisKind, AnalyzerId } from "@audiorective/analysis";

export const MODEL_CARD = "https://huggingface.co/openmirlab/beat-this-onnx";

export interface LocalModel {
  /** the committed copy, relative to the page */
  url: string;
  sha256: string;
}

/** catalog id -> the committed copy of its model; the S-KEY copy is byte-identical to `openmirlab/skey-onnx` at revision 399b821b */
export const LOCAL_MODELS: Readonly<Record<string, LocalModel>> = {
  "beats/beat-this-small0": { url: "models/beat_this_small0.onnx", sha256: "74b5d843cf6ace5fd67045b3fa3825a1ed1d4c04ccc6063631484efa2455846d" },
  "key/s-key": { url: "models/skey.onnx", sha256: "3255ada85908d37cc7ba2820e03637cab66558e5748f17542cefb7c9074fea88" },
};

/** a model choice as the worker takes it: the catalog id and, when the app has a committed copy, its absolute URL and sha256 */
export interface ModelChoice {
  id: string;
  modelUrl?: string;
  modelSha256?: string;
}

export function modelChoice(id: string): ModelChoice {
  const local = LOCAL_MODELS[id];
  return local ? { id, modelUrl: new URL(local.url, location.href).href, modelSha256: local.sha256 } : { id };
}

/** Narrows a stored catalog id to the ids of one kind, so `createAnalyzer` returns that kind's analyzer; `createAnalyzer` itself rejects an id not in the catalog. */
export const isAnalyzerId = <K extends AnalysisKind>(kind: K, id: string): id is AnalyzerId<K> => id.startsWith(`${kind}/`);
