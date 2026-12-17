import * as T from "three";

type Point = [number, number, number];
// A hand is a single closed surface. Blend tapered segments before meshing,
// so glass only refracts at the skin, never between finger joints.
function skin(paths: Point[][], sizes: number[][], material: T.Material) {
  const step = 0.038;
  const lo = [0, 1, 2].map((i) => Math.min(...paths.flat().map((p) => p[i])) - 0.84);
  const [nx, ny, nz] = lo.map((v, i) => Math.ceil((Math.max(...paths.flat().map((p) => p[i])) + 0.84 - v) / step));
  const layer = nx * ny,
    field = new Float32Array(layer * nz).fill(5);
  const owner = new Int8Array(field.length).fill(-1),
    fraction = new Float32Array(field.length);
  for (const [i, path] of paths.entries()) {
    for (let k = 1; k < path.length; k++) {
      const a = path[k - 1],
        b = path[k],
        r = sizes[i][k - 1],
        end = sizes[i][k],
        blend = i < 4 && k <= 3 ? 0.046 : 0.115;
      const margin = Math.max(r, end) + blend + 0.06;
      const [x0, y0, z0] = lo.map((v, j) => Math.floor((Math.min(a[j], b[j]) - margin - v) / step));
      const [x1, y1, z1] = lo.map((v, j) => Math.ceil((Math.max(a[j], b[j]) + margin - v) / step));
      const [dx, dy, dz] = a.map((v, j) => b[j] - v),
        len = dx * dx + dy * dy + dz * dz;
      for (let z = z0; z <= z1; z++)
        for (let y = y0; y <= y1; y++)
          for (let x = x0; x <= x1; x++) {
            const u = lo[0] + x * step - a[0],
              v = lo[1] + y * step - a[1],
              w = lo[2] + z * step - a[2],
              t = Math.min(1, Math.max(0, (u * dx + v * dy + w * dz) / len));
            const d = Math.sqrt((u - dx * t) ** 2 + (v - dy * t) ** 2 + (w - dz * t) ** 2) - r - (end - r) * t;
            const j = x + y * nx + z * layer,
              old = field[j];
            if (d < old) {
              owner[j] = i;
              fraction[j] = k - 1 + t;
            }
            field[j] = Math.min(d, old) - Math.max(0, blend - Math.abs(old - d)) ** 2 / (4 * blend);
          }
    }
  }
  // Surface nets: one vertex per boundary cell, at its average edge crossing.
  const ids = new Int32Array(field.length).fill(-1),
    vertices: number[] = [],
    faces: number[] = [],
    moving: number[][] = [];
  const axes = [1, nx, layer],
    corners = [1, nx, nx + 1, layer, layer + 1, layer + nx, layer + nx + 1];
  for (let z = 1; z < nz - 1; z++)
    for (let y = 1; y < ny - 1; y++)
      for (let x = 1; x < nx - 1; x++) {
        const p = x + y * nx + z * layer,
          inside = field[p] < 0;
        if (Math.abs(field[p]) > step * 2 || corners.every((d) => field[p + d] < 0 === inside)) continue;
        const mid = [0, 0, 0];
        let count = 0;
        for (let j = 0; j < 3; j++) {
          const u = (j + 1) % 3,
            v = (j + 2) % 3;
          for (let a = 0; a < 2; a++)
            for (let b = 0; b < 2; b++) {
              const n = p + a * axes[u] + b * axes[v],
                da = field[n],
                db = field[n + axes[j]];
              if (da < 0 === db < 0) continue;
              mid[j] += da / (da - db);
              mid[u] += a;
              mid[v] += b;
              count++;
            }
        }
        ids[p] = vertices.length / 3;
        if (owner[p] >= 0 && owner[p] < 4 && fraction[p] < 3) {
          const w = 1 - fraction[p] / 3;
          moving.push([vertices.length, owner[p], w * w * (3 - 2 * w)]);
        }
        vertices.push(...[x, y, z].map((v, j) => lo[j] + (v + mid[j] / count) * step));
        for (let j = 0; j < 3; j++) {
          if (field[p + axes[j]] < 0 === inside) continue;
          const u = axes[(j + 1) % 3],
            v = axes[(j + 2) % 3],
            a = ids[p],
            b = ids[p - u],
            c = ids[p - u - v],
            d = ids[p - v];
          if (Math.min(a, b, c, d) < 0) continue;
          if (inside) faces.push(a, b, c, a, c, d);
          else faces.push(a, d, c, a, c, b);
        }
      }
  // Smooth the grid facets without welding neighboring fingers.
  const sum = new Float32Array(vertices.length),
    counts = new Uint8Array(vertices.length / 3);
  for (let pass = 0; pass < 3; pass++) {
    sum.fill(0);
    counts.fill(0);
    for (let i = 0; i < faces.length; i++) {
      const v = faces[i],
        neighbor = faces[i % 3 === 2 ? i - 2 : i + 1];
      counts[v]++;
      for (let k = 0; k < 3; k++) sum[v * 3 + k] += vertices[neighbor * 3 + k];
    }
    for (let i = 0; i < vertices.length; i++)
      if (counts[Math.floor(i / 3)]) vertices[i] = 0.49 * vertices[i] + (0.51 * sum[i]) / counts[Math.floor(i / 3)];
  }
  const geo = new T.BufferGeometry(),
    position = new T.Float32BufferAttribute(vertices, 3);
  geo.setAttribute("position", position);
  geo.setIndex(faces);
  geo.computeVertexNormals();
  const mesh = new T.Mesh(geo, material);
  mesh.raycast = () => {};
  function bend(delta: T.Vector3[]) {
    for (const [i, j, w] of moving) {
      const v = delta[j];
      position.setXYZ(i / 3, vertices[i] + v.x * w, vertices[i + 1] + v.y * w, vertices[i + 2] + v.z * w);
    }
    position.needsUpdate = true;
    geo.computeVertexNormals();
  }
  return { mesh, bend };
}

export function hands(group: T.Group, glass: T.Material, ivory: T.Material, fretX: (n: number) => number) {
  const leftPaths: Point[][] = [
    [
      [-0.26, 0.35, 0.63],
      [-0.51, 0.14, 0.97],
      [-0.7, -0.27, 1.12],
      [-0.69, -0.99, 1.12],
      [-0.36, -1.67, 0.92],
    ],
    [
      [0.24, 0.16, 0.63],
      [0.03, 0.04, 1.01],
      [-0.24, -0.33, 1.2],
      [-0.39, -1.03, 1.2],
      [-0.21, -1.71, 0.96],
    ],
    [
      [0.68, -0.06, 0.66],
      [0.49, -0.13, 1.02],
      [0.18, -0.54, 1.18],
      [-0.08, -1.12, 1.16],
      [0.02, -1.76, 0.97],
    ],
    [
      [0.78, -0.38, 0.665],
      [0.76, -0.55, 1.0],
      [0.57, -0.78, 1.13],
      [0.23, -1.23, 1.08],
      [0.11, -1.73, 0.96],
    ],
    [
      [-0.16, 0.41, -0.06],
      [-0.23, -0.26, -0.04],
      [-0.46, -0.95, 0.25],
      [-0.38, -1.57, 0.78],
    ],
    [
      [-0.23, -1.24, 0.95],
      [-0.12, -1.76, 0.9],
      [0.44, -2.27, 0.65],
      [1.42, -2.83, 0.31],
      [2.79, -3.56, 0.12],
    ],
    [
      [-0.56, -0.91, 1.02],
      [-0.52, -1.45, 0.98],
      [-0.22, -1.82, 0.91],
    ],
    [
      [0.18, -1.04, 1.02],
      [0.15, -1.42, 1],
      [0.02, -1.73, 0.92],
    ],
  ];
  const radii = [
    [0.136, 0.147, 0.158, 0.191, 0.24],
    [0.144, 0.158, 0.17, 0.2, 0.235],
    [0.13, 0.141, 0.159, 0.184, 0.21],
    [0.108, 0.124, 0.139, 0.16, 0.19],
    [0.156, 0.173, 0.226, 0.25],
    [0.37, 0.424, 0.393, 0.446, 0.58],
    [0.224, 0.276, 0.24],
    [0.199, 0.247, 0.25],
  ];
  const left = skin(leftPaths, radii, glass);
  const right = skin(
    [
      [
        [0.2, 0.35, 0.78],
        [0.47, 0.26, 0.84],
        [0.77, 0.35, 1.08],
        [0.74, 1.07, 1.21],
        [1.3, 1.52, 1.21],
      ],
      [
        [0.53, 0.39, 0.7],
        [0.7, 0.17, 0.89],
        [1.06, 0.45, 1.15],
        [1.02, 1.13, 1.28],
        [1.48, 1.57, 1.19],
      ],
      [
        [0.79, 0.53, 0.74],
        [1, 0.33, 0.88],
        [1.34, 0.62, 1.14],
        [1.31, 1.18, 1.25],
        [1.6, 1.6, 1.19],
      ],
      [
        [1.08, 0.69, 0.79],
        [1.28, 0.56, 0.93],
        [1.57, 0.79, 1.09],
        [1.57, 1.25, 1.17],
        [1.78, 1.62, 1.17],
      ],
      [
        [0.12, 0.42, 1.02],
        [0.25, 0.67, 1.16],
        [0.56, 0.99, 1.15],
        [1.09, 1.55, 1.13],
      ],
      [
        [1.03, 1.31, 1.14],
        [1.51, 1.64, 1.15],
        [2, 2.13, 1.18],
        [2.91, 3.19, 1.25],
        [5.2, 5.87, 1.49],
      ],
    ],
    radii,
    glass,
  );
  group.add(left.mesh, right.mesh);
  const shape = new T.Shape();
  shape.moveTo(0, 0);
  shape.quadraticCurveTo(-0.066, 0.17, -0.035, 0.53);
  shape.quadraticCurveTo(0.16, 0.66, 0.34, 0.46);
  shape.quadraticCurveTo(0.19, 0.1, 0, 0);
  const pick = new T.Mesh(new T.ExtrudeGeometry(shape, { depth: 0.022, bevelThickness: 0.009, bevelSize: 0.008, bevelSegments: 2 }), ivory);
  pick.position.set(-0.1, -0.25, 0.5);
  pick.scale.set(1.34, 1.43, 1);
  pick.rotation.x = 0.51;
  pick.raycast = () => {};
  right.mesh.add(pick);
  left.mesh.position.set(-6.1, 3.42, 0);
  let contact = 3.49;
  const delta = leftPaths.slice(0, 4).map(() => new T.Vector3());
  const previous = delta.map(() => new T.Vector3());
  let lastT = 0;
  return (t: number, frets: number[], levels: Record<string, number>, pluck: number, last: number) => {
    const active = frets
      .map((f, s) => ({ s, f }))
      .filter(({ s, f }) => f > 0 && levels["string" + s] > 0.003)
      .sort((a, b) => a.f - b.f);
    const speed = 1 - Math.exp(-Math.min(0.1, t - lastT) * 21);
    lastT = t;
    const anchor = active.find((note) => note.s === last) ?? active[0];
    // Keep a chord in one position while the right hand strums across it.
    const base = anchor ? active.find((note) => fretX(anchor.f) - fretX(note.f) < 1.06) : undefined;
    const target = base ? Math.max(-9.7, fretX(base.f) + 0.17) : -6.1;
    left.mesh.position.x += (target - left.mesh.position.x) * speed;
    const busy = new Set<number>();
    const goals = delta.map(() => new T.Vector3());
    if (anchor)
      for (const { s, f } of [anchor, ...active.filter((a) => a !== anchor)]) {
        const x = fretX(f) - 0.085 - target;
        let finger = -1,
          best = 0.46;
        for (let i = 0; i < 4; i++) {
          const distance = Math.abs(leftPaths[i][0][0] - x);
          if (distance < best && !busy.has(i)) {
            finger = i;
            best = distance;
          }
        }
        if (finger < 0) continue;
        busy.add(finger);
        const [u, v, w] = leftPaths[finger][0];
        goals[finger].set(x - u, 0.375 - s * 0.151 - v, 0.615 - w);
      }
    delta.forEach((d, i) => d.lerp(goals[i], speed));
    if (delta.some((d, i) => d.distanceToSquared(previous[i]) > 1e-6)) {
      previous.forEach((p, i) => p.copy(delta[i]));
      left.bend(delta);
    }
    const amp = levels["string" + last] ?? 0;
    contact += (3.795 - last * 0.151 - contact) * speed;
    right.mesh.position.set(T.MathUtils.lerp(-1.33, 0.8, pluck), contact + 0.25 + Math.sin(t * 23) * Math.min(0.1, amp * 0.28), 0);
    right.mesh.rotation.z = amp * 0.055 * Math.cos(t * 23);
  };
}
