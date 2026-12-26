/** Works out how a face moves through a whole song, away from the page's own thread. */
import { faceCurves } from "./voice/face.js";
import type { SongPlan } from "./voice/plan.js";

const scope = self as unknown as { onmessage: (e: MessageEvent<SongPlan>) => void; postMessage(data: unknown, transfer: Transferable[]): void };
scope.onmessage = ({ data }) => {
  const face = faceCurves(data, { rate: 120 });
  scope.postMessage(face, [face.outlines.buffer, face.airway.buffer] as ArrayBuffer[]);
};
