/**
 * What makes her read as clear glass: the room and the soft light behind her, the strength of her glass, and hands that stay readable
 * where they lie on the brass.
 */
import * as B from "three";

const fragment = /* glsl */ `uniform vec2 size;
uniform vec4 glow; // the middle of the light behind her and its half width and height, in the picture
float ellipse(vec2 p, vec2 at) { return length((p - at) / (1.4142 * max(at, 1.0 - at))); }
float spot(vec2 p, vec2 at, float a, float b) {
  float far = length(max(at, 1.0 - at) * size);
  return 1.0 - smoothstep(a * far - 5.0, b * far + 5.0, length((p - at) * size));
}
void main() {
  vec2 p = gl_FragCoord.xy / size; p.y = 1.0 - p.y;
  vec3 c = mix(vec3(0.082, 0.205, 0.30), vec3(0.032, 0.05, 0.10), clamp(ellipse(p, vec2(0.3, 0.55)) / 0.72, 0.0, 1.0));
  c = mix(c, vec3(0.412, 0.227, 0.133), 0.18 * clamp(1.0 - ellipse(p, vec2(0.8, 0.52)) / 0.46, 0.0, 1.0));
  c = mix(c, vec3(1.0, 0.851, 0.553), 0.24 * spot(p, vec2(0.91, 0.24), 0.008, 0.013));
  c = mix(c, vec3(1.0, 0.596, 0.275), 0.14 * spot(p, vec2(0.87, 0.20), 0.015, 0.021));
  c = mix(c, vec3(1.0, 0.600, 0.267), 0.14 * spot(p, vec2(0.72, 0.83), 0.01, 0.016));
  c = mix(c, vec3(1.0, 0.855, 0.561), 0.11 * spot(p, vec2(0.76, 0.79), 0.015, 0.02));
  c = mix(c, vec3(0.416, 0.812, 0.973), 0.15 * spot(p, vec2(0.32, 0.13), 0.011, 0.016));
  c = mix(c, vec3(0.459, 0.773, 0.965), 0.12 * spot(p, vec2(0.35, 0.20), 0.018, 0.024));
  // a soft light on the studio wall behind her, warm at its heart and blue around: her glass lets it through, so it stays well under
  // the brightness of her skin, or she would fade into it
  float near = length((gl_FragCoord.xy / size - glow.xy) / glow.zw);
  c = mix(c, vec3(0.10, 0.34, 0.50), 0.35 * exp(-near * near * 0.62));
  c = mix(c, vec3(0.54, 0.46, 0.40), 0.42 * exp(-near * near * 1.7));
  gl_FragColor = vec4(pow(c, vec3(2.2)), 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

/** The room behind her, drawn in the scene so that the glass can bend it. */
export function createBackdrop() {
  const size = { value: new B.Vector2(1, 1) },
    glow = { value: new B.Vector4(0.5, 0.5, 1, 1) };
  const mesh = new B.Mesh(
    new B.PlaneGeometry(2, 2),
    new B.ShaderMaterial({
      depthWrite: false,
      uniforms: { size, glow },
      vertexShader: "void main() { gl_Position = vec4(position.xy, 0.0, 1.0); }",
      fragmentShader: fragment,
    }),
  );
  mesh.frustumCulled = false;
  mesh.renderOrder = -10;
  mesh.onBeforeRender = (r) => {
    const target = r.getRenderTarget();
    if (target) size.value.set(target.width, target.height);
  };
  const her = new B.Vector3(0, 1.42, 0.02),
    behind = new B.Vector3();
  return {
    mesh,
    /** Keeps the light behind her from wherever she is seen: its middle where she is in the picture, its size what that much room takes there. */
    place(camera) {
      camera.updateMatrixWorld();
      behind.copy(her).project(camera);
      const tall = 1 / (camera.position.distanceTo(her) * Math.tan(B.MathUtils.degToRad(camera.fov / 2))) / 2;
      glow.value.set(behind.x / 2 + 0.5, behind.y / 2 + 0.5, (0.5 * tall) / camera.aspect, 0.55 * tall);
    },
  };
}

/** How deep the brass near a hand goes into its shade, and how far from a knuckle that reaches, metres. */
const SHADE = 0.75,
  REACH = 0.05;

/**
 * Clears her glass (more of the studio lights on it, a stronger edge) and makes her hands readable on the metal: they are thicker glass,
 * and the brass under them lies in their shade. Returns what to call after each pose.
 */
export function lightPlayer(human, horn) {
  const { skin } = human.meshes,
    glass = skin.material.uniforms;
  glass.sheen.value = 2.15;
  glass.body.value = 1.3;
  glass.rim.value.multiplyScalar(1.6);

  // the kit's mark for glass folded double: it holds more light and lets less through
  const { marks, kitIndexA, kitWeightA } = skin.geometry.attributes;
  const hand = skin.skeleton.bones.map((b) => /^(wrist|finger|metacarpal)/.test(b.name));
  for (let i = 0; i < marks.count; i++) {
    let share = 0;
    for (let k = 0; k < 4; k++) if (hand[kitIndexA.getComponent(i, k)]) share += kitWeightA.getComponent(i, k);
    if (share) marks.setY(i, share * 0.2);
  }
  marks.needsUpdate = true;

  const spots = [];
  for (const side of ["R", "L"]) {
    for (let finger = 1; finger <= 5; finger++) spots.push({ bone: `finger${finger}-2.${side}`, reach: REACH });
    for (const finger of [3, 5]) spots.push({ bone: `finger${finger}-1.${side}`, toward: `wrist.${side}`, reach: REACH * 1.3 });
  }
  const shade = { value: spots.map(() => new B.Vector4(0, -9, 0, 1)) };
  const metals = new Set();
  horn.group.traverse((o) => o.material?.isMeshStandardMaterial && metals.add(o.material));
  for (const metal of metals)
    metal.onBeforeCompile = (shader) => {
      shader.uniforms.shade = shade;
      shader.vertexShader =
        "varying vec3 vRoom;\n" +
        shader.vertexShader.replace("#include <project_vertex>", "#include <project_vertex>\nvRoom = (modelMatrix * vec4(transformed, 1.0)).xyz;");
      shader.fragmentShader =
        `varying vec3 vRoom; uniform vec4 shade[${spots.length}];\n` +
        shader.fragmentShader.replace(
          "#include <opaque_fragment>",
          `float dark = 0.0; for (int i = 0; i < ${spots.length}; i++) { vec3 d = (vRoom - shade[i].xyz) / shade[i].w; dark = max(dark, exp(-dot(d, d))); }
          outgoingLight *= 1.0 - ${SHADE} * dark;\n#include <opaque_fragment>`,
        );
    };
  return function follow() {
    spots.forEach(({ bone, toward, reach }, i) => {
      const at = human.at(bone);
      if (toward) at.lerp(human.at(toward), 0.4);
      shade.value[i].set(at.x, at.y, at.z, reach);
    });
  };
}
