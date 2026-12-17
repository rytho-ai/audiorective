import { attach } from "@audiorective/threejs";
import { attachRenderer } from "./audio.js";
import { rev, bg, txt, max, c, draw, stage, $ } from "./stage.js";
// WebGL shares the atlas transport. Keep one context alive between rooms.
let gpu;
const module3d = import("three");
async function geometry(T, name) {
  const { p, i } = await (await fetch(name + ".mesh")).json();
  const g = new T.BufferGeometry();
  g.setAttribute("position", new T.Float32BufferAttribute(p, 3));
  g.setIndex(i);
  g.computeVertexNormals();
  return g;
}
function studio(create, asset) {
  const token = rev;
  let detach,
    rig,
    world,
    slowFrames = 0;
  const wrapper = {
    draw(dt, t) {
      if (!rig) {
        bg("#181a21");
        txt("Preparing the 3D scene…", 500, 250);
        return;
      }
      rig.update(dt, t);
      const gl = gpu.getContext();
      if (gl.isContextLost()) return;
      if (rig.directCanvas && dt > 0 && slowFrames < 12) {
        slowFrames = dt > 0.035 ? slowFrames + 1 : max(0, slowFrames - 1);
        if (slowFrames === 12) gpu.setSize(960, 480, false);
      }
      gpu.render(world, rig.camera);
      if (rig.directCanvas) return;
      if (!gl.isContextLost()) c.drawImage(gpu.domElement, 0, 0, 1000, 500);
      rig.hud?.();
    },
    down(p) {
      rig?.down?.(p);
    },
    move(p) {
      rig?.move?.(p);
    },
    up() {
      rig?.up?.();
    },
    start() {
      rig?.start?.();
    },
    dispose() {
      detach?.();
      if (rig?.directCanvas) {
        gpu.domElement.remove();
        gpu.domElement.removeAttribute("style");
        if (slowFrames === 12) gpu.setSize(1440, 720, false);
      }
      if (world) {
        rig?.dispose?.();
        world.traverse((m) => {
          m.geometry?.dispose();
          m.material?.dispose();
        });
        world.environment?.dispose();
      }
    },
  };
  Promise.all([module3d, new Promise((r) => setTimeout(r, max(0, 450 - performance.now())))])
    .then(async ([B]) => {
      const geo = Array.isArray(asset) ? await Promise.all(asset.map((name) => geometry(B, name))) : asset ? await geometry(B, asset) : null;
      if (token !== rev) return;
      if (!gpu) {
        gpu = new B.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
        gpu.setSize(1440, 720, false);
        gpu.domElement.addEventListener("webglcontextrestored", () => requestAnimationFrame(() => draw(0)));
      }

      detach = attachRenderer(gpu, attach);
      world = new B.Scene();
      const camera = new B.PerspectiveCamera(36, 2, 0.05, 100);
      camera.position.set(0, 0, 7);
      const add = (g, m, x = 0, y = 0, z = 0, parent = world) => {
        const mesh = new B.Mesh(g, m);
        mesh.position.set(x, y, z);
        parent.add(mesh);
        return mesh;
      };
      function light(color, power, x, y, z) {
        let l = new B.DirectionalLight(color, power);
        l.position.set(x, y, z);
        world.add(l);
        return l;
      }
      function environment() {
        const image = document.createElement("canvas");
        image.width = 1024;
        image.height = 512;
        const ctx = image.getContext("2d"),
          g = ctx.createLinearGradient(0, 0, 0, 512);
        ["#7b8298", "#1b1e2b", "#060713", "#37435a", "#110f18"].forEach((v, i) => g.addColorStop(i / 4, v));
        ctx.fillStyle = g;
        ctx.fillRect(0, 0, 1024, 512);
        for (let i of [25, 202, 300, 630, 661, 861]) {
          ctx.fillStyle = i === 300 ? "#ffd5aa" : "#ffffff";
          ctx.fillRect(i, 100, i === 300 ? 123 : 17, 190);
        }
        ctx.fillRect(0, 46, 1024, 22);
        const env = new B.CanvasTexture(image);
        env.mapping = B.EquirectangularReflectionMapping;
        env.colorSpace = B.SRGBColorSpace;
        world.environment = env;
      }
      rig = create({ B, world, camera, geo, add, light, environment });
      rig.camera = camera;
      // Composite WebGL directly while the original stage keeps pointer capture.
      if (rig.directCanvas) {
        gpu.domElement.style.cssText = "position:absolute;inset:0;pointer-events:none";
        stage.after(gpu.domElement);
      }
      if (wrapper.started) rig.start?.();
      draw(0);
    })
    .catch((e) => {
      if (token === rev) {
        console.error(e);
        $("notice").textContent = "Could not load the 3D scene. Check WebGL 2 and try again.";
      }
    });
  return wrapper;
}
export { studio };
