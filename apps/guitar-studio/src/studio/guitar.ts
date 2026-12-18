import { hands } from "./hands";
import * as THREE from "three";

/** The instrument is built in studio coordinates: its polished face points toward +Z. */
export function createGuitar() {
  const group = new THREE.Group();
  group.name = "Teal offset electric guitar";
  group.userData.action = "guitar";
  group.rotation.z = -0.044;
  group.position.set(0.01, -0.22, 0);
  const teal = new THREE.MeshPhysicalMaterial({ color: 0x005263, metalness: 0.62, roughness: 0.135, clearcoat: 1, clearcoatRoughness: 0.13 });
  const edge = new THREE.MeshPhysicalMaterial({ color: 0x003844, metalness: 0.6, roughness: 0.24, clearcoat: 1 });
  const cream = new THREE.MeshPhysicalMaterial({ color: 0xe4c490, roughness: 0.3, clearcoat: 0.5, metalness: 0.08 });
  const chrome = new THREE.MeshStandardMaterial({ color: 0xc9caca, metalness: 0.96, roughness: 0.22 });
  const dark = new THREE.MeshStandardMaterial({ color: 0x151b1b, metalness: 0.5, roughness: 0.35 });
  const rosewood = new THREE.MeshStandardMaterial({ color: 0x24130d, roughness: 0.53 });
  const maple = new THREE.MeshStandardMaterial({ color: 0x91603a, roughness: 0.47 });
  const pearl = new THREE.MeshPhysicalMaterial({ color: 0xe8dfc5, roughness: 0.25, metalness: 0.2 });
  const stringMat = new THREE.MeshStandardMaterial({ color: 0xd6d0ba, metalness: 0.9, roughness: 0.25 });
  const glass = new THREE.MeshPhysicalMaterial({
    color: 0x99aab9,
    metalness: 0.09,
    roughness: 0.1,
    transmission: 0.89,
    thickness: 0.34,
    ior: 1.46,
    transparent: true,
    opacity: 0.86,
    clearcoat: 1,
    attenuationColor: new THREE.Color(0x92c9dc),
    attenuationDistance: 2.8,
    envMapIntensity: 4.5,
    side: THREE.DoubleSide,
    depthWrite: false,
  });
  // Long cool and warm reflections break up the contours of the glass.
  for (const material of [glass]) {
    material.onBeforeCompile = (shader) => {
      shader.fragmentShader = shader.fragmentShader.replace(
        "#include <opaque_fragment>",
        `
      vec3 reflected = reflect(-normalize(vViewPosition), normal);
      vec3 lightBand = mix(vec3(.065,.55,1.),vec3(1.,.38,.10),smoothstep(-.2,.2,reflected.x));
      float rim = pow(1.-abs(dot(normal,normalize(vViewPosition))),2.);
      float stripe=pow(abs(sin(reflected.x*6.+reflected.y*2.3)),36.);
      outgoingLight += lightBand * (rim*.95+stripe*.23+.03);
      #include <opaque_fragment>`,
      );
    };
  }
  const boxGeo = new THREE.BoxGeometry(1, 1, 1);
  const sphereGeo = new THREE.SphereGeometry(1, 14, 10);
  const cylinderGeo = new THREE.CylinderGeometry(1, 1, 1, 14);
  function mesh(geometry: THREE.BufferGeometry, material: THREE.Material, parent: THREE.Object3D = group) {
    const m = new THREE.Mesh(geometry, material);
    m.castShadow = true;
    m.receiveShadow = true;
    parent.add(m);
    return m;
  }
  function box(x: number, y: number, z: number, w: number, h: number, d: number, material: THREE.Material, parent: THREE.Object3D = group) {
    const m = mesh(boxGeo, material, parent);
    m.position.set(x, y, z);
    m.scale.set(w, h, d);
    return m;
  }
  function ball(x: number, y: number, z: number, r: number, material: THREE.Material, parent: THREE.Object3D = group) {
    const m = mesh(sphereGeo, material, parent);
    m.position.set(x, y, z);
    m.scale.setScalar(r);
    return m;
  }
  function rod(a: THREE.Vector3, b: THREE.Vector3, r: number, material: THREE.Material, parent: THREE.Object3D = group) {
    const m = mesh(cylinderGeo, material, parent);
    m.position.copy(a).add(b).multiplyScalar(0.5);
    m.scale.set(r, a.distanceTo(b), r);
    m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), b.clone().sub(a).normalize());
    return m;
  }
  function plate(shape: THREE.Shape, depth: number, bevel: number, material: THREE.Material, z: number) {
    const g = new THREE.ExtrudeGeometry(shape, {
      depth,
      bevelEnabled: true,
      bevelThickness: bevel,
      bevelSize: bevel,
      bevelSegments: 6,
      steps: 1,
      curveSegments: 40,
    });
    const m = mesh(g, material);
    m.position.z = z;
    return m;
  }
  const outline = new THREE.Shape();
  outline.moveTo(-4.25, 5.45);
  outline.bezierCurveTo(-4.6, 6.15, -3.9, 6.28, -3.15, 5.85);
  outline.bezierCurveTo(-2.3, 5.3, -1.7, 5.26, -0.9, 5.8);
  outline.bezierCurveTo(0.12, 6.45, 1.25, 6.22, 1.85, 5.25);
  outline.bezierCurveTo(2.65, 4.15, 2.83, 2.1, 2.27, 1.05);
  outline.bezierCurveTo(1.84, 0.1, 0.6, 0.16, -0.35, 0.58);
  outline.bezierCurveTo(-1.5, 1.13, -2.15, 1.1, -3.02, 0.55);
  outline.bezierCurveTo(-3.77, 0.13, -4.55, 0.1, -4.45, 0.88);
  outline.bezierCurveTo(-4.3, 1.55, -3.55, 1.8, -3.48, 2.55);
  outline.bezierCurveTo(-3.27, 3.0, -3.6, 3.1, -3.95, 3.15);
  outline.lineTo(-3.95, 4.02);
  outline.bezierCurveTo(-3.35, 4.08, -3.38, 4.5, -3.65, 4.75);
  outline.bezierCurveTo(-3.83, 4.93, -4.05, 5.15, -4.25, 5.45);
  const body = plate(outline, 0.47, 0.15, teal, -0.42);
  body.userData.action = "guitar";
  const back = plate(outline, 0.08, 0.1, edge, -0.53);
  back.userData.action = "guitar";
  const guardShape = new THREE.Shape();
  guardShape.moveTo(-3.12, 5.13);
  guardShape.bezierCurveTo(-3.3, 5.3, -3.52, 5.1, -3.45, 4.8);
  guardShape.lineTo(-3.05, 3.94);
  guardShape.lineTo(-3.05, 2.9);
  guardShape.bezierCurveTo(-3.1, 2.3, -3.68, 1.42, -3.32, 1.2);
  guardShape.bezierCurveTo(-2.95, 0.96, -2.23, 1.64, -1.45, 1.62);
  guardShape.bezierCurveTo(-0.15, 1.65, 0.4, 0.83, 1.2, 0.9);
  guardShape.bezierCurveTo(1.6, 0.98, 0.6, 2.0, 0.66, 2.7);
  guardShape.lineTo(0.73, 4.44);
  guardShape.bezierCurveTo(-0.5, 4.38, -1.4, 4.1, -3.12, 5.13);
  const guard = plate(guardShape, 0.035, 0.045, cream, 0.205);
  guard.userData.action = "guitar";
  const screws = [
    [-3.28, 4.94],
    [-3.18, 1.39],
    [-2.88, 2.15],
    [-1.5, 1.78],
    [1.13, 1.08],
    [0.57, 4.25],
    [-2.89, 3.93],
  ];
  for (const [x, y] of screws) {
    const s = mesh(new THREE.CylinderGeometry(0.047, 0.047, 0.024, 12), chrome);
    s.rotation.x = Math.PI / 2;
    s.position.set(x, y, 0.31);
    box(x, y, 0.325, 0.055, 0.008, 0.003, dark);
  }
  // Neck and fingerboard: actual equal-tempered fret spacing, with fret twelve double dots.
  box(-6.7, 3.42, -0.05, 7.4, 1.02, 0.5, maple);
  const neck = box(-6.7, 3.42, 0.244, 7.4, 0.93, 0.12, rosewood);
  neck.userData.action = "fret";
  for (let i = 0; i < 18; i++) {
    const grain = box(-6.7, 3.02 + i * 0.046, 0.307, 7.36, 0.006, 0.002, i % 2 ? maple : dark);
    grain.material = new THREE.MeshStandardMaterial({ color: i % 2 ? 0x5b3420 : 0x100c09, roughness: 0.7, transparent: true, opacity: 0.26 });
  }
  const nutX = -10.25,
    scaleLength = 11.45,
    bridgeX = 1.2;
  const fretX = (n: number) => nutX + scaleLength * (1 - Math.pow(2, -n / 12));
  for (let n = 1; n <= 22; n++) {
    const x = fretX(n);
    rod(new THREE.Vector3(x, 2.945, 0.345), new THREE.Vector3(x, 3.895, 0.345), 0.018, chrome).userData.action = "fret";
    if ([3, 5, 7, 9, 12, 15, 17, 19, 21].includes(n)) {
      const px = (fretX(n) + fretX(n - 1)) * 0.5;
      for (const y of n === 12 ? [3.19, 3.66] : [3.42]) {
        const dot = mesh(new THREE.CircleGeometry(0.065, 16), pearl);
        dot.position.set(px, y, 0.311);
      }
    }
  }
  box(nutX, 3.42, 0.34, 0.065, 0.99, 0.1, pearl);
  // Chrome humbuckers, recessed surrounds, six adjustable pole pieces per coil.
  const pickupGroup = new THREE.Group();
  group.add(pickupGroup);
  function pickupAt(x: number, parent: THREE.Object3D) {
    box(x, 3.42, 0.315, 0.72, 1.62, 0.1, dark, parent);
    box(x, 3.42, 0.375, 0.64, 1.53, 0.085, chrome, parent);
    for (const dx of [-0.145, 0.145]) {
      box(x + dx, 3.42, 0.43, 0.23, 1.33, 0.09, dark, parent);
      for (let s = 0; s < 6; s++) {
        const pole = mesh(new THREE.CylinderGeometry(0.05, 0.05, 0.036, 12), chrome, parent);
        pole.rotation.x = Math.PI / 2;
        pole.position.set(x + dx, 3.04 + s * 0.151, 0.49);
      }
    }
    for (const y of [2.78, 4.06]) {
      const screw = ball(x, y, 0.433, 0.035, chrome, parent);
      screw.scale.z = 0.3;
    }
  }
  pickupAt(-1.99, group);
  pickupAt(0, pickupGroup);
  pickupGroup.userData.action = "pickup";
  pickupGroup.traverse((o) => (o.userData.action = "pickup"));
  box(bridgeX, 3.42, 0.33, 0.67, 1.53, 0.15, chrome);
  for (let s = 0; s < 6; s++) {
    const y = 3.04 + s * 0.151;
    box(bridgeX - 0.04, y, 0.455, 0.38, 0.125, 0.12, chrome);
    rod(new THREE.Vector3(bridgeX - 0.2, y, 0.54), new THREE.Vector3(bridgeX + 0.2, y, 0.54), 0.023, dark);
    ball(bridgeX + 0.24, y, 0.46, 0.037, chrome);
  }
  for (const [x, y] of [
    [-0.36, 1.76],
    [0.52, 1.61],
  ]) {
    const knob = mesh(new THREE.CylinderGeometry(0.195, 0.215, 0.15, 32), chrome);
    knob.rotation.x = Math.PI / 2;
    knob.position.set(x, y, 0.39);
    const top = mesh(new THREE.CircleGeometry(0.16, 32), chrome);
    top.position.set(x, y, 0.472);
    for (let a = 0; a < 18; a++) {
      const angle = (a * Math.PI) / 9;
      box(x + Math.cos(angle) * 0.195, y + Math.sin(angle) * 0.195, 0.4, 0.014, 0.026, 0.14, dark).rotation.z = angle;
    }
    box(x, y + 0.095, 0.48, 0.018, 0.07, 0.005, dark);
  }
  ball(-2.92, 1.94, 0.34, 0.11, chrome).scale.z = 0.4;
  rod(new THREE.Vector3(-2.92, 1.94, 0.36), new THREE.Vector3(-2.72, 2.05, 0.65), 0.035, chrome);
  ball(-2.7, 2.06, 0.68, 0.08, cream);
  // Strap buttons and the output jack are part of the object rather than interface chrome.
  rod(new THREE.Vector3(-4.35, 5.65, -0.12), new THREE.Vector3(-4.65, 5.65, -0.12), 0.075, chrome);
  ball(2.5, 2.15, -0.13, 0.09, chrome);
  const stringCurves: THREE.BufferGeometry[] = [];
  for (let s = 0; s < 6; s++) {
    const geo = new THREE.BufferGeometry();
    const p = new Float32Array(65 * 3);
    geo.setAttribute("position", new THREE.BufferAttribute(p, 3));
    const line = new THREE.Line(geo, new THREE.LineBasicMaterial({ color: 0xf4e4c5, transparent: true, opacity: 0.8 }));
    line.userData.action = "fret";
    line.userData.string = s;
    group.add(line);
    stringCurves.push(geo);
    // Wound bass strings catch more light than the plain treble strings.
    const wire = rod(
      new THREE.Vector3(nutX, 3.795 - s * 0.151, 0.49),
      new THREE.Vector3(bridgeX + 0.25, 3.795 - s * 0.151, 0.49),
      0.006 + (5 - s) * 0.0012,
      stringMat,
    );
    wire.userData.action = "fret";
  }
  const strumTarget = box(-0.7, 3.42, 0.51, 3.4, 1.02, 0.12, new THREE.MeshBasicMaterial({ transparent: true, opacity: 0, depthWrite: false }));
  strumTarget.userData.action = "strum";
  strumTarget.castShadow = false;
  const pickupTarget = box(
    0,
    3.42,
    0.63,
    0.64,
    1.43,
    0.08,
    new THREE.MeshBasicMaterial({ transparent: true, opacity: 0, depthWrite: false }),
    pickupGroup,
  );
  pickupTarget.userData.action = "pickup";
  pickupTarget.castShadow = false;
  const moveHands = hands(group, glass, cream, fretX);
  function hit(point: THREE.Vector3) {
    const p = group.worldToLocal(point.clone());
    const string = THREE.MathUtils.clamp(Math.round((3.795 - p.y) / 0.151), 0, 5);
    const fret = THREE.MathUtils.clamp(Math.ceil(-12 * Math.log2(Math.max(0.01, 1 - (p.x - nutX) / scaleLength))), 0, 22);
    return { string, fret, position: THREE.MathUtils.clamp((p.x - nutX) / (bridgeX - nutX), 0, 1) };
  }
  function update(t: number, frets: number[], levels: Record<string, number>, pickup: number, pluck: number, lastString: number) {
    pickupGroup.position.x = THREE.MathUtils.lerp(-1.21, 0.47, THREE.MathUtils.clamp(pickup, 0, 1));
    for (let s = 0; s < 6; s++) {
      const attr = stringCurves[s].getAttribute("position") as THREE.BufferAttribute;
      const level = levels[`string${s}`] ?? 0,
        activeFret = frets[s] ?? 0;
      const start = activeFret > 0 ? fretX(activeFret) : nutX;
      for (let i = 0; i <= 64; i++) {
        const x = nutX + ((bridgeX + 0.21 - nutX) * i) / 64;
        const u = THREE.MathUtils.clamp((x - start) / (bridgeX + 0.21 - start), 0, 1);
        const vib = level * 0.045 * Math.sin(u * Math.PI) * Math.sin(t * (100 + s * 31) + u * 12);
        attr.setXYZ(i, x, 3.795 - s * 0.151 + vib, 0.505 + vib * 0.4);
      }
      attr.needsUpdate = true;
    }
    moveHands(t, frets, levels, pluck, lastString);
  }
  update(0, [0, 0, 0, 0, 0, 0], {}, 0.5, 0.65, 2);
  return { group, hit, update };
}
