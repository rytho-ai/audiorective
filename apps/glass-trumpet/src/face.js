/**
 * What the kit's face cannot do yet and a trumpeter needs: lips that close and lie flat under the rim, cheeks that give a little
 * under pressure, corners that part for a breath, and lips that tremble while they buzz. Each is a shape added to her skin, with the
 * turn of the surface that goes with it, because glass is seen by its highlights and not by its outline.
 */
import * as B from "three";

const V = (x = 0, y = 0, z = 0) => new B.Vector3(x, y, z);
const { clamp, lerp } = B.MathUtils;
const soft = (x, a, b) => B.MathUtils.smoothstep(x, a, b);

/** The rim's ring on the lips, metres from its middle. */
const RING = [0.0092, 0.0119];
/** The set of the mouth she always keeps, in the kit's own shapes. */
export const EMBOUCHURE = { smile: 0.1, wide: 0.12 };

/** `tilt`: how far the horn points below the direction of the face, in radians. */
export function createFace(human, tilt) {
  const { skin, teethUpper, teethLower, tongue } = human.meshes;
  const geometry = skin.geometry;
  const { count } = geometry.attributes.position;
  const marks = geometry.attributes.marks;
  human.reset().face({ ...EMBOUCHURE }, 0);
  human.finish();
  const rest = Array.from({ length: count }, (_, i) => skin.getVertexPosition(i, V()).applyMatrix4(skin.matrixWorld));

  // the lips part along the lower edge of the upper teeth
  teethUpper.geometry.computeBoundingBox();
  const line = teethUpper.geometry.boundingBox.min.y - 0.0004;
  const middle = rest.filter((p, i) => marks.getX(i) > 0.45 && Math.abs(p.x) < 0.004 && Math.abs(p.y - line) < 0.01);
  const mouth = V(0, line, Math.max(...middle.map((p) => p.z)) - 0.0035);
  const axis = V(0, -Math.sin(tilt), Math.cos(tilt));
  // behind closed lips nobody sees them; without this they shine through at the corners
  for (const part of [teethUpper, teethLower, tongue]) if (part) part.visible = false;
  const around = (p) => {
    const d = p.clone().sub(mouth),
      u = d.dot(axis);
    return { u, r: d.addScaledVector(axis, -u).length() };
  };

  // ---- always on: the lips closed from corner to corner, then pressed flat under the rim
  const slit = (x) => mouth.y - 0.0013 + 0.0009 * soft(Math.abs(x), 0.002, 0.012);
  const atLips = (p) => Math.abs(p.x) < 0.0258 && Math.abs(p.y - slit(p.x)) < 0.007 && around(p).u > -0.013;
  const near = (p) => 1 - soft(Math.abs(p.y - slit(p.x)), 0.001, 0.007);
  const closed = rest.map((p) => {
    if (!atLips(p)) return p.clone();
    const at = slit(p.x),
      up = p.y > at ? 1 : -1;
    const y = up * Math.max(0, up * (p.y - at) - 0.001 * near(p));
    return V(p.x, lerp(p.y, at + y, 1 - soft(Math.abs(p.x), 0.0232, 0.0256)), p.z);
  });
  const lips = [];
  closed.forEach((p, i) => {
    const { u, r } = around(p);
    if (u > -0.012 && r < 0.0215) lips.push({ i, p, u, r });
  });
  const playing = closed.map((p) => p.clone());
  for (const { i, p, u, r } of lips) {
    // the skin inside the lip goes along with the skin in front of it, or it would come through
    let front = u;
    for (const q of lips) if (q.u > front && Math.hypot(q.p.x - p.x, q.p.y - p.y) < 0.0016) front = q.u;
    const w = soft(r, 0.003, RING[0]) * (1 - soft(r, RING[1] + 0.0006, 0.021));
    playing[i].addScaledVector(axis, -lerp(u, front, soft(front - u, 0.0006, 0.002)) * w);
  }

  // ---- and what comes and goes
  const normalsOf = (points) => {
    const g = new B.BufferGeometry();
    g.setAttribute("position", new B.Float32BufferAttribute(points.flatMap((p) => [p.x, p.y, p.z]), 3)); // prettier-ignore
    g.setIndex(geometry.index);
    g.computeVertexNormals();
    return g.attributes.normal;
  };
  const still = normalsOf(playing);
  const bell = (p, x, y, z, a, b, c) => Math.exp(-(((Math.abs(p.x) - x) / a) ** 2) - ((p.y - y) / b) ** 2 - ((p.z - z) / c) ** 2);
  const shapes = {
    // A trained player barely puffs: the cheeks give a few millimetres behind corners that hold firm. Her cheek looks into a dark part
    // of the studio, where so little would not show, so for the highlights (`light`) it swells more than it does.
    puff(p, n, light) {
      if (p.z < mouth.z - 0.075 || around(p).r < 0.0135) return null;
      const free = soft(around(p).r, 0.0135, 0.019);
      const cheek = (light ? 0.0145 : 0.005) * bell(p, 0.04, mouth.y - 0.002, mouth.z - 0.036, 0.014, 0.0165, 0.027);
      const corner = (light ? 0.0032 : 0.0019) * bell(p, 0.0255, mouth.y - 0.001, mouth.z - 0.012, 0.005, 0.0065, 0.014);
      const size = (cheek - corner) * free;
      return Math.abs(size) < 2e-5 ? null : n.clone().multiplyScalar(size);
    },
    // breathing in, the corners let the air past the mouthpiece
    sip(p) {
      const x = Math.abs(p.x),
        open = soft(x, 0.012, 0.015) * (1 - soft(x, 0.0195, 0.0235));
      if (!open || !atLips(p)) return null;
      return V(0, (p.y >= slit(p.x) ? 0.0006 : -0.0016) * open * near(p), 0);
    },
    buzz(p, n, light) {
      const { u, r } = around(p);
      const w = soft(r, 0.0123, 0.0145) * (1 - soft(r, 0.017, 0.024));
      return u < -0.012 || !w ? null : axis.clone().multiplyScalar((light ? 0.0012 : 0.0005) * w * (p.y > mouth.y ? 1 : -1));
    },
  };
  const add = (name, delta) => {
    const attribute = new B.Float32BufferAttribute(delta.flatMap((d) => [d.x, d.y, d.z]), 3); // prettier-ignore
    attribute.name = name;
    geometry.morphTargetsRelative = true;
    (geometry.morphAttributes.position ??= []).push(attribute);
  };
  add(
    "seal",
    playing.map((p, i) => p.clone().sub(rest[i])),
  );
  geometry.setAttribute("normal", still);
  const uniform = { value: V() };
  let turn = "";
  Object.entries(shapes).forEach(([name, shape], k) => {
    const moved = (light) => playing.map((p, i) => shape(p, V().fromBufferAttribute(still, i), light) ?? V());
    add(name, moved(false));
    const n = normalsOf(moved(true).map((d, i) => d.add(playing[i])));
    for (let i = 0; i < n.array.length; i++) n.array[i] -= still.array[i];
    geometry.setAttribute(`${name}Turn`, n);
    turn += `objectNormal += ${name}Turn * played.${"xyz"[k]};\n`;
  });
  skin.updateMorphTargets();
  // the kit's glass takes its highlights from the resting surface; turn them with the shapes
  const material = skin.material;
  material.uniforms.played = uniform;
  material.vertexShader =
    `uniform vec3 played; attribute vec3 ${Object.keys(shapes).map((name) => `${name}Turn`)};\n` +
    material.vertexShader.replace("#include <beginnormal_vertex>", `#include <beginnormal_vertex>\n${turn}`);

  // the front-most skin under each part of the ring, to measure the contact
  const ring = [];
  playing.forEach((p, i) => {
    const { u, r } = around(p);
    if (u > -0.012 && r > RING[0] - 0.0004 && r < RING[1] + 0.0004) ring.push(i);
  });
  return {
    mouth,
    /** After `human.finish()`: how hard she blows, how far the corners are open for air (both 0 to 1), and the swing of the lips (-1 to 1). */
    set(puff, sip, buzz) {
      const at = skin.morphTargetDictionary,
        on = skin.morphTargetInfluences;
      on[at.seal] = 1;
      on[at.puff] = uniform.value.x = clamp(puff, 0, 1);
      on[at.sip] = uniform.value.y = clamp(sip, 0, 1);
      on[at.buzz] = uniform.value.z = clamp(buzz, -1, 1);
    },
    /** How far the lips are from the rim, metres: the worst of twelve parts of the ring. */
    gap() {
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
      return Math.max(...sectors.map(Math.abs));
    },
  };
}
