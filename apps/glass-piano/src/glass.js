// One watertight skin per hand. Blend the volumes of the palm, bent fingers
// and forearm in a scalar field and extract the surface once at startup.
export function buildHand(T, side) {
  const step = 0.105,
    nx = 69,
    ny = 46,
    nz = 148,
    S = nx * ny;
  const data = new Float32Array(S * nz).fill(20),
    base = [-3.57, -1.47, -1.05];
  const fingers = [
    [-2.28, 1.23],
    [-1.02, 0.07],
    [-0.09, -0.19],
    [0.82, 0.04],
    [1.73, 0.52],
  ];
  function field(lo, hi, fn, k) {
    const a = lo.map((v, i) => Math.max(0, Math.floor((v - base[i]) / step))),
      b = hi.map((v, i) => Math.min([nx, ny, nz][i], Math.ceil((v - base[i]) / step)));
    for (let z = a[2]; z < b[2]; z++)
      for (let y = a[1]; y < b[1]; y++)
        for (let x = a[0]; x < b[0]; x++) {
          const i = x + nx * y + S * z,
            d = fn(base[0] + x * step, base[1] + y * step, base[2] + z * step);
          data[i] = Math.min(data[i], d) - Math.max(0, k - Math.abs(d - data[i])) ** 2 / (4 * k);
        }
  }
  function link(A, B, r, R, k = 0.18) {
    let m = Math.max(r, R) + k + 0.2;
    const [x, y, z] = A,
      [u, v, w] = B.map((a, i) => a - A[i]),
      l = u * u + v * v + w * w;
    field(
      A.map((a, i) => Math.min(a, B[i]) - m),
      A.map((a, i) => Math.max(a, B[i]) + m),
      (a, b, c) => {
        a -= x;
        b -= y;
        c -= z;
        const f = Math.min(1, Math.max(0, (a * u + b * v + c * w) / l));
        return Math.sqrt((a - u * f) ** 2 + (b - v * f) ** 2 + (c - w * f) ** 2) - r - (R - r) * f;
      },
      k,
    );
  }
  function palm(x, y, z, a, b, c) {
    field([-3, -1, 1], [3, 3, 8], (u, v, w) => (Math.sqrt(((u - x) / a) ** 2 + ((v - y) / b) ** 2 + ((w - z) / c) ** 2) - 1) * b, 0.29);
  }
  palm(0, 1.22, 4.13, 1.63, 0.54, 1.99);
  palm(-0.58, 1.02, 4.52, 0.98, 0.6, 1.52);
  link([0, 1.09, 5.15], [0.12, 0.87, 6.8], 0.83, 0.76, 0.45);
  link([0.12, 0.87, 6.5], [1.05, 0.26, 13], 0.77, 1.22, 0.31);
  fingers.forEach(([x, z], i) => {
    const r = [0.39, 0.338, 0.35, 0.332, 0.29][i];
    const points =
      i === 0
        ? [
            [x, 0.405, z],
            [-2.04, 0.55, 2.05],
            [-1.49, 0.76, 2.94],
            [-0.72, 1, 4.45],
          ]
        : [
            [x, r + 0.01, z],
            [x * 0.997, 0.96, z + 0.34],
            [x * 0.94, 1.48, z + 1.21],
            [x * 0.79, 1.39, 2.94],
            [x * 0.61, 1.25, 4.17],
          ];
    for (let j = 1; j < points.length; j++)
      link(points[j - 1], points[j], r * (j === 1 ? 0.93 : 1), r * (j === points.length - 1 ? 1.25 : 1), j === points.length - 1 ? 0.32 : 0.14);
  });
  const vertices = [],
    faces = [],
    ids = new Int32Array(data.length).fill(-1),
    strides = [1, nx, S];
  for (let z = 0; z < nz - 1; z++)
    for (let y = 0; y < ny - 1; y++)
      for (let x = 0; x < nx - 1; x++) {
        let p = x + y * nx + z * S,
          inside = data[p] < 0;
        if ([1, nx, nx + 1, S, S + 1, S + nx, S + nx + 1].every((d) => data[p + d] < 0 === inside)) continue;
        let sum = [0, 0, 0],
          n = 0;
        for (let j = 0; j < 3; j++)
          for (let a = 0; a < 2; a++)
            for (let b = 0; b < 2; b++) {
              let k = (j + 1) % 3,
                l = (j + 2) % 3,
                i = p + a * strides[k] + b * strides[l],
                v = data[i],
                w = data[i + strides[j]];
              if (v < 0 === w < 0) continue;
              sum[j] += v / (v - w);
              sum[k] += a;
              sum[l] += b;
              n++;
            }
        ids[p] = vertices.length / 3;
        vertices.push(...[x, y, z].map((v, i) => base[i] + (v + sum[i] / n) * step));
        for (let j = 0; j < 3; j++) {
          if (data[p + strides[j]] < 0 === inside) continue;
          const u = strides[(j + 1) % 3],
            v = strides[(j + 2) % 3],
            a = ids[p],
            b = ids[p - u],
            d = ids[p - v],
            e = ids[p - u - v];
          if (Math.min(a, b, d, e) < 0) continue;
          if (inside === (side === 1)) faces.push(a, b, e, a, e, d);
          else faces.push(a, e, b, a, d, e);
        }
      }
  const geo = new T.BufferGeometry(),
    pos = new T.Float32BufferAttribute(vertices, 3);
  geo.setAttribute("position", pos);
  geo.setIndex(faces);
  const weight = vertices.map((_, i) => {
    if (i % 3) return null;
    const x = vertices[i],
      z = vertices[i + 2];
    let j = 0,
      best = 100;
    fingers.forEach(([u, v], k) => {
      const d = Math.abs(x - u) + Math.max(0, v - z) * 0.65;
      if (d < best) {
        best = d;
        j = k;
      }
    });
    const q = Math.min(1, Math.max(0, (z - fingers[j][1] - 0.22) / (j ? 2.72 : 2.1)));
    const tip = 1 - q * q * (3 - 2 * q);
    return [j, tip, Math.min(1, Math.max(0, (z - 2) / 3))];
  });
  function deform(offsets, lift) {
    const a = pos.array;
    for (let i = 0; i < a.length; i += 3) {
      const [j, w, h] = weight[i],
        d = offsets[j];
      a[i] = side * vertices[i] + d.x * w;
      a[i + 1] = vertices[i + 1] + d.y * w + h * lift;
      a[i + 2] = vertices[i + 2] + d.z * w;
    }
    pos.needsUpdate = true;
    geo.computeVertexNormals();
  }
  return { geo, deform, fingers };
}
export function glassMaterial(T, texture, side) {
  return new T.ShaderMaterial({
    uniforms: { plate: { value: texture }, tint: { value: new T.Vector3(...(side === 1 ? [0.52, 0.77, 1] : [1, 0.75, 0.52])) } },
    vertexShader: `
   varying vec3 N; varying vec4 clip;
   void main(){N=normalize(normalMatrix*normal);clip=projectionMatrix*modelViewMatrix*vec4(position,1.);gl_Position=clip;}`,
    fragmentShader: `
   varying vec3 N; varying vec4 clip;uniform sampler2D plate;uniform vec3 tint;
   void main(){
    vec3 n=normalize(N); vec3 r=reflect(vec3(0.,0.,-1.),n);
    vec2 uv=clip.xy/clip.w*.5+.5;
    float edge=pow(1.-abs(n.z),2.);
    vec3 col=texture2D(plate,uv-n.xy*(.017+.035*edge)).rgb;
    col=col*.46+tint*(.065+.11*max(n.y,0.)) + vec3(.028,.058,.114);
    float panel=smoothstep(.82,.87,r.y)+.54*smoothstep(.82,.98,-r.x);
    float strip=exp(-abs(r.x+.47*r.y-.43)*46.)+.7*exp(-abs(r.x+.47*r.y-.54)*96.);
    col+=tint*(.16*panel+.49*strip+.74*edge)+1.3*pow(max(dot(r,normalize(vec3(-.6,.52,.48))),0.),52.);
    col+=vec3(.33,.56,1.)*pow(max(r.x,0.),9.);
    gl_FragColor=vec4(col,1.);
    #include <colorspace_fragment>
   }`,
  });
}
