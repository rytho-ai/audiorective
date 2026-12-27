/**
 * Draws a scene with glass people in it. Everything solid is drawn first into a picture (the plate), which goes on screen with its depth;
 * the glass is drawn over it and bends that picture. An app with its own camera and lights calls `render()` in place of `renderer.render()`.
 * The scene needs a backdrop of its own: glass can only bend what was drawn, not the page behind the canvas.
 */
import * as THREE from "three";
import type { Picture } from "./picture";
import { glassUniforms } from "./glass";
import type { Human } from "./human";

const GLASS = 1;

/** The colours of the lights a studio reflects in glass and metal: the tall window, the strip on the right, the one behind, the one on the left. */
export type StudioColors = [key: string, right: string, back: string, left: string];

/** Soft boxes in a dark room, for metal, lacquer and glass to mirror. */
export function studioLights(colors: StudioColors = ["#ffffff", "#bfe2ff", "#ffd9b4", "#a9d3ff"]): THREE.CanvasTexture {
  const c = document.createElement("canvas");
  c.width = 1024;
  c.height = 512;
  const g = c.getContext("2d", { willReadFrequently: true })!;
  const sky = g.createLinearGradient(0, 0, 0, 512);
  for (const [t, color] of [[0, "#26313d"], [0.42, "#10161e"], [0.55, "#0a0d12"], [1, "#050608"]] as const) sky.addColorStop(t, color); // prettier-ignore
  g.fillStyle = sky;
  g.fillRect(0, 0, 1024, 512);
  const box = (x: number, y: number, w: number, h: number, color: string, blur = 10) => { g.save(); g.shadowColor = color; g.shadowBlur = blur; g.fillStyle = color; g.beginPath(); g.roundRect(x, y, w, h, 8); g.fill(); g.restore(); }; // prettier-ignore
  box(300, 60, 92, 200, colors[0], 22); // tall key window at the front left
  box(330, 60, 6, 200, "#2a3036", 0);
  box(610, 90, 34, 190, colors[1], 16); // cool strip at the front right
  box(850, 100, 60, 170, colors[2], 18); // warm window behind
  box(80, 110, 46, 150, colors[3], 16);
  box(420, 18, 210, 26, "#eef6ff", 14); // softbox overhead
  // soft edges: a smooth face would otherwise show the outline of every light
  const soft = document.createElement("canvas");
  soft.width = c.width;
  soft.height = c.height;
  const s = soft.getContext("2d", { willReadFrequently: true })!;
  s.filter = "blur(7px)";
  for (const x of [-1024, 0, 1024]) s.drawImage(c, x, 0);
  const t = new THREE.CanvasTexture(soft);
  t.mapping = THREE.EquirectangularReflectionMapping;
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = THREE.RepeatWrapping;
  t.generateMipmaps = true;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  return t;
}

export class GlassPass {
  private readonly plate: THREE.WebGLRenderTarget;
  private readonly copy: THREE.Mesh;
  private readonly flat = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private readonly copyScene = new THREE.Scene();
  private readonly glass: THREE.Material[] = [];
  private readonly size = new THREE.Vector2();
  /** The full shadow size of each light. */
  private readonly shadows = new WeakMap<THREE.Light, THREE.Vector2>();

  constructor(
    private readonly renderer: THREE.WebGLRenderer,
    private readonly scene: THREE.Scene,
    private readonly camera: THREE.PerspectiveCamera,
    lights: THREE.Texture = studioLights(),
  ) {
    renderer.autoClear = false;
    glassUniforms.studio.value = lights;
    this.plate = new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType, samples: 4, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter, depthTexture: new THREE.DepthTexture(4, 4) }); // prettier-ignore
    glassUniforms.plate.value = this.plate.texture;
    glassUniforms.depths.value = this.plate.depthTexture;
    this.copy = new THREE.Mesh(
      new THREE.PlaneGeometry(2, 2),
      new THREE.ShaderMaterial({
        // always passes, but still writes: with the test off nothing would write its depth, and the glass would cover what stands before it
        depthFunc: THREE.AlwaysDepth,
        uniforms: { a: { value: this.plate.texture }, d: { value: this.plate.depthTexture } },
        vertexShader: "varying vec2 u; void main() { u = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }",
        fragmentShader: "uniform sampler2D a, d; varying vec2 u; void main() { gl_FragColor = vec4(textureLod(a, u, 0.0).rgb, 1.0); gl_FragDepth = texture2D(d, u).r;\n#include <tonemapping_fragment>\n#include <colorspace_fragment>\n}", // prettier-ignore
      }),
    );
    this.copy.frustumCulled = false;
    this.copyScene.add(this.copy);
  }

  /** Puts a person in the scene. Lights added later must have layer 1 enabled to reach their teeth and tongue. */
  add(human: Human): this {
    for (const m of Object.values(human.meshes)) {
      m.castShadow = true;
      m.layers.set(GLASS);
      this.glass.push(m.material as THREE.Material);
    }
    this.scene.add(human.group);
    this.scene.traverse((o) => o instanceof THREE.Light && o.layers.enable(GLASS));
    return this;
  }

  /** Low quality leaves out the smoothing of the first picture and draws the shadows coarser. The resolution is the caller's. */
  picture(picture: Picture): void {
    this.plate.samples = picture === "high" ? 4 : 0;
    this.plate.dispose();
    this.scene.traverse((o) => {
      if (!(o instanceof THREE.Light) || !o.castShadow || !o.shadow) return;
      const full = this.shadows.get(o) ?? o.shadow.mapSize.clone();
      this.shadows.set(o, full);
      o.shadow.mapSize.copy(full).multiplyScalar(picture === "high" ? 1 : 0.5);
      o.shadow.map?.dispose();
      o.shadow.map = null;
    });
  }

  render(): void {
    const r = this.renderer, px = r.getDrawingBufferSize(this.size); // prettier-ignore
    if (this.plate.width !== px.x || this.plate.height !== px.y) this.plate.setSize(px.x, px.y);
    glassUniforms.size.value.copy(px);
    glassUniforms.lens.value.set(this.camera.near, this.camera.far);
    // the glass takes part in the first pass only for its shadow
    this.camera.layers.enableAll();
    for (const m of this.glass) m.colorWrite = m.depthWrite = false;
    r.setRenderTarget(this.plate);
    r.setClearColor("#05080b", 1);
    r.clear();
    r.render(this.scene, this.camera);
    r.setRenderTarget(null);
    r.clear();
    r.render(this.copyScene, this.flat);
    for (const m of this.glass) m.colorWrite = m.depthWrite = true;
    this.camera.layers.set(GLASS);
    r.shadowMap.autoUpdate = false;
    r.render(this.scene, this.camera);
    r.shadowMap.autoUpdate = true;
    this.camera.layers.enableAll();
  }
}
