import * as T from "three";
import { point, resolution, width, height, wave, type Scene } from "./views";
import { colors, type Beat } from "./engine";

export function sculpture(canvas: HTMLCanvasElement, beat: Beat): Scene {
  const renderer = new T.WebGLRenderer({ canvas, alpha: true, antialias: true });
  const camera = new T.OrthographicCamera(0, width, height, 0, 1, 1500);
  camera.position.z = 900;
  const scene = new T.Scene();
  scene.add(new T.HemisphereLight(0xfff1ce, 0x261907, 1.3));
  for (const [x, y, z, power] of [
    [-8, 12, 5, 2.4],
    [5, -4, -3, 3.2],
    [8, 6, 2, 1.8],
  ]) {
    const light = new T.DirectionalLight(0xffefd1, power);
    light.position.set(x, y, z);
    scene.add(light);
  }
  const ball = new T.SphereGeometry(1, 32, 24);
  const chrome = new T.MeshPhongMaterial({ color: 0x262321, specular: 0xffffff, shininess: 26 });
  const gems = colors.map((color) => new T.MeshPhongMaterial({ color, emissive: color, emissiveIntensity: 0.25, specular: 0xffedde, shininess: 22 }));
  // One line buffer per voice. Each strand converges at the editable nodes.
  const strands = colors.map((color, v) => {
    const positions = [],
      shades = [];
    for (let j = -22; j <= 22; j++) {
      const shade = new T.Color(color).multiplyScalar(!j ? 1 : j % 4 ? 0.125 : 0.34);
      for (let k = 0; k < 120; k++) {
        for (const x of [(k * width) / 120, ((k + 1) * width) / 120]) {
          positions.push(x, height - wave(x, v) - j * 2.8 * (0.35 + 0.65 * Math.cos(x * 0.009 + v * 0.42)), -100 + j);
          shades.push(shade.r, shade.g, shade.b);
        }
      }
    }
    const geometry = new T.BufferGeometry();
    geometry.setAttribute("position", new T.Float32BufferAttribute(positions, 3));
    geometry.setAttribute("color", new T.Float32BufferAttribute(shades, 3));
    const lines = new T.LineSegments(
      geometry,
      new T.LineBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.46, blending: T.AdditiveBlending, depthWrite: false }),
    );
    scene.add(lines);
    return lines;
  });
  const ring = new T.RingGeometry(0.976, 1, 80);
  const beadLights = colors.map((color) => new T.MeshBasicMaterial({ color, transparent: true, opacity: 0.8, side: T.DoubleSide }));
  const beads = Array.from({ length: 64 }, (_, i) => {
    const v = i >> 4,
      [x, y] = point(2, v, i % 16);
    const gem = new T.Mesh(ball, chrome);
    gem.position.set(x, height - y, 0);
    const rim = new T.Mesh(ring, beadLights[v]);
    rim.position.copy(gem.position);
    rim.rotation.set(1.12, 0.1, 0.6, "ZXY");
    scene.add(gem, rim);
    return { gem, rim };
  });
  return {
    render() {
      const w = resolution(canvas);
      if (canvas.width !== w) renderer.setSize(w, Math.round((w * height) / width), false);
      const phase = beat.phase;
      beads.forEach(({ gem, rim }, i) => {
        const active = beat.active(i),
          p = (phase - (i % 16) + 16) % 16,
          hit = beat.clock.state.value === "playing" ? Math.exp(-p * 2) : 0;
        gem.material = active ? gems[i >> 4] : chrome;
        gem.scale.setScalar((active ? 36 : 16) + hit * 7);
        rim.visible = active;
        rim.scale.setScalar(59 + hit * 11);
        rim.rotation.z = 0.52 + 0.25 * Math.sin(((phase - (i % 16)) * Math.PI) / 8);
      });
      renderer.render(scene, camera);
    },
    destroy() {
      strands.forEach((s) => {
        s.geometry.dispose();
        s.material.dispose();
      });
      for (const obj of [ring, ball, chrome, ...beadLights, ...gems]) obj.dispose();
      renderer.dispose();
      renderer.forceContextLoss();
    },
  };
}
