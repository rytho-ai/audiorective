import { t as translateLabel } from "./i18n";
import { attach as attachThree } from "@audiorective/threejs";
import { loadAudioBuffer, playSound, timeMapOf } from "@audiorective/core";
import { Clock } from "@audiorective/clock";
import { attachRenderer, openAudio, channel } from "./audio.js";
const B = await import("three");
const $ = (id) => document.getElementById(id),
  canvas = $("stage"),
  V = B.Vector3;
const { PI, sin, cos, exp, min, max, abs } = Math,
  TAU = 2 * PI,
  clamp = (x, a = 0, b = 1) => max(a, min(b, x));
await new Promise((resolve) => setTimeout(resolve, max(0, 440 - performance.now())));
const scene = new B.Scene(),
  camera = new B.PerspectiveCamera(20, 2, 0.03, 100);
const renderer = new B.WebGLRenderer({ canvas, alpha: true, antialias: true, preserveDrawingBuffer: true });
renderer.setClearColor(0, 0);
function resize() {
  const w = canvas.clientWidth,
    h = canvas.clientHeight;
  renderer.setDrawingBufferSize(w, h, min(1.6, 1700 / w, devicePixelRatio));
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
}
new ResizeObserver(resize).observe(canvas);
resize();
const sky = document.createElement("canvas");
sky.width = 1536;
sky.height = 768;
const c = sky.getContext("2d", { willReadFrequently: true });
const gradient = c.createLinearGradient(0, 0, 0, 768);
["#babac9", "#536a89", "#1d2131", "#070913", "#b9bbcd", "#252632", "#060912", "#68452a"].forEach((col, i) => gradient.addColorStop(i / 7, col));
c.fillStyle = gradient;
c.fillRect(0, 0, 1536, 768);
for (let [x, y, w, h, col] of [
  [20, 120, 180, 310, "#ffdcad"],
  [270, 44, 80, 260, "#ffffff"],
  [547, 220, 15, 290, "#fff"],
  [604, 180, 64, 320, "#e8eafa"],
  [1010, 60, 230, 306, "#fff"],
  [1270, 46, 55, 420, "#96d5ff"],
  [1329, 62, 10, 400, "#ffe8bb"],
  [0, 440, 1536, 12, "#ffebc4"],
  [0, 80, 1536, 42, "#fff"],
]) {
  c.fillStyle = col;
  c.fillRect(x, y, w, h);
}
const env = new B.CanvasTexture(sky);
env.mapping = B.EquirectangularReflectionMapping;
env.colorSpace = B.SRGBColorSpace;
scene.environment = env;
scene.add(new B.HemisphereLight(0xd6e6ff, 0x967450, 1.1));
for (let [x, y, z, col, p] of [
  [-4, 5, 5, 0xffdda2, 2.3],
  [4, 3, -4, 0xb3ddff, 3.6],
  [-2, -3, 4, 0xf1b481, 1],
]) {
  const light = new B.DirectionalLight(col, p);
  light.position.set(x, y, z);
  scene.add(light);
}
const metal = (color, roughness = 0.19, metalness = 0.96) => new B.MeshStandardMaterial({ color, metalness, roughness, envMapIntensity: 1.42 });
const gold = metal(0xf3bd69, 0.145),
  brass = metal(0xc77938, 0.21),
  silver = metal(0xe6edf5, 0.145),
  black = metal(0x191419, 0.38, 0.4),
  pearl = metal(0xffedcc, 0.21, 0.27);
function add(geo, mat, x = 0, y = 0, z = 0, parent = scene) {
  const mesh = new B.Mesh(geo, mat);
  mesh.position.set(x, y, z);
  parent.add(mesh);
  return mesh;
}
function cylinder(x, y, z, r, h, m = gold, parent = scene) {
  return add(new B.CylinderGeometry(r, r, h, 44), m, x, y, z, parent);
}
function tube(points, r, m = gold, parent = scene) {
  return add(new B.TubeGeometry(new B.CatmullRomCurve3(points.map((p) => new V(...p))), max(20, points.length * 7), r, 16), m, 0, 0, 0, parent);
}
function hoop(x, y, z, r, w, m = gold, normal = "z", parent = scene) {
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
  let o = cylinder((a + b) / 2, y, z, r, b - a, m);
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
hoop(-1.84, 0.56, 0.24, 0.188, 0.027);
hoop(1.06, -0.42, 0.36, 0.193, 0.028);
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
  const X = x + l;
  const branch = tube(
    [
      [x, y, 0.13],
      [x + 0.11 * Math.sign(l), y, z],
      [X, y, z],
      [X + 0.12 * Math.sign(l), y + dir * 0.12, z],
      [X, y + dir * 0.25, z],
      [x + 0.07 * Math.sign(l), y + dir * 0.25, z],
      [x, y + dir * 0.25, 0.14],
    ],
    0.075,
  );
  for (let j of [y, y + dir * 0.25]) pipe(min(x + l * 0.46, x + l * 0.79), max(x + l * 0.46, x + l * 0.79), j, z, 0.082, silver);
  return branch;
}
const firstSlide = slide(-1.03, -0.256, 0.39, -0.8, 0.99);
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
hoop(1.08, -0.266, 0.4, 0.162, 0.025, silver);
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

// Sculpt the profile in rings. A narrow nose bridge and separate lip surfaces
// allow the mouth to change its aperture without translating the whole head.
function glass(col, opacity) {
  return new B.ShaderMaterial({
    transparent: true,
    uniforms: { tone: { value: new B.Color(col) }, alpha: { value: opacity } },
    vertexShader: `varying vec3 N;varying vec3 eye;
 void main(){vec4 p=modelViewMatrix*vec4(position,1.);eye=-p.xyz;N=normalMatrix*normal;gl_Position=projectionMatrix*p;}`,
    fragmentShader: `varying vec3 N;varying vec3 eye;uniform vec3 tone;uniform float alpha;
 void main(){
  vec3 n=normalize(N),v=normalize(eye),r=reflect(-v,n);
  float edge=pow(1.-abs(dot(n,v)),2.1);
  float rim=pow(abs(dot(normalize(vec3(.8,.31,.32)),r)),22.);
  float streak=exp(-abs(r.x-.35*r.y-.51)*12.);
  float reflection=pow(max(0.,dot(r,normalize(vec3(-.74,.5,.14)))),9.);
  float ribbon=exp(-abs(r.y+.32*r.x-.34)*11.);
  vec3 cool=vec3(.18,.56,.91),warm=vec3(1.,.56,.22);
  vec3 col=tone*(.29+.14*n.y)+vec3(.016,.033,.07)
    +edge*mix(cool,warm,smoothstep(-.45,.86,n.x))
    +rim*.49*vec3(1.,.87,.7)+streak*.045+reflection*cool*.61+warm*ribbon*.052;
  gl_FragColor=vec4(col,clamp(alpha+.46*edge+.52*rim+.06*streak,0.,1.));
  #include <colorspace_fragment>
 }`,
  });
}
const ice = glass(0x86b5d3, 0.59),
  lips = glass(0xde8b83, 0.78),
  fingerMat = glass(0x91c6d8, 0.68);
const face = new B.Group();
scene.add(face);
face.position.set(-3.61, by, bz);
function surface(rows, cols, fn, m, parent) {
  const pts = [],
    idx = [];
  for (let i = 0; i <= rows; i++)
    for (let j = 0; j <= cols; j++) {
      pts.push(...fn(i / rows, j / cols));
      const a = i * (cols + 1) + j;
      if (i < rows && j < cols) idx.push(a, a + 1, a + cols + 1, a + 1, a + cols + 2, a + cols + 1);
    }
  const g = new B.BufferGeometry();
  g.setAttribute("position", new B.Float32BufferAttribute(pts, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return add(g, m, 0, 0, 0, parent);
}
// Horizontal sections from the shoulders to the crown, in mouthpiece space.
// The jaw turns underneath the chin before joining the throat.
const sections = [
  [-6, 0.48, -3.5, 3.4],
  [-3.45, 0.16, -3.3, 2.95],
  [-2.85, -0.17, -3.08, 2.59],
  [-2.58, -0.48, -2.88, 2.15],
  [-2.27, -0.86, -2.64, 1.22],
  [-1.99, -1.02, -2.48, 0.83],
  [-1.47, -1.07, -2.42, 0.73],
  [-1.04, -0.89, -2.43, 0.76],
  [-0.85, -0.61, -2.47, 0.78],
  [-0.76, -0.37, -2.5, 0.8],
  [-0.63, -0.223, -2.56, 0.846],
  [-0.48, -0.195, -2.62, 0.89],
  [-0.28, -0.247, -2.71, 0.95],
  [-0.13, -0.171, -2.78, 0.995],
  [0, -0.15, -2.83, 1.02],
  [0.16, -0.166, -2.88, 1.048],
  [0.38, -0.211, -2.94, 1.08],
  [0.7, -0.228, -3, 1.14],
  [1.12, -0.298, -3.04, 1.18],
  [1.44, -0.214, -3.03, 1.17],
  [1.8, -0.2, -2.96, 1.16],
  [2.19, -0.309, -2.83, 1.084],
  [2.55, -0.59, -2.63, 0.94],
  [2.85, -1.036, -2.24, 0.623],
  [3, -1.58, -1.65, 0.03],
];
function section(i, t) {
  const a = sections[max(0, i - 1)],
    b = sections[i],
    c = sections[i + 1],
    d = sections[min(i + 2, sections.length - 1)];
  return b.map((v, k) => v + (c[k] - v) * t * t * (3 - 2 * t) + 0.5 * t * (1 - t) * ((1 - t) * (c[k] - a[k]) - t * (d[k] - v)));
}
const bellCurve = (x, w) => exp(-(x * x) / (w * w));
function features(y, z) {
  const g = bellCurve,
    s = abs(z);
  return (
    0.245 * g(y - 0.578, 0.162) * g(s, 0.203) +
    0.213 * g(y - 0.822, 0.425) * g(s, 0.155) +
    0.18 * g(y - 0.499, 0.119) * g(s - 0.182, 0.107) -
    0.037 * g(y - 0.393, 0.075) * g(s - 0.135, 0.069) +
    0.032 * g(y - 0.287, 0.126) * g(s - 0.079, 0.043) -
    0.082 * g(y - 1.136, 0.226) * g(s - 0.476, 0.237) +
    0.071 * g(y - 1.043, 0.104) * g(s - 0.474, 0.233) +
    0.158 * g(y - 0.728, 0.329) * g(s - 0.649, 0.314) +
    0.096 * g(y - 1.355, 0.154) * g(s - 0.477, 0.329) +
    0.087 * g(y + 0.14, 0.48) * g(s - 0.58, 0.32) -
    0.06 * g(y + 0.605, 0.265) * g(s - 0.58, 0.24)
  );
}
function contour([y, f, b], c, z) {
  return [(f + b) / 2 + ((f - b) * c) / 2 + max(0, c) * features(y, z), y, z];
}
function skin(y, z) {
  const i = sections.findIndex((s) => s[0] > y) - 1;
  const row = section(i, (y - sections[i][0]) / (sections[i + 1][0] - sections[i][0]));
  return contour(row, sqrtSafe(1 - (z / row[3]) ** 2), z)[0];
}
const head = surface(
  216,
  256,
  (u, v) => {
    const k = u * (sections.length - 1),
      i = min(Math.floor(k), sections.length - 2),
      row = section(i, k - i);
    return contour(row, -cos(v * TAU), row[3] * sin(v * TAU));
  },
  ice,
  face,
);
// Depth-sort the shell first to keep the far ear and hair out of the cheek.
head.renderOrder = -2;
const rest = head.geometry.attributes.position.array.slice();
function blob(parent, x, y, z, w, h, d, m) {
  const o = add(new B.SphereGeometry(1, 32, 18), m, x, y, z, parent);
  o.scale.set(w, h, d);
  return o;
}
// Sweep tapered sections in the local frame of each curve.
function sweep(points, radii, m, parent = face, aspect = 1) {
  const path = new B.CatmullRomCurve3(points.map((p) => new V(...p)));
  const n = 48,
    frame = path.computeFrenetFrames(n, false);
  return surface(
    n,
    16,
    (u, v) => {
      const j = Math.round(n * u),
        k = u * (radii.length - 1),
        i = min(Math.floor(k), radii.length - 2);
      const t = k - i;
      const blend = i === radii.length - 2 && radii[i + 1] === 0.01 ? 1 - sqrtSafe(1 - t * t) : t;
      const r = radii[i] + (radii[i + 1] - radii[i]) * blend;
      return path
        .getPointAt(u)
        .addScaledVector(frame.normals[j], r * cos(v * TAU))
        .addScaledVector(frame.binormals[j], aspect * r * sin(v * TAU))
        .toArray();
    },
    m,
    parent,
  );
}
const hair = glass(0x38507a, 0.85),
  silk = glass(0x557ba1, 0.78);
const lashes = new B.MeshBasicMaterial({ transparent: true, color: 0x192132 });
const lipParts = [];
for (const sign of [-1, 1]) {
  // Hair follows the temples in overlapping waves that gather at the nape.
  for (let j = 0; j < 14; j++) {
    const t = j / 13,
      z = sign,
      fall = t * t;
    const path = [
      [-0.342 - 1.032 * fall, 2.09 - 0.94 * fall + 0.107 * sin(5 * t + sign * 0.7), z * (0.04 + 0.99 * t)],
      [-0.52 - 0.8 * fall, 2.55 - 1.08 * fall, z * (0.05 + 1.135 * t)],
      [-1.17 - 0.5 * fall, 3.01 - 1.69 * fall, z * (0.08 + 1.16 * t)],
      [-1.99, 3.016 - 1.89 * fall, z * (0.09 + 1.15 * t)],
      [-2.73 + 0.37 * fall, 2.43 - 1.8 * fall, z * (0.07 + 0.96 * t)],
      [-3.05 + 0.57 * fall, 1.48 - 1.48 * fall, z * (0.05 + 0.83 * t)],
      [-2.83 + 0.16 * fall, 0.36 - 0.73 * fall, z * (0.03 + 0.39 * t)],
    ];
    sweep(path, [0.086, 0.169, 0.196, 0.195, 0.184, 0.174, 0.09], j % 4 ? hair : silk);
  }
  if (sign > 0)
    sweep(
      [
        [-0.611, 2.23, 0.857],
        [-0.78, 2.124, 1.049],
        [-1.127, 1.82, 1.207],
        [-1.307, 1.315, 1.24],
        [-1.226, 0.907, 1.26],
        [-1.337, 0.617, 1.228],
      ].map(([x, y, z]) => [x, y, z * sign]),
      [0.035, 0.106, 0.104, 0.065, 0.025, 0.001],
      silk,
    );
  const ear = blob(face, -1.64, 0.668, sign * 1.131, 0.216, 0.392, 0.119, ice);
  ear.rotation.z = 0.23;
  sweep(
    [
      [-1.63, 0.365, 1.2],
      [-1.796, 0.669, 1.238],
      [-1.776, 0.958, 1.214],
      [-1.57, 0.956, 1.22],
      [-1.507, 0.765, 1.218],
      [-1.59, 0.62, 1.249],
    ].map(([x, y, z]) => [x, y, z * sign]),
    [0.01, 0.038, 0.045, 0.042, 0.027, 0.009],
    ice,
  );
  if (sign > 0) blob(face, -1.595, 0.329, sign * 1.211, 0.06, 0.06, 0.06, gold);
  const lip = surface(
    34,
    72,
    (u, v) => {
      const s = u * 2 - 1,
        z = s * 0.438,
        fall = max(0, 1 - s * s),
        a = v * TAU;
      const h = (sign > 0 ? 0.067 + 0.025 * bellCurve(abs(s) - 0.254, 0.195) : 0.091) * fall;
      const y = sign * (h + 0.005 - 0.038 * s * s) + h * sin(a) - 0.026 * s * s;
      return [skin(y, z) - 0.042 + 0.208 * fall * cos(a), y, z];
    },
    lips,
    face,
  );
  lipParts.push({ lip, sign });
  const nostril = blob(face, skin(0.457, 0.142), 0.457, sign * 0.142, 0.033, 0.018, 0.056, lashes);
  nostril.rotation.z = 0.53;
  const trace = (base, dy, arch, offset) =>
    seq(21, (i) => {
      const t = i / 20,
        z = 0.214 + 0.559 * t,
        y = base + dy * t + arch * sin(PI * t);
      return [skin(y, z) + offset, y, sign * z];
    });
  const lid = trace(1.039, 0.041, -0.061, 0.009);
  sweep(lid, [0.001, 0.012, 0.02, 0.026, 0.001], lashes);
  sweep(trace(1.114, 0.04, 0.062, 0.005), [0.001, 0.009, 0.011, 0.006, 0.001], ice);
  sweep(trace(1.337, 0.027, 0.105, 0.009), [0.006, 0.043, 0.039, 0.025, 0.002], lashes);
  for (let j = 10; j <= 19; j++) {
    const [x, y, z] = lid[j],
      l = 0.04 + 0.006 * (j - 10);
    sweep(
      [
        [x, y, z],
        [x + l * 0.57, y - 0.017, z + sign * l * 0.35],
        [x + l, y - 0.008, z + sign * l],
      ],
      [0.011, 0.007, 0.001],
      lashes,
    );
  }
}
blob(face, -2.796, 0.113, 0, 0.636, 0.654, 0.725, hair);
function sqrtSafe(x) {
  return Math.sqrt(max(0, x));
}
function seq(n, fn) {
  return Array.from({ length: n }, (_, i) => fn(i));
}
const mouth = blob(face, -0.137, 0, 0, 0.014, 1, 0.225, new B.MeshBasicMaterial({ color: 0x472c38 }));
const playerHand = new B.Group();
playerHand.scale.z = -1;
playerHand.position.z = 0.08;
scene.add(playerHand);
const fingers = [];
function articulated(points, radii) {
  const N = 26,
    M = 14,
    geo = new B.BufferGeometry();
  const pos = new B.Float32BufferAttribute(new Float32Array((N + 1) * M * 3), 3),
    idx = [];
  geo.setAttribute("position", pos);
  for (let i = 0; i < N; i++)
    for (let j = 0; j < M; j++) {
      const p = i * M + j,
        q = i * M + ((j + 1) % M);
      idx.push(p, q, p + M, q, q + M, p + M);
    }
  geo.setIndex(idx);
  const mesh = add(geo, fingerMat, 0, 0, 0, playerHand);
  mesh.frustumCulled = false;
  const path = new B.CatmullRomCurve3(points.map((p) => new V(...p)));
  return function bend(depth) {
    path.points.forEach((p, i) => (p.y = points[i][1] - depth * (i / (points.length - 1)) ** 1.8));
    for (let i = 0; i <= N; i++) {
      const u = i / N,
        center = path.getPoint(u),
        tangent = path.getTangent(u),
        A = new V(1, 0, 0).cross(tangent).normalize(),
        D = tangent.clone().cross(A);
      let k = u * (radii.length - 1),
        a = Math.min(Math.floor(k), radii.length - 2),
        t = k - a;
      const r = radii[a] + (radii[a + 1] - radii[a]) * (a === radii.length - 2 ? 1 - sqrtSafe(1 - t * t) : t);
      for (let j = 0; j < M; j++) {
        const point = center
          .clone()
          .addScaledVector(A, cos((j * TAU) / M) * r)
          .addScaledVector(D, sin((j * TAU) / M) * r);
        pos.setXYZ(i * M + j, point.x, point.y, point.z);
      }
    }
    pos.needsUpdate = true;
    geo.computeVertexNormals();
  };
}
// The right hand arches over the pistons. Distal joints travel farther.
const rightPalm = blob(playerHand, -0.47, 1.3, 1.31, 0.724, 0.388, 0.696, fingerMat);
rightPalm.rotation.x = 0.49;
sweep(
  [
    [-0.43, 1.17, 1.58],
    [-0.57, 0.95, 1.93],
    [-1.2, 0.125, 2.64],
    [-2.25, -3.2, 3.48],
    [-2.8, -8.2, 4.5],
  ],
  [0.365, 0.337, 0.409, 0.51, 0.59, 0.622],
  fingerMat,
  playerHand,
  0.88,
);
for (let i = 0; i < 3; i++) {
  let x = xs[i];
  fingers.push(
    articulated(
      [
        [x * 0.82, 1.37, 1.31],
        [x * 0.94, 1.69, 1],
        [x, 1.84 + (i === 1 ? 0.08 : 0), 0.53],
        [x, 1.68, 0.153],
        [x, 1.408, 0.039],
        [x, 1.255, 0.039],
      ],
      [0.184, 0.157, 0.145, 0.135, 0.116, 0.012],
    ),
  );
}
const pinky = articulated(
  [
    [0.02, 1.27, 1.33],
    [0.245, 1.38, 0.956],
    [0.376, 1.41, 0.627],
    [0.483, 1.149, 0.39],
    [0.5, 0.996, 0.336],
  ],
  [0.134, 0.132, 0.119, 0.103, 0.013],
);
pinky(0);
tube(
  [
    [-0.94, 1.23, 1.12],
    [-1.156, 0.952, 0.84],
    [-1.16, 0.675, 0.51],
    [-1.17, 0.515, 0.301],
  ],
  0.143,
  fingerMat,
  playerHand,
);

// The left hand wraps around the valve block below the moving pistons.
const support = glass(0x83b6ca, 0.46);
sweep(
  [
    [-3.86, -5.1, 2.08],
    [-3.13, -3.44, 1.92],
    [-2.28, -2.09, 1.5],
    [-1.63, -1.29, 1.15],
    [-1.25, -0.916, 0.944],
    [-0.859, -0.608, 0.829],
    [-0.536, -0.461, 0.789],
  ],
  [0.55, 0.546, 0.48, 0.41, 0.325, 0.31, 0.368, 0.41, 0.369, 0.08],
  support,
  scene,
  0.78,
);
for (let i = 0; i < 4; i++) {
  const y = 0.074 - 0.306 * i,
    x = [0.045, 0.367, 0.28, -0.014][i];
  sweep(
    [
      [-1.33, -0.73 - 0.139 * i, 0.896],
      [-0.943, y - 0.249, 0.94],
      [-0.514, y - 0.025, 0.892],
      [x - 0.11, y + 0.06, 0.724],
      [x + 0.14, y + 0.045, 0.48],
      [x + 0.163, y, 0.194],
      [x + 0.081, y - 0.038, 0.073],
    ],
    [0.089, 0.168, 0.164, 0.151, 0.144, 0.129, 0.11, 0.01].map((r) => (i === 3 ? r * 0.82 : r)),
    support,
    scene,
  );
}
sweep(
  [
    [-1.52, -0.926, 0.877],
    [-1.491, -0.554, 0.538],
    [-1.37, -0.299, 0.126],
    [-1.32, 0.038, -0.104],
    [-1.147, 0.117, -0.203],
  ],
  [0.217, 0.193, 0.156, 0.133, 0.01],
  support,
  scene,
);

const combos = ["", "123", "13", "23", "12", "1", "2", "", "23", "12", "1", "2", "", "12", "1", "2", "", "1", "2", "", "23", "12", "1", "2", ""];
const note = (n) => "C C♯ D E♭ E F F♯ G A♭ A B♭ B".split(" ")[n % 12] + (Math.floor(n / 12) - 1);
let ac,
  master,
  meter,
  current,
  transport,
  peak = 0,
  ready,
  attacks = 0,
  noteOn = 0,
  active = "",
  continuous = false,
  playing = false,
  token = 0;
const samples = new Map(),
  wave = new Float32Array(1024),
  valveButtons = [...$("valves").children],
  held = new Map();
async function audio(unlock = true) {
  if (!ac) {
    ac = openAudio();
    attachRenderer(renderer, attachThree);
    const strip = channel();
    master = strip.input;
    meter = ac.createAnalyser();
    master.gain.value = 0.21 + 0.65 * sqrtSafe(force / 100);
    const limiter = ac.createDynamicsCompressor(),
      echo = ac.createDelay(),
      wet = ac.createGain();
    strip.output.connect(limiter).connect(meter).connect(ac.destination);
    echo.delayTime.value = 0.114;
    wet.gain.value = 0.114;
    strip.output.connect(echo).connect(wet).connect(limiter);
    transport = new Clock({ context: ac, bpm: +$("bpm").value, lookAhead: 0.4 }); // longer than a slow frame of the scene
    transport.attach({ schedule });
  }
  if (unlock) ac.resume();
  return (ready ??= Promise.all(
    seq(16, async (i) => {
      const n = 52 + i * 2;
      try {
        const buf = await loadAudioBuffer(ac, "./samples/" + n + ".wav");
        let top = 0.001;
        for (let s of buf.getChannelData(0)) top = max(top, abs(s));
        samples.set(n, { buf, gain: 0.56 / top });
      } catch {}
    }),
  ));
}
function end({ g, s, lfo }, t = ac.currentTime) {
  g.gain.cancelScheduledValues(t);
  g.gain.setTargetAtTime(0, t, 0.031);
  s.stop(t + 0.21);
  lfo?.stop(t + 0.21);
}
function release() {
  if (current) end(current);
  current = null;
  noteOn = 0;
}
const curve = [
  { time: 0, value: -14 },
  { time: 0.046, value: 0 },
];
// Keep vibrato in the written layer so a valve move never resets its phase.
for (let j = 0; j < 1200; j++) {
  const u = j / 60;
  curve.push({ time: 0.21 + u, value: 8 * (1 - Math.exp(-u / 0.12)) * Math.sin(2 * Math.PI * 5.2 * (u + 0.21)) });
}
/** Blows a note at an audio time, with the breath it is blown at, and returns its voice. */
function blow(n, breathing, t = ac.currentTime, accent = 1) {
  attacks++;
  const actual = n - 2,
    k = 2 * Math.round(actual / 2),
    sample = samples.get(k);
  const g = ac.createGain(),
    filter = ac.createBiquadFilter();
  let s, lfo;
  if (sample) {
    const freq = 440 * 2 ** ((k - 69) / 12);
    s = playSound(
      ac,
      sample.buf,
      filter,
      { when: t, pitch: actual - k, velocity: 1, duration: Infinity, expression: { pitch: curve } },
      { loop: true, loopStart: 1.08, loopEnd: 1.08 + Math.round(freq * 1.77) / freq },
    );
  } else {
    s = ac.createOscillator();
    s.type = "sawtooth";
    s.frequency.value = 440 * 2 ** ((actual - 69) / 12);
    s.detune.setValueAtTime(-14, t);
    s.detune.linearRampToValueAtTime(0, t + 0.046);
    lfo = ac.createOscillator();
    const vib = ac.createGain();
    lfo.frequency.value = 5.2;
    vib.gain.setValueAtTime(0, t);
    vib.gain.setTargetAtTime(8, t + 0.21, 0.12);
    lfo.connect(vib).connect(s.detune);
    lfo.start(t);
    s.connect(filter);
    s.start(t);
  }
  filter.frequency.value = sample ? 1200 + 55 * breathing : 1600;
  g.gain.value = 0;
  g.gain.setValueAtTime(0, t);
  g.gain.linearRampToValueAtTime((sample ? sample.gain : 0.22) * accent, t + 0.024);
  filter.connect(g).connect(master);
  return { s, g, lfo, filter, sample, at: t, base: n };
}
// Interpolate continuously between pitch landmarks, without restarting the voice.
const openNotes = [60, 67, 72, 76, 79, 82, 84],
  drops = [2, 1, 3];
const slider = $("volume"),
  ticks = openNotes.map(() => {
    const tick = document.createElement("span");
    $("steps").append(tick);
    return tick;
  });
const instruction = "Choose Continuous, slide Breath, then hold a valve to change the note.";
const center = (i) => (i * 100) / (openNotes.length - 1);
let force = center(1),
  partial = 1,
  manualForce = force,
  dragId = null,
  direction = 0,
  lastChange = 0;
function pitch() {
  const position = (force * (openNotes.length - 1)) / 100;
  const i = min(openNotes.length - 2, Math.floor(position));
  return openNotes[i] + (position - i) * (openNotes[i + 1] - openNotes[i]);
}
function changeBreath() {
  if (!direction) return;
  const now = performance.now();
  manual(force + direction * min(0.12, (now - lastChange) / 1000) * 35);
  lastChange = now;
}
setInterval(changeBreath, 16);
function lowering(mask) {
  return drops.reduce((n, v, i) => n + (mask.includes(String(i + 1)) ? v : 0), 0);
}
function showForce(value) {
  force = value;
  slider.value = force;
  partial = Math.round((force * (openNotes.length - 1)) / 100);
}
function pressure(value, t) {
  master.gain.setTargetAtTime(value ? 0.21 + 0.65 * sqrtSafe(value / 100) : 0, t, 0.022);
}
function setForce(value, automatic = false) {
  showForce(clamp(value, 0, 100));
  if (!automatic) manualForce = force;
  if (master) pressure(force, ac.currentTime);
  if (current?.sample) current.filter.frequency.setTargetAtTime(1200 + 55 * force, ac.currentTime, 0.04);
}
function sync() {
  const values = [...held.values()];
  active = [1, 2, 3].filter((i) => values.includes(i)).join("");
  const n = pitch() - lowering(active);
  if (!force || !(values.includes(0) || continuous || dragId !== null || mic)) {
    release();
    return;
  }
  if (!current) {
    current = blow(n, force);
    noteOn = n;
    return;
  }
  if (n === noteOn) return;
  const t = ac.currentTime;
  current.bend = (n - current.base) * 100;
  if (current.sample) current.s.express({ pitchCents: current.bend, when: t, ramp: 0.045 });
  else {
    current.s.detune.cancelAndHoldAtTime(t);
    current.s.detune.setTargetAtTime(current.bend, t, 0.032);
  }
  noteOn = n;
}
function manual(value) {
  if (playing) stop();
  if (mic || pending) closeMic();
  setForce(value);
  if (ac) sync();
}
slider.onpointerdown = (e) => {
  if (playing) stop();
  if (mic || pending) closeMic();
  slider.setPointerCapture(e.pointerId);
  dragId = e.pointerId;
  audio();
  sync();
};
slider.oninput = () => manual(+slider.value);
slider.onlostpointercapture = (e) => {
  if (dragId === e.pointerId) {
    dragId = null;
    sync();
  }
};
// The input is metered locally. It is never connected to the speakers.
let mic = null,
  pending = false,
  micRequest = 0;
function closeMic() {
  micRequest++;
  pending = false;
  if (mic) {
    clearInterval(mic.timer);
    mic.input.disconnect();
    mic.stream.getTracks().forEach((t) => t.stop());
    mic = null;
  }
  $("mic").classList.remove("on");
  $("mic").textContent = "Use mic";
  $("hint").textContent = instruction;
  setForce(manualForce);
  if (ac && !playing) sync();
}
$("mic").onclick = async () => {
  if (mic || pending) {
    closeMic();
    return;
  }
  stop();
  audio();
  const id = ++micRequest;
  pending = true;
  $("mic").textContent = "Cancel";
  let stream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({ audio: { autoGainControl: false, noiseSuppression: false, echoCancellation: true } });
    if (id !== micRequest) {
      stream.getTracks().forEach((t) => t.stop());
      return;
    }
    const input = ac.createMediaStreamSource(stream),
      probe = ac.createAnalyser();
    probe.fftSize = 1024;
    input.connect(probe);
    const samples = new Float32Array(probe.fftSize);
    let envelope = 0,
      measuredAt = ac.currentTime;
    mic = {
      stream,
      input,
      timer: setInterval(() => {
        probe.getFloatTimeDomainData(samples);
        let sum = 0;
        for (const x of samples) sum += x * x;
        const rms = sqrtSafe(sum / samples.length);
        const target = rms < 0.008 ? 0 : clamp((20 * Math.log10(rms) + 42) / 30) * 100;
        const now = ac.currentTime;
        envelope += (target - envelope) * (1 - exp(-(now - measuredAt) / (target > envelope ? 0.045 : 0.065)));
        measuredAt = now;
        if (!target) envelope = 0;
        setForce(envelope < 3 ? 0 : envelope, true);
        sync();
      }, 24),
    };
    stream.getAudioTracks()[0].onended = () => {
      if (id === micRequest) closeMic();
    };
    pending = false;
    $("mic").classList.add("on");
    $("mic").textContent = "Mic off";
    $("hint").textContent =
      "Use headphones to prevent feedback. Mic level controls breath. Use 1, 2, 3 for the valves. Room noise can trigger notes.";
  } catch {
    stream?.getTracks().forEach((t) => t.stop());
    if (id !== micRequest) return;
    closeMic();
    $("hint").textContent = "Mic unavailable. Use the breath slider or hold Space.";
  }
};
window.addEventListener("pagehide", () => {
  if (mic || pending) closeMic();
});
document.addEventListener("visibilitychange", () => {
  if (document.hidden && (mic || pending)) closeMic();
});
const melodies = [
  [
    [60, 1],
    [63, 0.5],
    [65, 0.5],
    [67, 1.5],
    [0, 0.5],
    [70, 0.75],
    [69, 0.25],
    [67, 0.5],
    [65, 0.5],
    [63, 1.5],
    [0, 0.5],
    [60, 0.5],
    [63, 0.5],
    [67, 1],
    [72, 1.5],
    [70, 0.5],
    [67, 1],
    [65, 0.75],
    [63, 0.25],
    [60, 1.5],
    [0, 0.5],
    [65, 1],
    [67, 0.5],
    [70, 0.5],
    [72, 2],
    [0, 1],
  ],
  [
    [60, 0.5],
    [60, 0.5],
    [67, 1],
    [67, 0.5],
    [64, 0.5],
    [67, 1],
    [72, 1.5],
    [0, 0.5],
    [72, 0.5],
    [74, 0.5],
    [76, 1],
    [74, 0.5],
    [72, 0.5],
    [67, 1],
    [64, 1],
    [0, 0.5],
    [67, 0.5],
    [72, 0.5],
    [76, 0.5],
    [79, 1.5],
    [76, 0.5],
    [72, 2],
    [0, 1],
  ],
];
// The player's fingers and breath follow what is heard. A stop takes back what is still waiting.
const waiting = new Set();
function whenHeard(when, show) {
  const drop = timeMapOf(ac).atHeard(when, () => {
    waiting.delete(drop);
    show();
  });
  waiting.add(drop);
  return () => {
    waiting.delete(drop);
    drop();
  };
}
function hold() {
  waiting.forEach((drop) => drop());
  waiting.clear();
  if (!transport || !playing) return;
  transport.stop();
  last = undefined;
  master.gain.cancelScheduledValues(ac.currentTime);
}
function stop() {
  direction = 0;
  token++;
  hold();
  playing = false;
  held.clear();
  continuous = false;
  dragId = null;
  active = "";
  release();
  if (mic || pending) closeMic();
  setForce(manualForce);
  $("air").classList.remove("on");
  $("play").textContent = "▶ Play";
}
let last;
function schedule(window, timing) {
  const { start, end: until } = window.beat;
  let beat = 0;
  melodies[$("song").selectedIndex].forEach(([n, len], step) => {
    const from = beat;
    beat += len;
    if (from < start || from >= until) return;
    const when = max(timing.beatToTime(from), ac.currentTime);
    // A faster tempo can bring this note forward into the end of the last one.
    if (last?.off > when) end(last.voice, when);
    last = undefined;
    if (!n) return;
    const mask = combos[n - 60],
      breathing = center(openNotes.indexOf(n + lowering(mask))),
      off = timing.beatToTime(from + len * (len < 1 ? 0.81 : 0.9)),
      voice = blow(n, breathing, when, step % 4 === 0 ? 1 : 0.84);
    pressure(breathing, when);
    end(voice, off);
    last = { voice, off };
    const shown = [
      whenHeard(when, () => {
        showForce(breathing);
        active = mask;
        noteOn = n;
      }),
      whenHeard(off, () => {
        noteOn = 0;
      }),
    ];
    window.own(
      {
        cancel(time) {
          shown.forEach((drop) => drop());
          end(voice, time);
        },
        onEnded: (done) => (voice.s.playing ? voice.s.playing.subscribe((on) => on || done()) : voice.s.addEventListener("ended", done)),
      },
      when,
    );
  });
  if (beat < start || beat >= until) return;
  const finish = timing.beatToTime(beat);
  window.own({ cancel: whenHeard(finish, stop), onEnded() {} }, finish);
}
function begin() {
  hold();
  playing = true;
  // Queue the first notes now instead of at the next tick, which a slow frame can hold up.
  transport.start(ac.currentTime + 0.05);
  transport.refresh();
}
$("play").onclick = async () => {
  if (playing) {
    stop();
    return;
  }
  stop();
  const id = token;
  $("play").textContent = "Loading…";
  await audio();
  if (token !== id) return;
  begin();
  $("play").textContent = "■ Stop";
};
$("song").onchange = () => {
  if (playing) begin();
};
$("bpm").oninput = () => {
  $("speed").textContent = $("bpm").value + " BPM";
  if (!transport) return;
  transport.bpm.value = +$("bpm").value;
  transport.refresh();
};
async function press(id, value) {
  if (playing) stop();
  if (!value && (mic || pending)) closeMic();
  held.set(id, value);
  ++token;
  audio();
  sync();
}
function lift(id) {
  if (held.delete(id)) {
    if (ac) sync();
  }
}
function bind(el, v) {
  el.onpointerdown = (e) => {
    e.preventDefault();
    el.setPointerCapture(e.pointerId);
    press(e.pointerId, v);
  };
  el.onlostpointercapture = (e) => lift(e.pointerId);
}
valveButtons.forEach((b, i) => bind(b, i + 1));
bind($("blow"), 0);
$("air").onclick = async () => {
  if (playing) stop();
  if (mic || pending) closeMic();
  continuous = !continuous;
  $("air").classList.toggle("on", continuous);
  ++token;
  audio();
  sync();
};
const ray = new B.Raycaster();
canvas.onpointerdown = (e) => {
  const r = canvas.getBoundingClientRect();
  ray.setFromCamera({ x: (2 * (e.clientX - r.left)) / r.width - 1, y: 1 - (2 * (e.clientY - r.top)) / r.height }, camera);
  const hit = ray.intersectObjects(pickable, false)[0];
  canvas.setPointerCapture(e.pointerId);
  press(e.pointerId, hit ? hit.object.userData.i + 1 : 0);
};
canvas.onlostpointercapture = (e) => lift(e.pointerId);
window.onkeydown = (e) => {
  if (e.ctrlKey || e.metaKey || e.altKey || e.repeat) return;
  if (e.key === "Escape") {
    document.body.classList.remove("clean");
    return;
  }
  if (["ArrowUp", "ArrowDown"].includes(e.key) && !e.target.matches("select,#bpm")) {
    e.preventDefault();
    if (playing) stop();
    if (mic || pending) closeMic();
    direction = e.key === "ArrowUp" ? 1 : -1;
    lastChange = performance.now() - 16;
    changeBreath();
    return;
  }
  const k = e.key.toLowerCase();
  if (k === " " || /^[123]$/.test(k)) {
    e.preventDefault();
    press(e.code || k, k === " " ? 0 : Number(k));
  }
};
window.onkeyup = (e) => {
  if ((e.key === "ArrowUp" && direction === 1) || (e.key === "ArrowDown" && direction === -1)) {
    changeBreath();
    direction = 0;
  }
  lift(e.code || e.key.toLowerCase());
};
window.onblur = () => {
  if (!playing && !pending) stop();
};
$("film").onclick = () => document.body.classList.add("clean");
$("exit").onclick = () => document.body.classList.remove("clean");
let view = 0,
  breath = 0,
  prior = 0,
  amplitude = 0;
$("camera").onchange = () => {
  view = $("camera").selectedIndex;
};
const cameraPos = new V(),
  target = new V(),
  look = new V();
function framing(dt) {
  const [x, y, z, d, a, h] = [
    [0.02, 0.79, 0, 17.6, 0.588, 0.135],
    [-3.9, 0.625, 0.25, 8.47, 0.45, 0.103],
    [-0.5, 0.9, 0.11, 9.2, -0.32, 0.42],
    [3.19, 0.54, -0.2, 8.8, 1.03, 0.2],
  ][view];
  target.set(x, y, z);
  const r = d * max(view === 0 ? 1 : 0.83, 1.87 / camera.aspect);
  cameraPos.set(x + r * sin(a), y + h * r, z + r * cos(a));
  let smooth = prior === 0 ? 1 : 1 - exp(-7 * dt);
  camera.position.lerp(cameraPos, smooth);
  look.lerp(target, smooth);
  camera.lookAt(look);
}
// Trace the fitted brass curves. Pulse speed illustrates breath strength.
const trace = new B.Group();
scene.add(trace);
trace.visible = false;
const glow = new B.MeshBasicMaterial({ color: 0x39faff, transparent: true, depthTest: false, depthWrite: false });
const bead = new B.MeshBasicMaterial({ color: 0xffffff, transparent: true, depthTest: false, depthWrite: false });
const pulses = seq(23, () => {
  const dot = add(new B.SphereGeometry(0.044, 10, 8), bead, 0, 0, 0, trace);
  dot.renderOrder = 102;
  return dot;
});
let route,
  lastMask,
  phase = 0;
$("flow").onclick = () => {
  trace.visible = !trace.visible;
  $("flow").classList.toggle("on", trace.visible);
  $("flow").setAttribute("aria-pressed", trace.visible);
};
function airPath(dt) {
  if (!trace.visible) return;
  if (active !== lastMask) {
    lastMask = active;
    const pts = (mesh) => mesh.geometry.parameters.path.points;
    const branch = (i, mesh) => (active.includes(String(i)) ? pts(mesh).slice().reverse() : []);
    const curve = new B.CatmullRomCurve3([
      new V(-3.59, by, bz),
      new V(-1, by, bz),
      ...pts(bendTube),
      new V(-0.13, -0.72, 0.05),
      ...branch(3, thirdSlide),
      new V(-0.13, -0.37, 0.04),
      new V(-0.58, -0.37, 0.04),
      ...branch(2, secondSlide),
      new V(-1.03, -0.37, 0.04),
      ...branch(1, firstSlide),
      ...pts(bowTube),
      new V(2, 0.55, -0.2),
      new V(4, 0.55, -0.2),
    ]);
    if (route) {
      trace.remove(route);
      route.geometry.dispose();
    }
    route = new B.Mesh(new B.TubeGeometry(curve, 360, 0.023, 6), glow);
    route.renderOrder = 101;
    trace.add(route);
  }
  glow.opacity = 0.42 + 0.5 * breath;
  bead.opacity = breath;
  const curve = route.geometry.parameters.path;
  phase = (phase + (dt * breath * 9) / curve.getLength()) % 1;
  pulses.forEach((o, i) => curve.getPointAt((phase + i / pulses.length) % 1, o.position));
}
function animate(ms) {
  let dt = clamp((ms - prior) * 0.001, 0, 0.1);
  framing(dt);
  prior = ms;
  const push = noteOn ? 0.29 + (0.71 * force) / 100 : 0;
  breath += (push - breath) * (1 - exp(-dt * (noteOn ? 32 : 12)));
  airPath(dt);
  const pressure = breath * (0.72 + clamp((noteOn - 54) / 30) * 0.28);
  const vibrato = breath * 0.006 * sin(ms * 0.042);
  face.position.x = -3.687 + min(1, breath * 4) * 0.092;
  face.rotation.z = 0.036 * pressure + 0.009 * sin(ms * 0.002) * breath;
  face.position.y = by + 0.01 * sin(ms * 0.003) * (1 - breath);
  for (const { lip, sign } of lipParts) {
    lip.position.y = sign * (0.012 * (1 - breath) + vibrato + 0.002);
    lip.scale.z = 1 - 0.13 * pressure;
    lip.scale.x = 1 - 0.1 * pressure;
  }
  mouth.scale.y = 0.009 + 0.015 * (1 - breath);
  const pos = head.geometry.attributes.position;
  for (let i = 0; i < rest.length; i += 3) {
    const x = rest[i],
      y = rest[i + 1],
      z = rest[i + 2];
    pos.array[i + 2] = z * (1 + 0.123 * pressure * exp(-3 * y * y - 1.7 * (x + 0.48) ** 2));
  }
  pos.needsUpdate = true;
  valves.forEach((m, i) => {
    let hit = active.includes(String(i + 1));
    m.position.y += ((hit ? -0.31 : 0) - m.position.y) * (1 - exp(-dt * 40));
    fingers[i](-m.position.y);
    valveButtons[i].classList.toggle("hit", hit);
  });

  const maskDrop = lowering(active);
  const stamp = force + "-" + active + "-" + partial;
  if ($("steps").dataset.state !== stamp) {
    $("steps").dataset.state = stamp;
    $("amount").textContent = Math.round(force) + "%";
    ticks.forEach((tick, i) => {
      tick.textContent = note(openNotes[i] - maskDrop);
      tick.classList.toggle("current", force > 0 && i === partial);
    });
  }
  $("blow").classList.toggle("hit", !!noteOn);
  const nearest = Math.round(noteOn),
    cents = Math.round((noteOn - nearest) * 100);
  const offset = cents ? " " + (cents > 0 ? "+" : "") + cents + "¢" : "";
  const text = noteOn
    ? translateLabel("Written") +
      " " +
      note(nearest) +
      offset +
      " " +
      translateLabel("Concert") +
      " " +
      note(nearest - 2) +
      " " +
      (active ? translateLabel("Valves") + " " + active : translateLabel("Open"))
    : playing
      ? "Breathing"
      : active
        ? translateLabel("Valves") + " " + active + " " + translateLabel("Waiting for breath")
        : "B♭ / Three-valve trumpet";
  if ($("readout").textContent !== text) $("readout").textContent = text;
  if (meter) {
    meter.getFloatTimeDomainData(wave);
    let power = 0;
    for (const x of wave) {
      peak = max(peak, abs(x));
      power += x * x;
    }
    amplitude += (clamp(sqrtSafe(power / wave.length) * 6) - amplitude) * (1 - exp(-dt * 13));
  }
  ripples.forEach((ring, i) => {
    const u = (ms * 0.0011 + i * 0.25) % 1;
    ring.position.x = 4.03 + u * 1.25;
    ring.scale.setScalar(0.986 + u * 0.47);
    ring.material.opacity = amplitude * 0.64 * sin(PI * u);
  });
  for (let i = 0; i < 3; i++) {
    const key = valves[i].children.at(-1);
    key.material.emissive.setRGB(0.74, 0.24, 0.023).multiplyScalar(-valves[i].position.y * 3.2);
  }
  renderer.render(scene, camera);
  requestAnimationFrame(animate);
}
audio(false);
window.hornStatus = () => ({
  noteOn,
  active,
  breath,
  force,
  partial,
  detune: current?.bend ?? current?.s.detune?.value ?? 0,
  mic: !!mic,
  peak,
  playing,
  attacks,
  view,
  samples: samples.size,
  depth: valves.map((v) => v.position.y),
});
$("play").disabled = false;
$("hint").textContent = instruction;
requestAnimationFrame(animate);
