/** Sings one breath of a planned song into a plain array, away from the page's own thread: the same voice file the live module runs. */
import { phrasePlan, type SongPlan } from "./voice/plan.js";
import { Singer } from "./voice/singer.js";

export interface PhraseJob {
  plan: SongPlan;
  index: number;
  sampleRate: number;
}
const scope = self as unknown as { onmessage: (e: MessageEvent<PhraseJob>) => void; postMessage(data: unknown, transfer: Transferable[]): void };
scope.onmessage = ({ data: { plan, index, sampleRate } }) => {
  const phrase = phrasePlan(plan, index), singer = new Singer(sampleRate, plan.body), out = new Float32Array(Math.ceil(phrase.seconds * sampleRate)); // prettier-ignore
  singer.setScore(phrase);
  for (let i = 0; i < out.length; i += 512) singer.process(out, i, Math.min(out.length, i + 512));
  scope.postMessage({ data: out, at: phrase.start }, [out.buffer]);
};
