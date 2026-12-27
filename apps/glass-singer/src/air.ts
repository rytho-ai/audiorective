/**
 * The breath of a singer, drawn as light: it waits in the lungs, runs up the windpipe, takes the shape the throat and mouth give it and leaves
 * at the lips. The tube in the head is the airway of the simulation itself, station by station; grains of light move with the air: out while
 * the lungs empty, in while they fill.
 */
import * as THREE from "three";
import { glassUniforms } from "../../glass-kit/src/glass";
import type { Human } from "../../glass-kit/src/human";
import { STATIONS } from "./voice/face.js";

const GRAINS = 1700, PIPE = 14, N = PIPE + STATIONS, AROUND = 14; // prettier-ignore
const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
const mix = THREE.MathUtils.lerp, clamp = THREE.MathUtils.clamp, smooth = (x: number) => ((x = clamp(x, 0, 1)), x * x * (3 - 2 * x)); // prettier-ignore

export class Air {
  readonly group = new THREE.Group();
  private readonly lips = V();
  private readonly path = Array.from({ length: N }, () => V());
  private readonly radius = new Float32Array(N);
  private readonly grains: { phase: number; lung: THREE.Vector3; side: number; angle: number; off: number; size: number }[] = [];
  private readonly points: THREE.Points;
  private readonly tube: THREE.Mesh;
  private readonly lungs: THREE.Mesh[] = [];
  private readonly glow = { value: 0 };
  private readonly show = { value: 1 };

  constructor(
    private readonly human: Human,
    color: THREE.ColorRepresentation,
  ) {
    // the middle of the lips at rest, from the skin's own markings
    const skin = human.meshes.skin!.geometry, marks = skin.attributes.marks!, at = skin.attributes.position!; // prettier-ignore
    let n = 0;
    for (let i = 0; i < marks.count; i++) if (marks.getX(i) > 0.75) { this.lips.add(V().fromBufferAttribute(at, i)); n++; } // prettier-ignore
    this.lips.divideScalar(Math.max(1, n));
    this.lips.x = 0;
    const tint = { value: new THREE.Color(color) }, uniforms = { tint, glow: this.glow, show: this.show, px: glassUniforms.size }; // prettier-ignore
    const light = (extra: Partial<THREE.ShaderMaterialParameters>) =>
      new THREE.ShaderMaterial({ transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, uniforms, ...extra });

    let seed = 5;
    const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    for (let i = 0; i < GRAINS; i++) {
      const a = random() * 6.283, c = random() * 2 - 1, r = Math.cbrt(random()) * 0.92, s = Math.sqrt(1 - c * c); // prettier-ignore
      this.grains.push({ phase: random(), lung: V(Math.cos(a) * s * r, c * r, Math.sin(a) * s * r), side: i % 2 ? 1 : -1, angle: random() * 6.283, off: Math.sqrt(random()), size: 0.5 + random() ** 3 * 1.6 }); // prettier-ignore
    }
    const pg = new THREE.BufferGeometry();
    pg.setAttribute("position", new THREE.BufferAttribute(new Float32Array(GRAINS * 3), 3));
    pg.setAttribute("look", new THREE.BufferAttribute(new Float32Array(GRAINS * 2), 2));
    this.points = new THREE.Points(
      pg,
      light({
        vertexShader: "attribute vec2 look; varying float a; uniform vec2 px; void main() { a = look.y; vec4 p = modelViewMatrix * vec4(position, 1.0); gl_Position = projectionMatrix * p; float size = look.x * 0.0042 * projectionMatrix[1][1] * px.y * 0.5 / -p.z; a *= min(1.0, size * size / 4.0); gl_PointSize = clamp(size, 2.0, 40.0); }", // prettier-ignore
        fragmentShader: "uniform vec3 tint; uniform float show; varying float a; void main() { float d = length(gl_PointCoord - 0.5) * 2.0; float k = exp(-d * d * 4.5) * (1.0 - smoothstep(0.7, 1.0, d)); gl_FragColor = vec4(mix(tint, vec3(1.0), 0.35) * k * a * show, 1.0); }", // prettier-ignore
      }),
    );
    this.points.frustumCulled = false;

    const tg = new THREE.BufferGeometry(), index: number[] = []; // prettier-ignore
    for (let i = 0; i < N - 1; i++) for (let k = 0; k < AROUND; k++) { const a = i * (AROUND + 1) + k, b = a + AROUND + 1; index.push(a, b, a + 1, b, b + 1, a + 1); } // prettier-ignore
    tg.setIndex(index);
    tg.setAttribute("position", new THREE.BufferAttribute(new Float32Array(N * (AROUND + 1) * 3), 3));
    tg.setAttribute("normal", new THREE.BufferAttribute(new Float32Array(N * (AROUND + 1) * 3), 3));
    tg.setAttribute("along", new THREE.BufferAttribute(Float32Array.from({ length: N * (AROUND + 1) }, (_, i) => Math.floor(i / (AROUND + 1)) / (N - 1)), 1)); // prettier-ignore
    const soft = {
      vertexShader: "attribute float along; varying vec3 n, v; varying float s; void main() { s = along; n = normalMatrix * normal; vec4 p = modelViewMatrix * vec4(position, 1.0); v = -p.xyz; gl_Position = projectionMatrix * p; }", // prettier-ignore
    };
    this.tube = new THREE.Mesh(tg, light({ ...soft, fragmentShader: "uniform vec3 tint; uniform float glow, show; varying vec3 n, v; varying float s; void main() { float k = pow(abs(dot(normalize(n), normalize(v))), 1.6); gl_FragColor = vec4(tint * k * (0.05 + 0.34 * glow) * show * smoothstep(0.0, 0.12, s) * mix(1.0, 0.4, smoothstep(0.5, 0.75, s)) * (1.0 - smoothstep(0.93, 1.0, s)), 1.0); }" })); // prettier-ignore
    this.tube.frustumCulled = false;

    for (const side of [1, -1]) {
      const g = new THREE.SphereGeometry(1, 40, 28), p = g.attributes.position!; // prettier-ignore
      // a lung: narrow at the top, hollowed where the heart lies, flat below
      for (let i = 0; i < p.count; i++) {
        const x = p.getX(i) * side, y = p.getY(i), z = p.getZ(i), top = 1 - 0.42 * smooth((y + 0.2) / 1.2); // prettier-ignore
        p.setXYZ(i, side * (x * top * (x < 0 ? 0.72 : 1) + 0.12 * top), y < -0.55 ? -0.55 + (y + 0.55) * 0.5 : y, z * (0.55 + 0.45 * top));
      }
      g.computeVertexNormals();
      g.setAttribute("along", new THREE.BufferAttribute(new Float32Array(p.count), 1));
      const lung = new THREE.Mesh(g, light({ ...soft, fragmentShader: "uniform vec3 tint; uniform float glow, show; varying vec3 n, v; void main() { float c = abs(dot(normalize(n), normalize(v))); gl_FragColor = vec4(tint * (pow(c, 1.8) * 0.44 + pow(1.0 - c, 3.0) * 0.08) * (0.5 + 0.8 * glow) * show, 1.0); }" })); // prettier-ignore
      this.lungs.push(lung);
      this.group.add(lung);
    }
    this.group.add(this.tube, this.points);
    this.group.traverse((o) => (o.renderOrder = 5));
  }

  /** 0 hides the light, 1 is how the stage shows it, more brings it out. */
  set strength(x: number) {
    this.show.value = x;
    this.group.visible = x > 0;
  }

  /**
   * `volume` is how full the lungs are, 0 to 1; `level` how loud the voice is; `airway` holds STATIONS times x, y (cm), area (cm2).
   * Call after the person's pose is finished.
   */
  update(volume: number, level: number, airway: Float32Array | null, frame = 0): void {
    const h = this.human, { path, radius } = this; // prettier-ignore
    this.glow.value = level;
    const chest = h.rest.spine02!, top = h.rest.spine01!, k = (h.rest.head!.y - chest.y) / 0.39; // prettier-ignore
    const swell = 0.88 + 0.16 * volume, centre = (side: number) => V(side * 0.073 * k, mix(chest.y, top.y, 0.62), mix(chest.z, top.z, 0.5) + 0.022 * k); // prettier-ignore
    const size = V(0.062 * k, 0.128 * k, 0.078 * k).multiply(V(swell, 0.97 + 0.03 * volume, swell + 0.02 * volume)), turned = h.turned("spine02"); // prettier-ignore
    [1, -1].forEach((side, i) => {
      this.lungs[i]!.position.copy(h.carry("spine02", centre(side)));
      this.lungs[i]!.quaternion.copy(turned);
      this.lungs[i]!.scale.copy(size);
    });
    // windpipe, from the fork between the lungs to the voice box
    const voiceBox = this.lips.clone().add(V(0, -0.073 * k, -0.069 * k));
    const fork = V(0, top.y + 0.035 * k, top.z + 0.062 * k), neck = V(0, h.rest.neck01!.y - 0.005 * k, (fork.z + voiceBox.z) / 2 + 0.008 * k); // prettier-ignore
    const a = h.carry("spine02", fork), b = h.carry("neck01", neck), c = h.carry("neck03", voiceBox); // prettier-ignore
    for (let i = 0; i < PIPE; i++) {
      const u = i / PIPE, w = 1 - u; // prettier-ignore
      path[i]!.set(0, 0, 0).addScaledVector(a, w * w).addScaledVector(b, 2 * u * w).addScaledVector(c, u * u); // prettier-ignore
      radius[i] = 0.0078 * k * (1 - 0.35 * smooth((u - 0.8) / 0.2));
    }
    const head = h.bones.head!, rest = h.rest.head!, off = frame * STATIONS * 3; // prettier-ignore
    for (let i = 0; i < STATIONS; i++) {
      const u = i / (STATIONS - 1), x = airway ? airway[off + i * 3]! : 0, y = airway ? airway[off + i * 3 + 1]! : 0, area = airway ? airway[off + i * 3 + 2]! : 0; // prettier-ignore
      const p = path[PIPE + i]!.set(0, this.lips.y + (y - this.tractLips.y) * 0.01, this.lips.z - 0.006 + (x - this.tractLips.x) * 0.01).sub(rest).applyMatrix4(head.matrixWorld); // prettier-ignore
      if (i < 8) p.lerp(c, (1 - u * 5) ** 2 * (i < 8 ? 1 : 0));
      radius[PIPE + i] = Math.sqrt(Math.max(0.004, area) / Math.PI) * 0.0092;
    }
    this.drawTube();
    this.drawGrains(volume, level, centre, size, turned);
  }
  /** Where the lips are in the simulation, in its centimetres; set from the first airway seen. */
  readonly tractLips = new THREE.Vector2(6.9, 7.2);

  private drawTube(): void {
    const p = this.tube.geometry.attributes.position as THREE.BufferAttribute, n = this.tube.geometry.attributes.normal as THREE.BufferAttribute; // prettier-ignore
    const across = V(1, 0, 0).applyQuaternion(this.human.turned("head")), t = V(), up = V(), r = V(); // prettier-ignore
    for (let i = 0; i < N; i++) {
      t.copy(this.path[Math.min(N - 1, i + 1)]!).sub(this.path[Math.max(0, i - 1)]!).normalize(); // prettier-ignore
      up.copy(t).cross(across).normalize();
      const flat = i > PIPE + 8 ? 1.35 : 1; // a mouth is wider than it is high
      for (let k = 0; k <= AROUND; k++) {
        const a = (k / AROUND) * Math.PI * 2, j = i * (AROUND + 1) + k; // prettier-ignore
        r.set(0, 0, 0).addScaledVector(across, Math.cos(a)).addScaledVector(up, Math.sin(a)); // prettier-ignore
        n.setXYZ(j, r.x, r.y, r.z);
        const o = this.path[i]!, q = this.radius[i]!; // prettier-ignore
        p.setXYZ(j, o.x + across.x * Math.cos(a) * q * flat + up.x * Math.sin(a) * (q / flat), o.y + across.y * Math.cos(a) * q * flat + up.y * Math.sin(a) * (q / flat), o.z + across.z * Math.cos(a) * q * flat + up.z * Math.sin(a) * (q / flat)); // prettier-ignore
      }
    }
    p.needsUpdate = n.needsUpdate = true;
  }

  private drawGrains(volume: number, level: number, centre: (side: number) => THREE.Vector3, size: THREE.Vector3, turned: THREE.Quaternion): void {
    // prettier-ignore
    const p = this.points.geometry.attributes.position as THREE.BufferAttribute, look = this.points.geometry.attributes.look as THREE.BufferAttribute; // prettier-ignore
    const lungs = [1, -1].map((s) => this.human.carry("spine02", centre(s))), out = V(0, -0.06, 1).applyQuaternion(this.human.turned("head")).normalize(), q = V(), hilum = V(), d = V(); // prettier-ignore
    const end = this.path[N - 1]!, first = this.path[0]!; // prettier-ignore
    const across = V(1, 0, 0).applyQuaternion(turned);
    this.grains.forEach((g, i) => {
      let s = g.phase - volume * 2.4;
      s -= Math.floor(s);
      let bright = 0.5, wide = g.size; // prettier-ignore
      if (s < 0.8) {
        // most of the way is the slow gathering inside the lungs
        const u = smooth(s / 0.80) ** 1.9, middle = lungs[g.side > 0 ? 0 : 1]!; // prettier-ignore
        q.copy(g.lung).multiply(size).applyQuaternion(turned).add(middle); // prettier-ignore
        hilum.copy(middle).lerp(first, 0.55);
        q.multiplyScalar((1 - u) ** 2).addScaledVector(hilum, 2 * u * (1 - u)).addScaledVector(first, u * u); // prettier-ignore
        bright = 0.24 + 0.14 * u; // prettier-ignore
      } else if (s < 0.955) {
        const x = ((s - 0.8) / 0.155) * (N - 1), k = Math.min(N - 2, Math.floor(x)), u = x - k, r = mix(this.radius[k]!, this.radius[k + 1]!, u) * 0.85 * g.off; // prettier-ignore
        d.copy(this.path[k + 1]!).sub(this.path[k]!).normalize(); // prettier-ignore
        q.copy(this.path[k]!).lerp(this.path[k + 1]!, u); // prettier-ignore
        const up = d.clone().cross(across).normalize(); // prettier-ignore
        q.addScaledVector(across, Math.cos(g.angle) * r).addScaledVector(up, Math.sin(g.angle) * r); // prettier-ignore
        bright = (0.26 + 0.36 * level) * (1 - 0.72 * smooth((k - PIPE - 14) / 12));
        wide *= 0.48;
      } else {
        const u = (s - 0.955) / 0.045, spread = 0.005 + 0.05 * u; // prettier-ignore
        q.copy(end).addScaledVector(out, 0.012 + 0.26 * u ** 0.85); // prettier-ignore
        const up = out.clone().cross(across).normalize(); // prettier-ignore
        q.addScaledVector(across, Math.cos(g.angle) * g.off * spread * 1.2).addScaledVector(up, Math.sin(g.angle) * g.off * spread); // prettier-ignore
        bright = (1 - u) ** 2 * level * 0.35;
        wide *= 0.7 + 0.8 * u;
      }
      p.setXYZ(i, q.x, q.y, q.z);
      look.setXY(i, wide * 2.5, bright);
    });
    p.needsUpdate = look.needsUpdate = true;
  }
}
