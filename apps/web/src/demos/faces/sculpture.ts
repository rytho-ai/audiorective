import * as T from "three";
import { point, resize, type Scene } from "./views";
import { colors, type Beat } from "./engine";

export function sculpture(canvas: HTMLCanvasElement, beat: Beat): Scene {
  const renderer = new T.WebGLRenderer({ canvas, alpha: true, antialias: true });
  const camera = new T.OrthographicCamera(-50, 50, 22.5, -22.5, 0.1, 160);
  camera.position.z = 80;
  const scene = new T.Scene();
  // Direct lights keep first mount cheap, even on software WebGL.
  scene.add(new T.HemisphereLight(0xdce7ff, 0x393448, 1.15));
  for (const [x, y, z, color, power] of [
    [-8, 12, 5, 0xffebd0, 2.2],
    [5, -4, -3, 0xb4d7ff, 2.7],
    [8, 6, 2, 0xfafaff, 1],
  ]) {
    const sun = new T.DirectionalLight(color, power);
    sun.position.set(x, y, z);
    scene.add(sun);
  }
  const ball = new T.SphereGeometry(1, 32, 20);
  const chrome = new T.MeshPhongMaterial({ color: 0x323d56, specular: 0xeeeeff, shininess: 36 });
  const wire = new T.MeshPhongMaterial({ color: 0x818baa, specular: 0xffffff });
  const gems = colors.map((color) => new T.MeshPhongMaterial({ color, specular: 0xfff4ed, shininess: 22, emissive: color, emissiveIntensity: 0.16 }));
  const beads: T.Mesh[] = [];
  const rails: T.TubeGeometry[] = [];
  for (let v = 0; v < 4; v++) {
    const path = [];
    for (let n = -2; n < 18; n++) {
      const [x, y] = point(2, v, n);
      const p = new T.Vector3(x - 50, 22.5 - y * 0.45, Math.cos(n * 0.4 + v) * 6);
      path.push(p);
      if (n >= 0 && n < 16) {
        const bead = new T.Mesh(ball, chrome);
        bead.position.copy(p);
        scene.add(bead);
        beads.push(bead);
      }
    }
    const rail = new T.TubeGeometry(new T.CatmullRomCurve3(path), 100, 0.16, 8, false);
    rails.push(rail);
    scene.add(new T.Mesh(rail, wire));
  }
  return {
    render() {
      if (resize(canvas)) renderer.setSize(canvas.width, canvas.height, false);
      const phase = beat.phase;
      beads.forEach((b, i) => {
        const on = beat.active(i),
          p = (16 + phase - (i % 16)) % 16;
        const pulse = Math.max(0, 1 - p * 1.25) ** 2;
        b.material = on ? gems[i >> 4] : chrome;
        b.scale.setScalar((on ? 2.25 : 1.3) + pulse * 0.55);
      });
      renderer.render(scene, camera);
    },
    destroy() {
      for (const obj of [...rails, ball, chrome, wire, ...gems]) obj.dispose();
      renderer.dispose();
      renderer.forceContextLoss();
    },
  };
}
