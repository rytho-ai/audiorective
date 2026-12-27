// What this app adds to the kit's glass: hands that keep their shape over lit ivory, a warm left and a cool right hand in the close views,
// where only the arms are drawn, and the glow of the room behind the pianist.
import * as THREE from "three";
import { COLLAR } from "./shoes.js";

/** Along the resting arm, from the middle of the body: the forearm starts to show, is whole, and becomes the hand. */
const ARM = [0.385, 0.45],
  HAND = [0.46, 0.54],
  DENSE = [0.36, 0.56];

/** Changes the skin of a `Human`. Returns the switch between the whole person and the arms alone. */
export function dressSkin(skin) {
  const m = skin.material,
    armsOnly = { value: 0 };
  m.uniforms.armsOnly = armsOnly;
  const change = (from, to) => {
    if (!m.fragmentShader.includes(from)) throw new Error(`The kit's glass has changed: "${from}" is gone.`);
    m.fragmentShader = m.fragmentShader.replace(from, to);
  };
  change(
    "void main() {",
    /* glsl */ `uniform float armsOnly;
void main() {
  if (armsOnly > 0.5 && abs(vRest.x) < ${ARM[0]}) discard;
  // what is in the shoe
  if (vRest.y < ${COLLAR - 0.004}) discard;
  float hand = smoothstep(${HAND[0]}, ${HAND[1]}, abs(vRest.x));
  // light from the keys fills the left hand warm and the right hand cool, as the keys themselves glow
  // seen whole, his glass is of one colour and grows denser from the elbow to the fingers, or they are lost over the ivory
  float dense = smoothstep(${DENSE[0]}, ${DENSE[1]}, abs(vRest.x)) * (1.0 - armsOnly);
  vec3 own = mix(tint, vRest.x > 0.0 ? vec3(1.0, 0.80, 0.60) : vec3(0.58, 0.81, 1.0), armsOnly);`,
  );
  // lit ivory is brighter than white: pressed into range smoothly, so that the lines of the keys still show through a finger
  // before something bright the edge of glass is dark, before something dark it is light
  change(
    "vec3 through = behind * mix(vec3(1.0), tint, 0.75)",
    `float bright = dense * smoothstep(0.1, 0.8, max(behind.r, max(behind.g, behind.b)));
  vec3 through = behind / (1.0 + behind * mix(0.6, 1.5, max(hand, dense))) * mix(vec3(1.0), own, 0.75) * mix(1.0, 0.62 + 0.38 * c, hand * armsOnly) * mix(vec3(1.0), vec3(0.63, 0.64, 0.68) * (0.08 + 0.92 * smoothstep(0.05, 0.9, c)), bright)`,
  );
  change("vec3 inside = tint * mix(tint, vec3(1.0), 0.15)", "vec3 inside = own * mix(own, vec3(1.0), 0.15)");
  change("* 0.10 * tint;", "* 0.10 * own;");
  change(
    "vec3 glow = mix(rim2, rim, side)",
    "inside *= 1.0 - 0.75 * bright; back *= 1.0 - 0.6 * bright;\n  vec3 glow = (1.0 - 0.9 * bright) * mix(mix(rim2, rim, side), own, 0.75 * armsOnly)",
  );
  // the long lights of a studio on every finger, which the soft boxes alone are too small to give
  change(
    "gl_FragColor = vec4(through + inside + back + spark + glow, 1.0);",
    /* glsl */ `vec3 m = reflect(vec3(0.0, 0.0, -1.0), n);
  float line = exp(-abs(m.x + 0.47 * m.y - 0.43) * 40.0) + 0.6 * exp(-abs(m.x + 0.47 * m.y - 0.56) * 80.0);
  spark += own * mix(0.6 * dense, hand, armsOnly) * (0.30 * line + 0.10 * smoothstep(0.80, 0.90, m.y)) + hand * armsOnly * 0.9 * pow(max(dot(m, normalize(vec3(-0.6, 0.52, 0.48))), 0.0), 52.0);
  gl_FragColor = vec4(through + inside + back + spark + glow, armsOnly > 0.5 ? smoothstep(${ARM[0]}, ${ARM[1]}, abs(vRest.x)) : 1.0);`,
  );
  return (on) => {
    armsOnly.value = +on;
    m.transparent = on;
    // (blended, the inner side would show through in pieces)
    m.side = on ? THREE.FrontSide : THREE.DoubleSide;
  };
}

/**
 * Three changes to what the kit draws. The inner side of cloth and skin does not shine, or slivers of it would stand as bright dots along
 * every fold; cloth keeps its own colour there, or the slivers would be dark instead. A small bright light behind frosted glass is dimmed
 * before it is spread, or it would show once for every sample. And a studio light shines through cloth only faintly, or its square shape
 * would stand on the shirt.
 */
export function calmFolds(human) {
  for (const [part, { material: m }] of Object.entries(human.meshes)) {
    if (!m.isShaderMaterial) continue;
    const cloth = part === "shirt" || part === "trousers";
    m.fragmentShader = m.fragmentShader
      .replace("vec3 spark = ", `if (!gl_FrontFacing) { edge = ${cloth ? "0.45" : "0.0"}; f = 0.0; }\n  vec3 spark = `)
      .replace("2.5 + frost * 3.0) * 0.10", cloth ? "3.6 + frost * 3.0) * 0.04" : "2.5 + frost * 3.0) * 0.10")
      .replace(/(sum \+= |vec3 sum = )seen\((uv.*?), (lod - [\d.]+)\) \*/g, "$1softly($2, $3) *")
      .replace("// frosted glass spreads", "vec3 softly(vec2 uv, float lod) { vec3 c = seen(uv, lod); return c / (1.0 + 0.9 * max(0.0, max(c.r, max(c.g, c.b)) - 0.25)); }\n// frosted glass spreads"); // prettier-ignore
  }
}

/**
 * What is behind everything. Dark for the close views; for the view of the whole grand (`glow` 1) a lit hall, blue-green with a warm light
 * behind the pianist, bright enough for glass to show what it bends.
 */
export function createBackdrop() {
  const glow = { value: 0 };
  const mesh = new THREE.Mesh(
    new THREE.SphereGeometry(20, 48, 24),
    new THREE.ShaderMaterial({
      side: THREE.BackSide,
      depthWrite: false,
      uniforms: { glow, dark: { value: new THREE.Color(0x060a13) } },
      vertexShader: "varying vec3 p; void main() { p = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }",
      fragmentShader: /* glsl */ `uniform float glow; uniform vec3 dark; varying vec3 p;
        float spot(vec3 d, vec3 at, float wide, float high) { vec3 a = normalize(at); vec3 x = normalize(cross(vec3(0.0, 1.0, 0.0), a)); vec3 y = cross(a, x); return step(0.0, dot(d, a)) * exp(-pow(dot(d, x) / wide, 2.0) - pow(dot(d, y) / high, 2.0)); }
        void main() {
          // (seen from where the cameras stand, not from the middle of the sphere)
          vec3 d = normalize(p - cameraPosition);
          vec3 c = dark;
          vec3 hall = mix(vec3(0.010, 0.016, 0.026), vec3(0.030, 0.066, 0.078), smoothstep(-0.42, -0.02, d.y));
          hall = mix(hall, vec3(0.008, 0.014, 0.028), smoothstep(0.02, 0.45, d.y));
          hall += vec3(0.105, 0.052, 0.022) * spot(d, vec3(-0.93, -0.20, 0.36), 0.34, 0.20);
          hall += vec3(0.022, 0.066, 0.105) * spot(d, vec3(-0.92, -0.02, -0.12), 0.52, 0.27);
          hall += vec3(0.050, 0.040, 0.030) * spot(d, vec3(-0.6, -0.1, 0.8), 0.45, 0.3);
          c = mix(c, hall, glow);
          // (a little grain, so that the soft light does not fall into bands)
          c *= 1.0 + 0.05 * (fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453) - 0.5);
          gl_FragColor = vec4(c, 1.0);
        }`,
    }),
  );
  mesh.renderOrder = -10;
  return { mesh, glow };
}
