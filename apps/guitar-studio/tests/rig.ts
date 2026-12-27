/** The guitarist in Node: the real body file and the real pose code, on the real guitar, without a room or a renderer. */
import * as THREE from "three";
import { Human } from "../../glass-kit/src/human";
import { LOOKS } from "../../glass-kit/src/glass";
import { createGuitar } from "../src/studio/guitar";
import { createGuitarist } from "../src/studio/guitarist";
import { createStagehand } from "../src/studio/stagehand";
import { UNIT } from "../src/studio/neck";

import man from "../../glass-kit/assets/man.bin?inline";

const file = await (await fetch(man)).arrayBuffer();

export function rig() {
  const human = new Human(file, { url: "", look: LOOKS.ice });
  const world = new THREE.Group();
  world.scale.setScalar(UNIT);
  const guitar = createGuitar();
  world.add(guitar.group);
  const guitarist = createGuitarist(human, guitar.group, guitar.outline, guitar.ivory);
  const hands = createStagehand(guitarist);
  return { human, guitar, guitarist, hands };
}
export type Rig = ReturnType<typeof rig>;
