// The room around the kit: a dark backdrop for the glass to bend, a reflection sky for the metal, warm and cool lights,
// a floor and a rug, and the four views.
import * as THREE from "three";
import type { Human } from "../../glass-kit/src/human";
import { GlassPass } from "../../glass-kit/src/pass";
import { Quality } from "../../glass-kit/src/quality";

export type View = "Wide" | "Hands" | "Feet" | "Overhead";
/** Where each view stands, what it looks at, its lens, and the width and height in metres it must keep in frame. */
const VIEWS: Record<View, { from: [number, number, number]; to: [number, number, number]; fov: number; width: number; height: number }> = {
  // from the house, on the drummer's front left: the face, both hands, and no tom in front of the legs
  Wide: { from: [2.75, 1.55, 1.75], to: [-0.02, 0.68, 0.26], fov: 28, width: 1.8, height: 1.98 },
  Hands: { from: [-0.55, 1.95, 2.3], to: [0.0, 1.0, 0.2], fov: 27, width: 1.2, height: 1.0 },
  Feet: { from: [1.0, 0.8, -0.75], to: [0.1, 0.22, 0.36], fov: 34, width: 0.95, height: 0.75 },
  Overhead: { from: [0, 3.0, -0.28], to: [0, 0.65, 0.34], fov: 36, width: 1.95, height: 1.4 },
};

export function createStage(canvas: HTMLCanvasElement) {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, preserveDrawingBuffer: true });
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.05;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(30, 2, 0.05, 40);

  // soft boxes of a studio, for the chrome and the bronze to mirror
  const sky = document.createElement("canvas");
  sky.width = 1024;
  sky.height = 512;
  const c = sky.getContext("2d", { willReadFrequently: true })!;
  const gradient = c.createLinearGradient(0, 0, 0, 512);
  ["#8b93ab", "#3a4a66", "#161b2a", "#07090f", "#3a2a20", "#0a0a10"].forEach((col, i) => gradient.addColorStop(i / 5, col));
  c.fillStyle = gradient;
  c.fillRect(0, 0, 1024, 512);
  c.filter = "blur(5px)";
  for (const [x, y, w, h, col] of [
    [40, 80, 130, 200, "#ffd9a6"],
    [250, 40, 50, 200, "#ffffff"],
    [380, 16, 300, 90, "#fff6e4"],
    [0, 0, 1024, 40, "#b7a58c"],
    [700, 70, 36, 230, "#a9dcff"],
    [860, 110, 110, 150, "#e9eeff"],
    [0, 236, 1024, 10, "#8a6a50"],
  ] as const) {
    c.fillStyle = col;
    c.fillRect(x, y, w, h);
  }
  const texture = new THREE.CanvasTexture(sky);
  texture.mapping = THREE.EquirectangularReflectionMapping;
  texture.colorSpace = THREE.SRGBColorSpace;
  const pmrem = new THREE.PMREMGenerator(renderer);
  scene.environment = pmrem.fromEquirectangular(texture).texture;
  texture.dispose();
  pmrem.dispose();

  scene.add(new THREE.HemisphereLight(0x9db4d8, 0x1b120c, 0.5));
  const key = new THREE.SpotLight(0xffe2bd, 22, 9, 0.6, 0.55, 1.6);
  key.position.set(1.4, 3.2, 1.3);
  key.target.position.set(-0.05, 0.4, 0.4);
  key.castShadow = true;
  key.shadow.mapSize.set(2048, 2048);
  key.shadow.bias = -0.0002;
  key.shadow.normalBias = 0.02;
  scene.add(key, key.target);
  const rim = new THREE.DirectionalLight(0x7ab6ff, 1.5);
  rim.position.set(-2, 1.6, -1.6);
  const fill = new THREE.DirectionalLight(0xffb27a, 0.55);
  fill.position.set(-1.8, 1.0, 2.2);
  scene.add(rim, fill);

  // deep blue-green, with a soft warm glow low behind the drummer (who is seen from +z)
  const backdrop = new THREE.Mesh(
    new THREE.SphereGeometry(20, 48, 24),
    new THREE.ShaderMaterial({
      side: THREE.BackSide,
      depthWrite: false,
      vertexShader: "varying vec3 p; void main() { p = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }",
      fragmentShader: `varying vec3 p;
        void main() {
          vec3 d = normalize(p);
          vec3 c = mix(vec3(0.0035, 0.010, 0.014), vec3(0.008, 0.028, 0.034), smoothstep(-0.5, 0.35, d.y));
          float back = 1.0 - smoothstep(-0.75, 0.55, d.z);
          c += vec3(0.010, 0.040, 0.046) * back * exp(-pow(d.y + 0.05, 2.0) * 9.0);
          c += vec3(0.105, 0.045, 0.014) * exp(-(pow(d.x - 0.22, 2.0) * 5.0 + pow(d.y + 0.2, 2.0) * 22.0)) * back;
          gl_FragColor = vec4(c, 1.0);
        }`,
    }),
  );
  backdrop.renderOrder = -10;
  scene.add(backdrop);
  const floorMaterial = new THREE.MeshStandardMaterial({
    color: 0x121c22,
    roughness: 0.7,
    metalness: 0.05,
    envMapIntensity: 0.25,
    transparent: true,
  });
  floorMaterial.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", "#include <common>\nvarying vec2 vFloor;")
      .replace("#include <begin_vertex>", "#include <begin_vertex>\nvFloor = position.xz;");
    shader.fragmentShader = shader.fragmentShader
      .replace("#include <common>", "#include <common>\nvarying vec2 vFloor;")
      .replace("#include <dithering_fragment>", "#include <dithering_fragment>\ngl_FragColor.a *= 1.0 - smoothstep(0.9, 4.2, length(vFloor));");
  };
  const floor = new THREE.Mesh(new THREE.CircleGeometry(4.5, 64).rotateX(-Math.PI / 2), floorMaterial);
  floor.position.y = -0.004;
  floor.receiveShadow = true;
  scene.add(floor);

  // the drummer's rug, with a border woven into it
  const rug = document.createElement("canvas");
  rug.width = rug.height = 512;
  const r = rug.getContext("2d", { willReadFrequently: true })!;
  r.fillStyle = "#26151b";
  r.fillRect(0, 0, 512, 512);
  for (const [inset, col, w] of [
    [14, "#8a5a3c", 5],
    [28, "#3f2a35", 16],
    [50, "#8a5a3c", 2],
    [96, "#4a2a30", 3],
  ] as const) {
    r.strokeStyle = col;
    r.lineWidth = w;
    r.strokeRect(inset, inset, 512 - inset * 2, 512 - inset * 2);
  }
  let seed = 7;
  for (let i = 0; i < 26000; i++) {
    seed = (seed * 16807) % 2147483647;
    r.fillStyle = i % 2 ? "#ffffff09" : "#00000024";
    r.fillRect(seed % 512, Math.floor(seed / 512) % 512, 2, 3);
  }
  const rugTexture = new THREE.CanvasTexture(rug);
  rugTexture.colorSpace = THREE.SRGBColorSpace;
  rugTexture.anisotropy = 4;
  const mat = new THREE.Mesh(new THREE.PlaneGeometry(2.3, 1.85), new THREE.MeshStandardMaterial({ map: rugTexture, roughness: 0.95 }));
  mat.rotation.x = -Math.PI / 2;
  mat.position.set(-0.04, 0, 0.4);
  mat.receiveShadow = true;
  scene.add(mat);

  let view: View = "Wide";
  const eye = new THREE.Vector3(),
    look = new THREE.Vector3(),
    goalEye = new THREE.Vector3(),
    goalLook = new THREE.Vector3();
  let goalFov = 30,
    fov = 30,
    aspect = 2;
  function aim(next: View, at_once = false) {
    view = next;
    const v = VIEWS[view];
    goalEye.set(...v.from);
    goalLook.set(...v.to);
    // a narrow screen widens the lens until the player and the kit still fit
    const far = goalEye.distanceTo(goalLook);
    const need = 2 * Math.atan(Math.max(v.width / aspect, v.height) / 2 / far);
    goalFov = Math.max(v.fov, THREE.MathUtils.radToDeg(need));
    if (at_once) {
      eye.copy(goalEye);
      look.copy(goalLook);
      fov = goalFov;
    }
  }
  // a machine that cannot keep up gets a coarser picture, so that the page stays in time
  const quality = new Quality();
  let size = "";
  function resize() {
    const w = canvas.clientWidth,
      h = canvas.clientHeight;
    if (!w || !h || size === `${w}x${h}x${quality.scale}`) return;
    const turned = !size.startsWith(`${w}x${h}x`);
    size = `${w}x${h}x${quality.scale}`;
    renderer.setPixelRatio(Math.min(1.6, 1920 / w, devicePixelRatio) * quality.scale);
    renderer.setSize(w, h, false);
    aspect = w / h;
    camera.aspect = aspect;
    // a new shape frames the view again at once; a coarser picture leaves a glide alone
    if (turned) aim(view, true);
  }
  const pass = new GlassPass(renderer, scene, camera);
  resize();
  new ResizeObserver(resize).observe(canvas);

  return {
    renderer,
    scene,
    camera,
    view: aim,
    /** Puts the camera anywhere at once, for a film. */
    place(v: { from: [number, number, number]; to: [number, number, number]; fov?: number }) {
      eye.copy(goalEye.set(...v.from));
      look.copy(goalLook.set(...v.to));
      fov = goalFov = v.fov ?? 30;
    },
    add: (human: Human) => void pass.add(human),
    render(dt: number) {
      if (quality.step(dt)) resize();
      const k = 1 - Math.exp(-dt * 6);
      eye.lerp(goalEye, k);
      look.lerp(goalLook, k);
      fov += (goalFov - fov) * k;
      camera.position.copy(eye);
      camera.lookAt(look);
      camera.fov = fov;
      camera.updateProjectionMatrix();
      pass.render();
    },
  };
}
