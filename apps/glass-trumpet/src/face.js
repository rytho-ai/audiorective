/**
 * The trumpeter's mouth. The kit closes her lips, puffs her cheeks, holds the corners and buzzes; what only a wind player needs is here:
 * the rim presses the lips flat where it sits, and the distance between the two can be measured.
 */
import * as B from "three";

const V = (x = 0, y = 0, z = 0) => new B.Vector3(x, y, z);
const { lerp } = B.MathUtils;
const soft = (x, a, b) => B.MathUtils.smoothstep(x, a, b);

/** The rim's ring on the lips, metres from its middle. */
const RING = [0.0092, 0.0119];
/** The set of the mouth she always keeps while the horn is up. */
export const EMBOUCHURE = { closed: 1, smile: 0.08, wide: 0.1 };

/** `tilt`: how far the horn points below the direction of the face, in radians. */
export function createFace(human, tilt) {
  const { skin, teethUpper, teethLower, tongue } = human.meshes;
  const position = skin.geometry.attributes.position;
  const shaped = () => {
    human.reset().face({ ...EMBOUCHURE, corners: 0.5 }, 0);
    human.finish();
    return Array.from({ length: position.count }, (_, i) => skin.getVertexPosition(i, V()).applyMatrix4(skin.matrixWorld));
  };
  const rest = shaped();
  // an open mouth is dark inside: the teeth stand in shade, and behind closed lips they are not drawn, or they would show at the corners
  const teeth = [teethUpper, teethLower].filter(Boolean);
  for (const { material } of teeth) {
    material.color.set("#38536b");
    Object.assign(material, { envMapIntensity: 0.12, roughness: 0.7, clearcoat: 0 });
  }
  if (tongue) tongue.visible = false;
  const line = human.mouth.center.y;
  const middle = rest.filter((p) => Math.abs(p.x) < 0.004 && Math.abs(p.y - line) < 0.006);
  const mouth = V(0, line, Math.max(...middle.map((p) => p.z)) - 0.0035);
  const axis = V(0, -Math.sin(tilt), Math.cos(tilt));
  const around = (p) => {
    const d = p.clone().sub(mouth),
      u = d.dot(axis);
    return { u, r: d.addScaledVector(axis, -u).length() };
  };

  // the rim presses: under it the lips lie flat in its plane, and the skin inside them goes along or it would come through
  const lips = [];
  rest.forEach((p, i) => {
    const { u, r } = around(p);
    if (u > -0.012 && r < 0.0215) lips.push({ i, p, u, r });
  });
  for (const { i, p, u, r } of lips) {
    let front = u;
    for (const q of lips) if (q.u > front && Math.hypot(q.p.x - p.x, q.p.y - p.y) < 0.0016) front = q.u;
    const w = soft(r, 0.003, RING[0]) * (1 - soft(r, RING[1] + 0.0006, 0.021));
    const push = -lerp(u, front, soft(front - u, 0.0006, 0.002)) * w;
    position.setXYZ(i, position.getX(i) + axis.x * push, position.getY(i) + axis.y * push, position.getZ(i) + axis.z * push);
  }
  position.needsUpdate = true;

  // the front-most skin under each part of the ring, to measure the contact
  const ring = [];
  shaped().forEach((p, i) => {
    const { u, r } = around(p);
    if (u > -0.012 && r > RING[0] - 0.0004 && r < RING[1] + 0.0004) ring.push(i);
  });
  return {
    mouth,
    /** Shows what is inside an open mouth. */
    inside(open) {
      for (const part of teeth) part.visible = open;
    },
    /** How far the lips are from the rim, metres: the worst of twelve parts of the ring, or of the four on the upper lip. */
    gap(upper = false) {
      const sectors = new Array(12).fill(-Infinity);
      const back = human.turned("head").invert(),
        head = human.at("head"),
        p = V();
      for (const i of ring) {
        skin.getVertexPosition(i, p).applyMatrix4(skin.matrixWorld);
        // back into the head as it rests
        const d = p.sub(head).applyQuaternion(back).add(human.rest.head).sub(mouth);
        const u = d.dot(axis);
        d.addScaledVector(axis, -u);
        const k = Math.floor(((Math.atan2(d.y, d.x) + Math.PI) / (Math.PI * 2)) * 12) % 12;
        sectors[k] = Math.max(sectors[k], u);
      }
      return Math.max(...(upper ? sectors.slice(7, 11) : sectors).map(Math.abs));
    },
  };
}
