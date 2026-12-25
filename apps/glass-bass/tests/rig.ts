/** The bassist in Node: the real body file and the real pose code, on a bass that is only its group. */
import * as THREE from "three";
import { Human } from "../../glass-kit/src/human";
import { LOOKS } from "../../glass-kit/src/glass";
import { createBassist } from "../src/bassist";
import { createPlayer } from "../src/player";
import type { Bass } from "../src/bass";

import woman from "../../glass-kit/assets/woman.bin?inline";

const file = await (await fetch(woman)).arrayBuffer();

export function rig() {
  const human = new Human(file, { url: "", look: LOOKS.honey });
  const bass = { group: new THREE.Group(), setString() {}, swingOf: () => 0, phaseOf: () => 0 } as unknown as Bass;
  const bassist = createBassist(human, bass);
  const player = createPlayer(bass, bassist);
  return { human, bass, bassist, player };
}
