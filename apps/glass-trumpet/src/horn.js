/**
 * The brass trumpet, in its own units (x toward the bell, y up, +z the player's right); the app scales the group to metres.
 * `solids` describes what was built, for measuring that no finger goes through it.
 */
import * as B from "three";
const V = B.Vector3;
const { PI, sin, cos, max, min, ceil } = Math,
  TAU = 2 * PI;
const seq = (n, fn) => Array.from({ length: n }, (_, i) => fn(i));

/** The ring of the third slide, in the trumpet's units: its middle, the way through it, its size and the thickness of its wire. */
export const RING = { at: new V(0.305, -0.465, 0.101), out: new V(-0.296, 0.095, 0.951).normalize(), radius: 0.16, wire: 0.022 };

export function buildHorn() {
  const scene = new B.Group();
  const solids = [];
  const solid = (a, b, r, part) => solids.push({ a: new V(...a), b: new V(...b), r, part });
  const metal = (color, roughness = 0.19, metalness = 0.96) => new B.MeshStandardMaterial({ color, metalness, roughness, envMapIntensity: 1.42 });
  const gold = metal(0xf3bd69, 0.145),
    brass = metal(0xc77938, 0.21),
    silver = metal(0xe6edf5, 0.145),
    black = metal(0x191419, 0.38, 0.4),
    pearl = metal(0xc4bbab, 0.3, 0.1);
  pearl.envMapIntensity = 0.55; // brighter, it burns out, and so do the fingertips that bend it
  function add(geo, mat, x = 0, y = 0, z = 0, parent = scene) {
    const mesh = new B.Mesh(geo, mat);
    mesh.position.set(x, y, z);
    parent?.add(mesh);
    return mesh;
  }
  function cylinder(x, y, z, r, h, m = gold, parent = scene) {
    if (parent === scene && m !== black) solid([x, y - h / 2, z], [x, y + h / 2, z], r, "cylinder");
    return add(new B.CylinderGeometry(r, r, h, 44), m, x, y, z, parent);
  }
  function tube(points, r, m = gold, parent = scene) {
    const curve = new B.CatmullRomCurve3(points.map((p) => new V(...p))),
      steps = max(24, ceil(curve.getLength() / 0.02)); // short enough that a bend stays round in a close-up
    const path = curve.getSpacedPoints(ceil(steps / 3));
    for (let i = 1; i < path.length; i++) solid(path[i - 1].toArray(), path[i].toArray(), r, "tube");
    return add(new B.TubeGeometry(curve, steps, r, 24), m, 0, 0, 0, parent);
  }
  function hoop(x, y, z, r, w, m = gold, normal = "z", parent = scene) {
    if (parent === scene && m.type !== "MeshBasicMaterial") {
      const at = (i) => {
        const c = r * cos((i * TAU) / 24),
          s = r * sin((i * TAU) / 24);
        return normal === "x" ? [x, y + c, z + s] : normal === "y" ? [x + c, y, z + s] : [x + c, y + s, z];
      };
      for (let i = 0; i < 24; i++) solid(at(i), at(i + 1), w, "hoop");
    }
    const mesh = add(new B.TorusGeometry(r, w, 10, 64), m, x, y, z, parent);
    if (normal === "x") mesh.rotation.y = PI / 2;
    if (normal === "y") mesh.rotation.x = PI / 2;
    return mesh;
  }
  function turned(points, mat) {
    const geo = new B.LatheGeometry(
      points.map(([x, r]) => new B.Vector2(r, x)),
      96,
    );
    const obj = add(geo, mat);
    obj.rotation.z = -PI / 2;
    return obj;
  }
  function pipe(a, b, y, z, r, m = gold) {
    solid([a, y, z], [b, y, z], r, "pipe");
    let o = cylinder((a + b) / 2, y, z, r, b - a, m, null);
    scene.add(o);
    o.rotation.z = PI / 2;
    return o;
  }

  // Leadpipe, tuning slide and bell bow. The mouthpiece is recessed into the lip seal.
  const by = 0.34,
    bz = 0.23;
  const cup = turned(
    [
      [-3.61, 0.058],
      [-3.61, 0.145],
      [-3.605, 0.177],
      [-3.585, 0.19],
      [-3.535, 0.194],
      [-3.49, 0.175],
      [-3.39, 0.13],
      [-3.32, 0.099],
      [-3.3, 0.103],
      [-3.27, 0.103],
      [-3.24, 0.076],
      [-2.99, 0.059],
    ],
    silver,
  );
  cup.position.set(0, by, bz);
  solid([-3.55, by, bz], [-3.35, by, bz], 0.15, "cup");
  hoop(-3.565, by, bz, 0.181, 0.019, silver, "x");
  pipe(-3.05, 1.8, by, bz, 0.088);
  for (let [x, r, w, m] of [
    [-3.02, 0.106, 0.085, silver],
    [-2.85, 0.102, 0.34, brass],
    [-2.675, 0.111, 0.035, gold],
    [1.46, 0.102, 0.35, silver],
    [1.65, 0.113, 0.04, brass],
  ])
    pipe(x - w / 2, x + w / 2, by, bz, r, m);
  const bendTube = tube(
    [
      [1.56, by, bz],
      [2.02, by, bz],
      [2.29, 0.29, bz],
      [2.47, 0.08, bz],
      [2.5, -0.28, bz],
      [2.43, -0.59, bz],
      [2.2, -0.74, bz],
      [1.63, -0.75, bz],
      [0.05, -0.75, 0.03],
    ],
    0.092,
  );
  pipe(0.04, 1.71, -0.75, 0.18, 0.1);
  for (let x of [1.19, 1.52, 1.68]) hoop(x, -0.75, 0.18, 0.102, 0.014, brass, "x");
  const bowTube = tube(
    [
      [-0.96, -0.53, -0.13],
      [-1.57, -0.53, -0.2],
      [-1.98, -0.48, -0.2],
      [-2.22, -0.2, -0.2],
      [-2.2, 0.23, -0.2],
      [-1.97, 0.48, -0.2],
      [-1.56, 0.55, -0.2],
      [-0.52, 0.55, -0.2],
    ],
    0.105,
  );
  const flare = [];
  for (let i = 0; i <= 88; i++) {
    const t = i / 88;
    flare.push([-0.72 + 4.73 * t, 0.107 + 0.058 * t + 0.2 * t ** 4 + 0.62 * t ** 17]);
  }
  const bell = turned(
    [
      ...flare,
      ...flare
        .slice()
        .reverse()
        .map(([x, r]) => [x, r - 0.018]),
    ],
    gold,
  );
  bell.position.set(0, 0.55, -0.2);
  for (let i = 0; i < 24; i++)
    solid([-0.72 + (4.73 * i) / 24, 0.55, -0.2], [-0.72 + (4.73 * (i + 1)) / 24, 0.55, -0.2], flare[Math.round(((i + 1) / 24) * 88)][1], "bell");
  hoop(4.01, 0.55, -0.2, 0.984, 0.028, gold, "x");
  // Rose-gold chasing follows the measured bell profile.
  const rose = metal(0xce8450, 0.22);
  const flareRadius = (t) => 0.107 + 0.058 * t + 0.2 * t ** 4 + 0.62 * t ** 17;
  for (const t of [0.715, 0.728, 0.813, 0.82, 0.933, 0.939, 0.974, 0.99]) {
    hoop(-0.72 + 4.73 * t, 0.55, -0.2, flareRadius(t) + 0.002, 0.007, t > 0.94 ? gold : rose, "x");
  }
  for (let j = 0; j < 14; j++) {
    const curve = seq(34, (i) => {
      const u = i / 33,
        t = 0.821 + 0.109 * u,
        r = flareRadius(t) + 0.002;
      const a = (TAU * j) / 14 + 0.18 * sin(u * TAU);
      return [-0.72 + 4.73 * t, 0.55 + r * cos(a), -0.2 + r * sin(a)];
    });
    tube(curve, 0.0055, rose);
  }
  const ripples = seq(4, () =>
    hoop(4.08, 0.55, -0.2, 1, 0.004, new B.MeshBasicMaterial({ color: 0xffdf98, transparent: true, opacity: 0, depthWrite: false }), "x"),
  );
  pipe(0.42, 0.45, 0.55, -0.2, 0.097, black);
  for (let x of [-1.66, 1.48]) cylinder(x, -0.089, 0.212, 0.04, 0.99, brass);
  for (let x of [-1.66, 1.48])
    tube(
      [
        [x, 0.33, 0.23],
        [x, 0.46, 0.04],
        [x, 0.55, -0.2],
      ],
      0.046,
    );
  // the saddle for the left thumb on the first slide
  hoop(-1.5, 0.1, -0.39, 0.1, 0.024);
  // the hook on the leadpipe, a half ring with a round end that closes over the right little finger
  const hook = [
    [0.49, 0.38, bz],
    [0.485, 0.52, bz],
    [0.465, 0.62, bz],
    [0.4, 0.71, bz],
    [0.29, 0.745, bz],
    [0.18, 0.71, bz],
    [0.12, 0.63, bz],
  ];
  tube(hook, 0.036);
  add(new B.SphereGeometry(0.044, 20, 14), gold, ...hook.at(-1));
  solid(hook.at(-1), hook.at(-1), 0.044, "hoop");
  const valves = [],
    pickable = [],
    xs = [-1.03, -0.58, -0.13];
  for (let i = 0; i < 3; i++) {
    const x = xs[i],
      z = 0.04;
    cylinder(x, -0.12, z, 0.174, 1.68);
    for (let [y, r, h, m] of [
      [0.76, 0.201, 0.15, brass],
      [0.84, 0.187, 0.032, black],
      [-0.95, 0.192, 0.11, brass],
      [-1.029, 0.155, 0.045, gold],
      [0.55, 0.18, 0.33, silver],
      [0.378, 0.184, 0.036, brass],
    ])
      cylinder(x, y, z, r, h, m);
    for (let y of [0.706, 0.75, 0.788, -0.918, -0.97, -0.997]) hoop(x, y, z, 0.193, 0.009, gold, "y");
    const moving = new B.Group();
    moving.position.set(x, 0, z);
    scene.add(moving);
    valves.push(moving);
    cylinder(0, 1.02, 0, 0.063, 0.44, silver, moving);
    cylinder(0, 1.21, 0, 0.117, 0.07, brass, moving);
    cylinder(0, 1.255, 0, 0.172, 0.053, gold, moving);
    cylinder(0, 1.288, 0, 0.142, 0.019, pearl.clone(), moving);
    const target = cylinder(x, 0.99, z, 0.221, 0.88, black);
    target.visible = false;
    target.userData.i = i;
    pickable.push(target);
  }
  function slide(x, y, z, l, dir) {
    const X = x + l,
      way = Math.sign(l),
      r = 0.125;
    const branch = tube(
      [
        [x, y, 0.13 * Math.sign(z)],
        [x + 0.11 * way, y, z],
        [x + 0.3 * way, y, z],
        [X - 0.1 * way, y, z],
        // the crook, a half circle
        ...seq(9, (i) => [X + way * r * sin((i * PI) / 8), y + dir * r * (1 - cos((i * PI) / 8)), z]),
        [X - 0.1 * way, y + dir * 2 * r, z],
        [x + 0.3 * way, y + dir * 2 * r, z],
        [x + 0.07 * way, y + dir * 2 * r, z],
        [x, y + dir * 2 * r, 0.14 * Math.sign(z)],
      ],
      0.075,
    );
    for (let j of [y, y + dir * 0.25]) pipe(min(x + l * 0.46, x + l * 0.79), max(x + l * 0.46, x + l * 0.79), j, z, 0.082, silver);
    return branch;
  }
  const firstSlide = slide(-1.03, -0.256, -0.39, -0.8, 0.99);
  const thirdSlide = slide(-0.13, -0.22, 0.41, 1.55, -1);
  const secondSlide = tube(
    [
      [-0.59, 0.06, 0.06],
      [-0.6, 0.04, 0.5],
      [-0.53, -0.11, 0.62],
      [-0.49, -0.27, 0.5],
      [-0.56, -0.26, 0.12],
    ],
    0.071,
  );
  pipe(-1.03, -0.13, -0.39, -0.065, 0.078);
  // the ring on the third slide, where her left ring finger goes through it, and the arm that carries it
  const ring = new B.Mesh(new B.TorusGeometry(RING.radius, RING.wire, 16, 72), silver);
  ring.position.copy(RING.at);
  ring.quaternion.setFromUnitVectors(new V(0, 0, 1), RING.out);
  ring.updateMatrix();
  scene.add(ring);
  const round = seq(25, (i) => new V(RING.radius * cos((i * TAU) / 24), RING.radius * sin((i * TAU) / 24), 0).applyMatrix4(ring.matrix));
  for (let i = 0; i < 24; i++) solid(round[i].toArray(), round[i + 1].toArray(), RING.wire, "ring");
  tube(
    [
      [0.465, -0.462, 0.155],
      [0.55, -0.42, 0.2],
      [0.63, -0.33, 0.28],
      [0.66, -0.25, 0.35],
    ],
    0.024,
    silver,
  );
  for (let x of [1.14, 2.26]) {
    tube(
      [
        [x - 0.16, -0.81, 0.22],
        [x, -0.873, 0.25],
        [x + 0.11, -0.86, 0.26],
      ],
      0.018,
      silver,
    );
    cylinder(x + 0.1, -0.82, 0.24, 0.055, 0.06, brass);
  }

  return {
    group: scene,
    gold,
    silver,
    brass,
    black,
    pearl,
    valves,
    pickable,
    ripples,
    bendTube,
    firstSlide,
    secondSlide,
    thirdSlide,
    bowTube,
    xs,
    by,
    bz,
    solids,
  };
}
