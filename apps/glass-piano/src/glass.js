// What this app adds to the kit's glass: hands that keep their shape over lit ivory, a warm left and a cool right hand in the close views,
// where only the arms are drawn, and the glow of the room behind the pianist.
import * as THREE from "three";

/** Along the resting arm, from the middle of the body: the forearm starts to show, is whole, and becomes the hand. */
const ARM = [0.385, 0.45],
  HAND = [0.46, 0.54];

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
  float hand = smoothstep(${HAND[0]}, ${HAND[1]}, abs(vRest.x));
  // light from the keys fills the left hand warm and the right hand cool, as the keys themselves glow
  vec3 own = mix(tint, vRest.x > 0.0 ? vec3(1.0, 0.80, 0.60) : vec3(0.58, 0.81, 1.0), armsOnly);`,
  );
  // lit ivory is brighter than white: pressed into range smoothly, so that the lines of the keys still show through a finger
  change("vec3 through = behind * mix(vec3(1.0), tint, 0.75)", "vec3 through = behind / (1.0 + behind * mix(0.6, 1.5, hand)) * mix(vec3(1.0), own, 0.75) * mix(1.0, 0.62 + 0.38 * c, hand)"); // prettier-ignore
  change("vec3 inside = tint * mix(tint, vec3(1.0), 0.15)", "vec3 inside = own * mix(own, vec3(1.0), 0.15)");
  change("* 0.10 * tint;", "* 0.10 * own;");
  change("vec3 glow = mix(rim2, rim, side)", "vec3 glow = mix(mix(rim2, rim, side), own, 0.75 * armsOnly)");
  // the long lights of a studio on every finger, which the soft boxes alone are too small to give
  change(
    "gl_FragColor = vec4(through + inside + back + spark + glow, 1.0);",
    /* glsl */ `vec3 m = reflect(vec3(0.0, 0.0, -1.0), n);
  float line = exp(-abs(m.x + 0.47 * m.y - 0.43) * 40.0) + 0.6 * exp(-abs(m.x + 0.47 * m.y - 0.56) * 80.0);
  spark += own * hand * mix(0.45, 1.0, armsOnly) * (0.30 * line + 0.10 * smoothstep(0.80, 0.90, m.y)) + hand * armsOnly * 0.9 * pow(max(dot(m, normalize(vec3(-0.6, 0.52, 0.48))), 0.0), 52.0);
  gl_FragColor = vec4(through + inside + back + spark + glow, armsOnly > 0.5 ? smoothstep(${ARM[0]}, ${ARM[1]}, abs(vRest.x)) : 1.0);`,
  );
  return (on) => {
    armsOnly.value = +on;
    m.transparent = on;
    // (blended, the inner side would show through in pieces)
    m.side = on ? THREE.FrontSide : THREE.DoubleSide;
  };
}

/** The inner side of cloth and skin does not shine: slivers of it would else stand as bright dots along every fold. */
export function calmFolds(human) {
  for (const { material: m } of Object.values(human.meshes))
    if (m.isShaderMaterial) m.fragmentShader = m.fragmentShader.replace("vec3 spark = ", "if (!gl_FrontFacing) edge = f = 0.0;\n  vec3 spark = ");
}

/** The dark of the room, with a soft glow behind the pianist for the glass to bend. */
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
          vec3 d = normalize(p);
          vec3 c = dark;
          c += glow * vec3(0.026, 0.056, 0.115) * spot(d, vec3(-0.55, -0.02, 0.83), 0.46, 0.34);
          c += glow * vec3(0.042, 0.023, 0.014) * spot(d, vec3(-0.30, -0.16, 0.95), 0.30, 0.16);
          // (a little grain, so that the soft light does not fall into bands)
          c *= 1.0 + 0.05 * (fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453) - 0.5);
          gl_FragColor = vec4(c, 1.0);
        }`,
    }),
  );
  mesh.renderOrder = -10;
  return { mesh, glow };
}
