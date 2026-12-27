/** The glass a person is made of. It bends the picture behind it (`plate`, drawn first by the stage), catches the studio lights and glows at its edges. */
import * as THREE from "three";

/** One person's glass: `tint` colours what is seen through, `rim` and `rim2` light the two edges, `cloth` is the frosted glass they wear. */
export interface GlassLook {
  tint: THREE.ColorRepresentation;
  rim: THREE.ColorRepresentation;
  rim2: THREE.ColorRepresentation;
  cloth: THREE.ColorRepresentation;
  /** How strongly the lips are coloured, 0 to 1. */
  lips?: number;
}
export const LOOKS = {
  ice: { tint: "#cfeaff", rim: "#8fd0ff", rim2: "#ffd2a8", cloth: "#8fc3e8" },
  honey: { tint: "#ffdca0", rim: "#ffc065", rim2: "#ffe9c4", cloth: "#d9b27a" },
  jade: { tint: "#c4efdc", rim: "#8ff0c8", rim2: "#ffe0a8", cloth: "#5fb79b", lips: 0.9 },
  smoke: { tint: "#e4e2f2", rim: "#c9c4ff", rim2: "#ffd9b0", cloth: "#8c8bb8" },
} satisfies Record<string, GlassLook>;

/** Shared by every glass surface on the page; the stage fills these in. */
export const glassUniforms = {
  plate: { value: null as THREE.Texture | null },
  studio: { value: null as THREE.Texture | null },
  size: { value: new THREE.Vector2(1, 1) },
  depths: { value: null as THREE.Texture | null },
  lens: { value: new THREE.Vector2(0.05, 60) },
};

const vertex = /* glsl */ `
#include <common>
#include <morphtarget_pars_vertex>
#include <skinning_pars_vertex>
attribute float iris; varying float vIris; attribute vec2 marks; varying vec2 vMarks;
varying vec3 vN; varying vec3 vP; varying vec3 vRest;
void main() {
  vIris = iris; vMarks = marks;
  #include <beginnormal_vertex>
  #include <skinbase_vertex>
  #include <skinnormal_vertex>
  #include <defaultnormal_vertex>
  #include <begin_vertex>
  vRest = position;
  #include <morphtarget_vertex>
  #include <skinning_vertex>
  #include <project_vertex>
  vN = transformedNormal; vP = mvPosition.xyz;
}`;
const fragment = /* glsl */ `
#include <common>
uniform sampler2D plate, studio; uniform vec2 size; uniform vec3 tint, rim, rim2; uniform sampler2D depths; uniform vec2 lens; uniform float frost, bend, body, sheen, strands, eye, rouge; uniform vec3 eyeAt; varying float vIris; varying vec2 vMarks;
varying vec3 vN; varying vec3 vP; varying vec3 vRest;
vec3 seen(vec2 uv, float lod) { return textureLod(plate, clamp(uv, vec2(0.002), vec2(0.998)), lod).rgb; }
// frosted glass spreads what is behind it: a small disc of samples, so that the steps of the smaller pictures do not show
vec3 spread(vec2 uv, float lod) { vec3 sum = seen(uv, lod - 1.0) * 0.14; float r = exp2(lod) * 1.15; for (int i = 0; i < 12; i++) { float a = float(i) * 2.3999632, q = sqrt((float(i) + 0.8) / 12.0); sum += seen(uv + vec2(cos(a), sin(a)) * q * r / size, lod - 1.2) * mix(0.092, 0.055, q); } return sum * (1.0 / (0.14 + 12.0 * 0.0672)); }
vec3 lights(vec3 d, float lod) { vec3 w = inverseTransformDirection(d, viewMatrix); return textureLod(studio, vec2(atan(w.x, w.z) * 0.15915494 + 0.5, asin(clamp(w.y, -1.0, 1.0)) * 0.31830989 + 0.5), lod).rgb; }
void main() {
  vec3 n = normalize(gl_FrontFacing ? vN : -vN), v = normalize(-vP);
  if (strands > 0.0) { float s = sin(atan(vRest.x, vRest.z - 0.02) * 74.0 + sin(vRest.y * 26.0) * 1.3); n = normalize(n + vec3(s * 0.13 * strands, 0.0, 0.0)); }
  float c = clamp(dot(n, v), 0.0, 1.0), edge = pow(1.0 - c, 2.6), f = 0.045 + 0.9 * pow(1.0 - c, 4.2);
  vec2 uv = gl_FragCoord.xy / size, off = n.xy * bend * (0.35 + 0.65 * edge) / max(0.35, -vP.z) * vec2(size.y / size.x, 1.0);
  // what lies just behind the surface is hardly moved, what stands far behind is
  float z = texture2D(depths, uv).r, far = lens.x * lens.y / (lens.y - z * (lens.y - lens.x)); off *= smoothstep(0.02, 0.7, far + vP.z);
  float lod = frost * 6.0;
  vec3 behind = frost > 0.5 ? spread(uv - off, lod) : vec3(seen(uv - off * 0.94, lod).r, seen(uv - off, lod).g, seen(uv - off * 1.07, lod).b);
  // light gathers inside a thick piece: brighter toward the key light, darker where the glass turns away
  float gather = 0.5 + 0.5 * dot(n, normalize(vec3(-0.45, 0.65, 0.5)));
  vec3 inside = tint * mix(tint, vec3(1.0), 0.15) * (0.022 + 0.10 * gather * gather) * body;
  vec3 through = behind * mix(vec3(1.0), tint, 0.75) * (1.0 - 0.55 * edge) * (1.0 - 0.25 * frost);
  vec3 back = lights(refract(-v, -n, 0.72), 2.5 + frost * 3.0) * 0.10 * tint;
  vec3 spark = lights(reflect(-v, n), 0.8 + frost * 4.0) * (f + 0.05 * sheen) * sheen;
  float side = smoothstep(-0.55, 0.55, n.x);
  vec3 glow = mix(rim2, rim, side) * edge * (0.42 + 0.25 * gather) * (1.0 - 0.35 * frost);
  // lips and brows are tinted glass; a hem is cloth folded double
  float lip = smoothstep(0.42, 0.72, vMarks.x) * rouge, hem = smoothstep(0.0, 0.3, vMarks.y) * (1.0 - 0.35 * smoothstep(0.80, 1.0, vMarks.y));
  vec2 b = vec2(abs(vRest.x) - eyeAt.x + 0.015, vRest.y - eyeAt.y); float along = b.x / 0.040, arch = 0.0165 + 0.0065 * sin(3.1416 * pow(clamp(along, 0.0, 1.0), 1.25)) - 0.001 * along;
  float brow = (1.0 - smoothstep(0.45, 1.0, abs(b.y - arch) / mix(0.0040, 0.0012, clamp(along, 0.0, 1.0)))) * smoothstep(-0.05, 0.10, along) * (1.0 - smoothstep(0.85, 1.03, along)) * step(eyeAt.z - 0.02, vRest.z) * step(0.0, eyeAt.y) * (0.82 + 0.18 * sin(b.x * 2600.0 + b.y * 1500.0));
  through *= mix(vec3(1.0), rim * 0.55, lip * 0.75); inside += rim * (0.10 + 0.16 * gather) * lip; spark *= 1.0 + 0.6 * lip;
  through *= 1.0 - 0.82 * brow; inside *= 1.0 - 0.6 * brow; spark *= 1.0 - 0.7 * brow; back *= 1.0 - brow;
  inside *= 1.0 + 0.55 * hem; through *= 1.0 - 0.3 * hem;
  if (eye > 0.0) { float a = vIris, in_ = (1.0 - smoothstep(0.45, 0.50, a)); inside *= 1.0 - 0.9 * in_; inside += tint * 0.10 * (1.0 - in_) + rim * 0.16 * in_ * smoothstep(0.20, 0.42, a); through *= 1.0 - 0.75 * in_; glow *= 1.0 - in_; }
  gl_FragColor = vec4(through + inside + back + spark + glow, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

const PARTS: Record<string, Partial<Record<"frost" | "bend" | "body" | "sheen" | "strands", number>>> = {
  skin: {},
  shirt: { frost: 0.8, body: 2.6, sheen: 0.22, bend: 0.04 },
  skirt: { frost: 0.7, body: 2.2, sheen: 0.3, bend: 0.05 },
  lashes: { frost: 1, body: 0.5, sheen: 0.1 },
  trousers: { frost: 0.8, body: 1.7, sheen: 0.2, bend: 0.04 },
  hair: { frost: 0.45, body: 0.9, sheen: 0.55, strands: 1 },
  eyes: { body: 2.4, sheen: 1.5, frost: 0.4 },
};

const EIGHT = ["A", "B"].flatMap((half) => [..."xyzw"].map((c) => `skinEight += kitWeight${half}.${c} * getBoneMatrix(kitIndex${half}.${c});`)).join(" "); // prettier-ignore

/**
 * Makes a glass material move with the eight bones of `kitIndexA`, `kitIndexB` and their weights. It works on the shader as it is when
 * compiled: a material whose skinning an app has already rewritten is left alone.
 */
export function eightBones(material: THREE.Material): void {
  material.onBeforeCompile = (shader) => {
    const chunks = ["#include <skinbase_vertex>", "#include <skinnormal_vertex>", "#include <skinning_vertex>"] as const;
    if (!chunks.every((c) => shader.vertexShader.includes(c))) return;
    shader.vertexShader =
      "attribute vec4 kitIndexA, kitWeightA, kitIndexB, kitWeightB;\n" +
      shader.vertexShader
        .replace(chunks[0], `mat4 skinEight = mat4(0.0); ${EIGHT} skinEight = bindMatrixInverse * skinEight * bindMatrix;`)
        .replace(chunks[1], "objectNormal = (skinEight * vec4(objectNormal, 0.0)).xyz;")
        .replace(chunks[2], "transformed = (skinEight * vec4(transformed, 1.0)).xyz;");
  };
}

/** `eye` is where the left eye rests: the brows are drawn from there. */
export function glassMaterial(part: string, look: GlassLook, eye?: THREE.Vector3): THREE.Material {
  // teeth and tongue are solid and drawn with the glass, so they show only in an open mouth
  if (part.startsWith("teeth"))
    return new THREE.MeshPhysicalMaterial({
      color: new THREE.Color("#ffffff").lerp(new THREE.Color(look.tint), 0.55),
      roughness: 0.3,
      clearcoat: 0.6,
      envMapIntensity: 0.9,
    });
  if (part === "tongue")
    return new THREE.MeshPhysicalMaterial({
      color: new THREE.Color("#c8604f").lerp(new THREE.Color(look.cloth), 0.25),
      roughness: 0.4,
      clearcoat: 0.7,
      envMapIntensity: 0.9,
    });
  const p = { frost: 0, bend: 0.085, body: 1, sheen: 1, strands: 0, eye: part === "eyes" ? 1 : 0, rouge: look.lips ?? 0.45, ...PARTS[part] }, cloth = part === "shirt" || part === "trousers" || part === "skirt"; // prettier-ignore
  const tint = new THREE.Color(cloth ? look.cloth : look.tint);
  if (part === "trousers") tint.lerp(new THREE.Color("#22303e"), 0.55);
  if (part === "hair") tint.multiply(new THREE.Color(look.cloth)).lerp(new THREE.Color(look.cloth), 0.4);
  if (part === "lashes") tint.set("#30353a");
  const m = new THREE.ShaderMaterial({
    vertexShader: vertex,
    fragmentShader: fragment,
    side: THREE.DoubleSide,
    uniforms: {
      ...glassUniforms,
      tint: { value: tint },
      rim: { value: new THREE.Color(look.rim) },
      rim2: { value: new THREE.Color(look.rim2) },
      eyeAt: { value: part === "skin" && eye ? eye : new THREE.Vector3(0, -9, 0) },
      ...Object.fromEntries(Object.entries(p).map(([k, value]) => [k, { value }])),
    },
  });
  m.name = `glass ${part}`;
  return m;
}
