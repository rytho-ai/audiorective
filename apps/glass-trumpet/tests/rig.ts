/** The trumpeter in Node: the real body file, the real horn and the real pose code. */
import { Human } from "../../glass-kit/src/human";
import { LOOKS } from "../../glass-kit/src/glass";
import { buildHorn } from "../src/horn.js";
import { createTrumpeter } from "../src/trumpeter.js";

import woman from "../../glass-kit/assets/woman.bin?inline";

const file = await (await fetch(woman)).arrayBuffer();

/** The woman as the kit makes her. */
export const person = () => new Human(file, { url: "", look: LOOKS.ice });

export function rig() {
  const human = person();
  const horn = buildHorn();
  const trumpeter = createTrumpeter(human, horn);
  trumpeter.prepare();
  return { human, horn, trumpeter };
}
