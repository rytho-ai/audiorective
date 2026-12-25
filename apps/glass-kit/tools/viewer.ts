// A bench for looking at the glass people while building them: `pnpm exec vite --port 5430` in this folder.
import * as THREE from "three";
import { Human, FINGERS } from "../src/human";
import { LOOKS } from "../src/glass";
import { Stage } from "../src/stage";
const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
const views = { wide: { from: [0, 1.25, 5.2] as [number, number, number], to: [0, 0.95, 0] as [number, number, number], fov: 26 }, face: { from: [-0.9, 1.62, 1.5], to: [-0.1, 1.5, 0], fov: 36 }, side: { from: [4, 1.3, 2.5], to: [0, 0.95, 0], fov: 26 }, hands: { from: [-0.55, 1.2, 1.4], to: [-0.45, 1.05, 0.25], fov: 24 }, back: { from: [1.6, 1.7, -2.6], to: [0, 1.2, 0], fov: 30 }, man: { from: [-0.35, 1.64, 1.2], to: [-0.45, 1.64, 0.05], fov: 22 }, woman: { from: [0.35, 1.52, 1.2], to: [0.45, 1.54, 0.05], fov: 22 } } as never; // prettier-ignore
const stage = new Stage(document.querySelector("canvas")!, views);
const box = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.5, 0.5), new THREE.MeshStandardMaterial({ color: "#a8452c", roughness: 0.3 }));
box.position.set(0, 0.25, -0.7);
box.castShadow = true;
stage.scene.add(box);
const files = import.meta.glob("../assets/*.bin", { query: "?url", import: "default", eager: true }) as Record<string, string>;
const [a, la, b, lb] = (new URLSearchParams(location.search).get("who") ?? "man,ice,woman,honey").split(",") as [
  string,
  keyof typeof LOOKS,
  string,
  keyof typeof LOOKS,
];
const [m, w] = await Promise.all([
  Human.load({ url: files[`../assets/${a}.bin`], look: LOOKS[la] }),
  Human.load({ url: files[`../assets/${b}.bin`], look: LOOKS[lb] }),
]);
m.group.position.x = -0.45;
w.group.position.x = 0.45;
stage.add(m).add(w);
(window as never as { show: unknown }).show = (view: string, pose: number) => {
  for (const h of [m, w]) {
    h.reset();
    const x = h.group.position.x, k = h === m ? 1 : 0.94; // prettier-ignore
    const gaps: number[] = [];
    if (pose >= 1) {
      h.spine(0.06, 0, 0).head(-0.02, h === m ? 0.35 : -0.35);
      for (const s of ["L", "R"] as const) {
        const g = s === "R" ? -1 : 1;
        gaps.push(h.leg(s, V(x + g * 0.11, 0.09, 0), V(x + g * 0.14, 0.5, 1), V(g * 0.12, 0, 1)));
        gaps.push(h.arm(s, V(x + g * 0.2, 1.12 * k, 0.34), V(x + g * 0.7, 0.7, -0.3), h.handFrame(s, V(-g * 0.25, 0.15, 1), V(0, -1, 0.1))));
        if (pose === 1) h.grip(s, 0.55);
        if (pose === 2) FINGERS.forEach((f, i) => h.finger(s, f, { mcp: 0.1 + 0.25 * i, pip: 0.2 + 0.25 * i }));
      }
      h.face(pose === 2 ? { open: 0.7, brow: 0.5 } : { smile: 0.3 }, pose === 2 ? 0.28 : 0, V(x, 1.5, 4));
    }
    h.finish();
    console.log(gaps.map((g) => (g * 1000).toFixed(0)).join(" "));
  }
  stage.cut(view);
  stage.render(0);
};
document.title = "ready";
