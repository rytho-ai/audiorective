/**
 * The club: warm dark backdrop, lights, a floor that fades out, the amplifier and the four camera views. Metres, y up, floor
 * at y = 0, the performer faces +z. The glass is drawn by the kit's GlassPass, which bends what is behind it.
 */
import * as THREE from "three";
import { GlassPass, studioLights } from "../../glass-kit/src/pass";
import type { Human } from "../../glass-kit/src/human";
import { createAmp, createBass, fretX, SCALE } from "./bass";
import { bassMount } from "./bassist";

export const ampMount = { position: new THREE.Vector3(-0.72, 0, -0.3), rotation: new THREE.Euler(0, 0.4, 0) };

export const VIEWS = ["Wide", "Fretting hand", "Plucking hand", "Strings"] as const;
export type View = (typeof VIEWS)[number];

const BACKDROP = `
uniform float time; varying vec3 p;
float dot2(vec2 a) { return dot(a, a); }
void main() {
  vec3 d = normalize(p);
  float behind = 1.0 - smoothstep(-0.6, 0.35, d.z);
  float halo = exp(-dot2(vec2(d.x * 1.5, (d.y - 0.03) * 1.15)) * 7.0) * behind;
  float low = exp(-pow((d.y + 0.16) * 5.0, 2.0)) * behind;
  vec3 c = mix(vec3(0.0065, 0.0038, 0.0026), vec3(0.075, 0.033, 0.012), halo);
  c += vec3(0.02, 0.008, 0.003) * low;
  vec2 q = d.xy; float b = 0.0;
  b += exp(-dot2((q - vec2(-0.3, 0.13)) * 60.0)) * 0.09;
  b += exp(-dot2((q - vec2(0.27, 0.17)) * 74.0)) * 0.11;
  b += exp(-dot2((q - vec2(0.34, 0.06)) * 90.0)) * 0.07;
  b += exp(-dot2((q - vec2(-0.21, 0.2)) * 95.0)) * 0.05;
  c += b * vec3(1.0, 0.55, 0.22) * step(d.z, 0.0);
  gl_FragColor = vec4(c, 1.0);
}`;

export function createStage(canvas: HTMLCanvasElement) {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, preserveDrawingBuffer: true });
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.1;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  const scene = new THREE.Scene();
  const lights = studioLights(["#ffe2b8", "#ffb45e", "#ff9a52", "#c9d4ff"]);
  const pmrem = new THREE.PMREMGenerator(renderer);
  scene.environment = pmrem.fromEquirectangular(lights).texture;
  scene.environmentIntensity = 1;
  pmrem.dispose();
  const camera = new THREE.PerspectiveCamera(22, 2, 0.02, 40);

  const backdrop = new THREE.Mesh(
    new THREE.SphereGeometry(16, 48, 24),
    new THREE.ShaderMaterial({
      side: THREE.BackSide,
      depthWrite: false,
      uniforms: { time: { value: 0 } },
      vertexShader: "varying vec3 p; void main() { p = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }",
      fragmentShader: BACKDROP,
    }),
  );
  backdrop.position.y = 1.15;
  backdrop.renderOrder = -10;
  scene.add(backdrop);

  const key = new THREE.DirectionalLight(0xffdcb0, 2.3);
  key.position.set(1.5, 3, 2.2);
  key.target.position.set(0, 0.9, 0);
  key.castShadow = true;
  key.shadow.mapSize.set(2048, 2048);
  Object.assign(key.shadow.camera, { left: -1.6, right: 1.6, top: 1.8, bottom: -1.4, near: 0.5, far: 8 });
  key.shadow.bias = -0.0003;
  key.shadow.normalBias = 0.006;
  const rim = new THREE.DirectionalLight(0xff9a48, 1.7);
  rim.position.set(-2, 2, -1.8);
  const fill = new THREE.DirectionalLight(0xc2ccff, 0.4);
  fill.position.set(-1.6, 1, 2);
  scene.add(key, key.target, rim, fill, new THREE.HemisphereLight(0xffd9b0, 0x1a0e08, 0.35));

  const floorMaterial = new THREE.MeshStandardMaterial({ color: 0x2a1a10, roughness: 0.5, metalness: 0.1, envMapIntensity: 0.2, transparent: true });
  floorMaterial.onBeforeCompile = (s) => {
    s.vertexShader = s.vertexShader
      .replace("#include <common>", "#include <common>\nvarying vec2 vFloor;")
      .replace("#include <begin_vertex>", "#include <begin_vertex>\nvFloor = position.xz;");
    s.fragmentShader = s.fragmentShader
      .replace("#include <common>", "#include <common>\nvarying vec2 vFloor;")
      .replace("#include <dithering_fragment>", "#include <dithering_fragment>\ngl_FragColor.a *= 1.0 - smoothstep(0.5, 2.6, length(vFloor));");
  };
  const floor = new THREE.Mesh(new THREE.CircleGeometry(3, 64).rotateX(-Math.PI / 2), floorMaterial);
  floor.receiveShadow = true;
  scene.add(floor);

  const bass = createBass();
  bass.group.position.copy(bassMount.position);
  bass.group.rotation.copy(bassMount.rotation);
  const amp = createAmp();
  amp.position.copy(ampMount.position);
  amp.rotation.copy(ampMount.rotation);
  scene.add(bass.group, amp);
  // the valves throw a little light on the floor and the wall behind
  const valve = new THREE.PointLight(0xff8a30, 0.5, 2.2, 2);
  valve.position.set(0.1, 0.42, 0.24);
  const back = new THREE.PointLight(0xff7a28, 0.6, 1.8, 2);
  back.position.set(0, 0.6, -0.42);
  amp.add(valve, back);
  scene.updateMatrixWorld(true);
  const pass = new GlassPass(renderer, scene, camera, lights);

  // the camera holds still while the bass sways: views are framed on where it hangs at rest
  const hung = new THREE.Matrix4().compose(bassMount.position, new THREE.Quaternion().setFromEuler(bassMount.rotation), new THREE.Vector3(1, 1, 1));

  const onBass = (x: number, y: number, z = 0.02) => new THREE.Vector3(x, y, z).applyMatrix4(hung);
  const along = (x: number, y: number, z: number) => v(x, y, z).transformDirection(hung);
  const at = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
  const onAmp = (x: number, y: number, z: number) => amp.localToWorld(new THREE.Vector3(x, y, z));
  const v = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z).normalize();

  /** What a view must hold, and from where: the camera backs off until every point fits, whatever the screen's shape. */
  function framing(view: View, hand: number): { points: THREE.Vector3[]; from: THREE.Vector3; margin: number } {
    switch (view) {
      case "Wide":
        return {
          points: [
            at(0, 1.74, 0.05),
            // the floor under her feet, clear of the hint line
            at(0, -0.1, 0.2),
            at(-0.27, 0, 0.12),
            at(0.3, 0, 0.22),
            at(-0.47, 1.15, 0),
            onBass(SCALE + 0.21, 0.05),
            onBass(SCALE + 0.2, -0.05),
            onAmp(-0.25, 0, 0.1),
            onAmp(-0.25, 0.5, 0.1),
            onAmp(0.25, 0, 0.1),
          ],
          from: v(0.12, 0.1, 1),
          margin: camera.aspect < 1 ? 1.08 : 1.04,
        };
      case "Fretting hand": {
        const a = fretX(Math.max(0, hand - 1.4)),
          b = fretX(hand + 4.2);
        return {
          points: [onBass(a + 0.02, 0.07), onBass(a + 0.02, -0.12), onBass(b - 0.02, 0.07), onBass(b - 0.02, -0.12)],
          from: v(0.2, 0.22, 1),
          margin: 1.08,
        };
      }
      case "Plucking hand":
        return {
          points: [onBass(0.05, 0.13, 0.08), onBass(0.06, -0.06), onBass(0.24, 0.12, 0.08), onBass(0.24, -0.06)],
          from: v(0.3, 0.2, 1),
          margin: 1.04,
        };
      case "Strings":
        return {
          // over her shoulder of the bass: both hands on the four strings, the way a player glances down at them
          points: [onBass(0.07, 0.09), onBass(0.07, -0.07), onBass(SCALE + 0.17, 0.07), onBass(SCALE + 0.17, -0.06)],
          from: along(0.05, 0.55, 0.83),
          margin: 1.04,
        };
    }
  }

  const goal = { position: new THREE.Vector3(), target: new THREE.Vector3() };
  const look = new THREE.Vector3();
  function aim(view: View, hand: number) {
    const { points, from, margin } = framing(view, hand);
    const right = new THREE.Vector3(0, 1, 0).cross(from).normalize();
    const up = from.clone().cross(right);
    const box = new THREE.Box3().setFromPoints(points);
    const center = box.getCenter(goal.target);
    // centre the points as the camera sees them, then back off until the widest of them is inside
    let lo = Infinity,
      hi = -Infinity,
      low = Infinity,
      high = -Infinity;
    for (const p of points) {
      const r = p.clone().sub(center);
      lo = Math.min(lo, r.dot(right));
      hi = Math.max(hi, r.dot(right));
      low = Math.min(low, r.dot(up));
      high = Math.max(high, r.dot(up));
    }
    center.addScaledVector(right, (lo + hi) / 2).addScaledVector(up, (low + high) / 2);
    const tv = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)),
      th = tv * camera.aspect;
    let distance = 0.1;
    for (const p of points) {
      const r = p.clone().sub(center);
      distance = Math.max(distance, (margin * Math.abs(r.dot(right))) / th + r.dot(from), (margin * Math.abs(r.dot(up))) / tv + r.dot(from));
    }
    goal.position.copy(center).addScaledVector(from, distance);
  }

  let fresh = true;
  // a machine that cannot keep up gets a coarser picture, so that the page stays in time
  let quality = 1,
    slow = 0;
  function resize() {
    const w = canvas.clientWidth,
      h = canvas.clientHeight;
    if (!w || !h) return;
    const ratio = Math.min(1.6, 1920 / w, devicePixelRatio) * quality;
    renderer.setDrawingBufferSize(w, h, ratio);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    fresh = true;
  }

  /** Draws with the camera anywhere, for a film. */
  function shoot(from: [number, number, number], to: [number, number, number], fov: number) {
    const lens = camera.fov;
    camera.position.set(...from);
    camera.lookAt(...to);
    camera.fov = fov;
    camera.updateProjectionMatrix();
    pass.render();
    camera.fov = lens;
    camera.updateProjectionMatrix();
    fresh = true;
  }

  function draw(view: View, hand: number, dt: number) {
    slow = dt > 0.045 ? slow + 1 : Math.max(0, slow - 0.25);
    if (slow > 14 && quality > 0.55) {
      quality *= 0.75;
      slow = 0;
      resize();
    }
    aim(view, hand);
    const k = fresh ? 1 : 1 - Math.exp(-dt / 0.22);
    fresh = false;
    camera.position.lerp(goal.position, k);
    look.lerp(goal.target, k);
    camera.lookAt(look);
    pass.render();
  }

  return {
    /** Puts the player on stage, with what is worn or carried. */
    add(human: Human, carried: THREE.Object3D) {
      carried.traverse((o) => (o.castShadow = true));
      scene.add(carried);
      pass.add(human);
    },
    renderer,
    scene,
    camera,
    bass,
    amp,
    resize,
    draw,
    shoot,
    /** The next frame jumps to the view without easing. */
    cut: () => (fresh = true),
  };
}
