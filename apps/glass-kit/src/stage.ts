/**
 * A room for the glass people: camera views that glide, a floor with a pool of light, a dark backdrop, a key light with soft shadows.
 */
import * as THREE from "three";
import { GlassPass, studioLights, type StudioColors } from "./pass";
import type { Human } from "./human";

export interface View {
  /** Where the camera stands and what it looks at, in metres. */
  from: [number, number, number];
  to: [number, number, number];
  fov?: number;
  /** Used instead of `from` on a narrow, tall stage. */
  tall?: { from: [number, number, number]; to: [number, number, number]; fov?: number };
}
export interface StageOptions {
  /** The dark of the room and the haze of light behind the performer. */
  background?: [string, string];
  /** False when the app builds its own floor and walls. */
  room?: boolean;
  /** The colours of the light from the front and of the light from behind. */
  key?: THREE.ColorRepresentation;
  rim?: THREE.ColorRepresentation;
  /** What glass and metal mirror, see `studioLights`. */
  studio?: StudioColors;
  maxRatio?: number;
}

export class Stage {
  readonly scene = new THREE.Scene();
  readonly camera = new THREE.PerspectiveCamera(28, 1, 0.05, 60);
  readonly renderer: THREE.WebGLRenderer;
  /** The spot of light on the floor and the haze behind: move it under the performer. */
  readonly floor: THREE.Mesh;
  private readonly pass: GlassPass;
  private readonly eye = new THREE.Vector3(0, 1.4, 5);
  private readonly aim = new THREE.Vector3(0, 1, 0);
  private readonly orbit = new THREE.Vector2();
  private readonly orbitTo = new THREE.Vector2();
  private view?: View;
  private lastRatio = 0;
  private slow = 0;
  private quality = 1;
  private smooth = 0;
  private retries = 2;

  constructor(
    readonly canvas: HTMLCanvasElement,
    private readonly views: Record<string, View>,
    options: StageOptions = {},
  ) {
    const r = (this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: "high-performance" }));
    r.toneMapping = THREE.ACESFilmicToneMapping;
    r.toneMappingExposure = 1.12;
    r.shadowMap.enabled = true;
    r.shadowMap.type = THREE.PCFSoftShadowMap;
    this.maxRatio = options.maxRatio ?? 1.75;
    const lights = studioLights(options.studio);
    const pm = new THREE.PMREMGenerator(r);
    this.scene.environment = pm.fromEquirectangular(lights).texture;
    pm.dispose();
    this.pass = new GlassPass(r, this.scene, this.camera, lights);

    const [far, near] = options.background ?? ["#0b131c", "#1d3144"];
    const haze = new THREE.Mesh(
      new THREE.SphereGeometry(24, 48, 24),
      new THREE.ShaderMaterial({
        side: THREE.BackSide,
        depthWrite: false,
        uniforms: { far: { value: new THREE.Color(far) }, near: { value: new THREE.Color(near) } },
        vertexShader: "varying vec3 p; void main() { p = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }",
        fragmentShader: "uniform vec3 far, near; varying vec3 p; float dot2(vec2 a) { return dot(a, a); } void main() { vec3 d = normalize(p); float h = exp(-dot2(vec2(d.x * 1.25, d.y - 0.05)) * 3.2) * (1.0 - smoothstep(-0.7, 0.3, d.z)); vec3 c = mix(far, near, h); vec2 q = d.xy; float b = 0.0; b += exp(-dot2((q - vec2(-0.42, 0.16)) * 38.0)) * 0.05; b += exp(-dot2((q - vec2(0.47, 0.22)) * 46.0)) * 0.06; b += exp(-dot2((q - vec2(0.36, 0.09)) * 60.0)) * 0.05; b += exp(-dot2((q - vec2(-0.55, 0.05)) * 52.0)) * 0.04; c += b * vec3(1.0, 0.66, 0.36) * step(d.z, 0.0); gl_FragColor = vec4(c, 1.0); }", // prettier-ignore
      }),
    );
    haze.renderOrder = -10;
    if (options.room !== false) this.scene.add(haze);
    this.floor = new THREE.Mesh(
      new THREE.CircleGeometry(9, 64).rotateX(-Math.PI / 2),
      new THREE.MeshStandardMaterial({ color: "#1a222b", roughness: 0.55, metalness: 0.1, envMapIntensity: 0.3, transparent: true }),
    );
    (this.floor.material as THREE.MeshStandardMaterial).onBeforeCompile = (s) => {
      s.vertexShader = s.vertexShader.replace("#include <common>", "#include <common>\nvarying vec2 vFloor;").replace("#include <begin_vertex>", "#include <begin_vertex>\nvFloor = position.xz;"); // prettier-ignore
      s.fragmentShader = s.fragmentShader.replace("#include <common>", "#include <common>\nvarying vec2 vFloor;").replace("#include <dithering_fragment>", "#include <dithering_fragment>\ngl_FragColor.a *= (1.0 - smoothstep(1.2, 6.5, length(vFloor)));"); // prettier-ignore
    };
    this.floor.receiveShadow = true;
    if (options.room !== false) this.scene.add(this.floor);
    const key = new THREE.DirectionalLight(options.key ?? "#fff4e6", 2.4);
    key.position.set(-2.6, 4.6, 3.2);
    key.target.position.set(0, 0.7, 0);
    key.castShadow = true;
    key.shadow.mapSize.set(2048, 2048);
    key.shadow.radius = 6;
    key.shadow.bias = -0.0004;
    key.shadow.normalBias = 0.01;
    Object.assign(key.shadow.camera, { left: -1.8, right: 1.8, top: 2, bottom: -1.6, near: 1, far: 10 });
    const rim = new THREE.DirectionalLight(options.rim ?? "#9fd0ff", 1.5);
    rim.position.set(3, 2.6, -3);
    const sky = new THREE.HemisphereLight("#bcd8f2", "#1a1410", 0.55);
    this.scene.add(key, key.target, rim, sky);
    this.cut(Object.keys(views)[0]);
  }
  private readonly maxRatio: number;

  /** Puts a person on stage. */
  add(human: Human): this {
    this.pass.add(human);
    return this;
  }

  private pick(name: string): View {
    const v = this.views[name];
    return this.camera.aspect < 0.9 && v.tall ? { ...v, ...v.tall } : v;
  }
  /** Moves the camera to a view; `cut` jumps there. */
  show(name: string): void {
    this.name = name;
    this.view = this.pick(name);
    this.orbitTo.set(0, 0);
  }
  cut(name: string): void {
    this.show(name);
    this.eye.set(...this.view!.from);
    this.aim.set(...this.view!.to);
    this.camera.fov = this.view!.fov ?? 28;
    this.orbit.set(0, 0);
  }
  /** Puts the camera anywhere at once, for a film. */
  place(view: View): void {
    this.view = view;
    this.orbitTo.set(0, 0);
    this.orbit.set(0, 0);
    this.eye.set(...view.from);
    this.aim.set(...view.to);
    this.camera.fov = view.fov ?? 28;
  }
  private name = "";
  /** Leans the camera around what it looks at, in radians: for a drag on an empty part of the stage. */
  lean(dx: number, dy: number): void {
    this.orbitTo.set(THREE.MathUtils.clamp(this.orbitTo.x + dx, -1.2, 1.2), THREE.MathUtils.clamp(this.orbitTo.y + dy, -0.35, 0.6));
  }

  private resize(): void {
    const w = Math.max(1, this.canvas.clientWidth), h = Math.max(1, this.canvas.clientHeight), ratio = Math.min(this.maxRatio, devicePixelRatio, 2300 / w) * this.quality; // prettier-ignore
    const size = this.renderer.getSize(new THREE.Vector2());
    if (size.x === w && size.y === h && this.lastRatio === ratio) return;
    this.lastRatio = ratio;
    this.renderer.setPixelRatio(ratio);
    this.renderer.setSize(w, h, false);
    const before = this.camera.aspect < 0.9;
    this.camera.aspect = w / h;
    if (before !== this.camera.aspect < 0.9 && this.name) this.cut(this.name);
  }

  /** Draws one picture. `dt` moves the camera; 0 finishes its move at once. */
  render(dt: number): void {
    this.resize();
    const v = this.view!, k = dt > 0 ? 1 - Math.exp(-dt * 4.2) : 1; // prettier-ignore
    this.eye.lerp(new THREE.Vector3(...v.from), k);
    this.aim.lerp(new THREE.Vector3(...v.to), k);
    this.orbit.lerp(this.orbitTo, dt > 0 ? 1 - Math.exp(-dt * 9) : 1);
    this.camera.fov += ((v.fov ?? 28) - this.camera.fov) * k;
    const arm = this.eye.clone().sub(this.aim), s = new THREE.Spherical().setFromVector3(arm); // prettier-ignore
    s.theta -= this.orbit.x;
    s.phi = THREE.MathUtils.clamp(s.phi - this.orbit.y, 0.08, 1.62);
    this.camera.position.copy(this.aim).add(arm.setFromSpherical(s));
    this.camera.lookAt(this.aim);
    this.camera.updateProjectionMatrix();
    this.pass.render();
  }

  /**
   * Calls `draw(seconds since the last picture)` for every picture. The resolution goes down while the machine cannot keep up and is tried again, twice, after five
   * smooth seconds: a busy start should not leave the picture coarse. Returns a stop function.
   */
  run(draw: (dt: number) => void): () => void {
    let last = performance.now(), id = 0; // prettier-ignore
    const tick = (now: number) => {
      id = requestAnimationFrame(tick);
      const dt = Math.min(0.1, (now - last) / 1000);
      last = now;
      this.slow = dt > 0.04 ? this.slow + 1 : Math.max(0, this.slow - 0.25);
      this.smooth = dt < 0.025 ? this.smooth + dt : 0;
      if (this.slow > 14 && this.quality > 0.5) {
        this.quality *= 0.75;
        this.slow = 0;
      } else if (this.quality < 1 && this.smooth > 5 && this.retries > 0) {
        this.quality = 1;
        this.retries--;
        this.smooth = 0;
      }
      draw(dt);
      this.render(dt);
    };
    id = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(id);
  }
}
