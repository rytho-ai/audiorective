import { spirit } from "./spirit.js";
import * as T from "three";
const vertex = `
varying vec3 P,N;
varying vec2 U;
void main(){
 U=uv;
 P=(modelMatrix*vec4(position,1.)).xyz;
 N=normalize(mat3(modelMatrix)*normal);
 gl_Position=projectionMatrix*viewMatrix*vec4(P,1.);
}`;
const common = `
varying vec3 P,N;
varying vec2 U;
uniform vec3 dye;
uniform sampler2D sprite;uniform float center;
uniform float tick,head,radius,span;
float bell(float x,float w){return exp(-x*x/(w*w));}
`;
export function stage(canvas) {
  const renderer = new T.WebGLRenderer({ canvas, alpha: true, antialias: false });
  const scene = new T.Scene(),
    camera = new T.PerspectiveCamera(33, 1, 1, 12000);
  const uniforms = { dye: { value: new T.Vector3() }, head: { value: 0 }, tick: { value: 0 }, radius: { value: 1 }, span: { value: 1 } };
  const animate = spirit();
  const texture = new T.CanvasTexture(document.createElement("canvas"));
  texture.magFilter = texture.minFilter = T.NearestFilter;
  texture.generateMipmaps = false;
  texture.flipY = false;
  Object.assign(uniforms, { sprite: { value: texture }, center: { value: 0.5 } });
  function shader(code, transparent = false) {
    return new T.ShaderMaterial({
      uniforms,
      vertexShader: vertex,
      fragmentShader:
        common +
        `
 void main(){
 vec3 V=normalize(cameraPosition-P),n=normalize(N),refl=reflect(-V,n);
 float facing=abs(dot(n,V));
 ` +
        code +
        "}",
      transparent,
      depthWrite: !transparent,
      side: T.DoubleSide,
      forceSinglePass: true,
    });
  }
  const glass = shader(
    `
 vec3 c=vec3(.64,.77,1.);float a=.16;
 if(n.y>.56){c=vec3(.85,.88,1.);a=.46;}
 if(n.y>.68 && n.y<.77 && sin(P.x/radius*1.5)>-.75){c=vec3(1.);a=.95;}
 if(facing<.48){c=vec3(.84,.83,1.);a=.9;}
 if(facing<.29){c=vec3(.14,.09,.31);a=1.;}
 if((abs((U.x-center)*span)>radius||abs(n.y)>.62)&&abs((U.x-head)*span)<max(2.,radius*.04)){c=vec3(1.,1.,.9);a=1.;}
 gl_FragColor=vec4(c,a);`,
    true,
  );
  glass.side = T.FrontSide;
  const fluid = shader(`
 float h=U.y;
 vec3 c=dye;
 if(h>.32)c=mix(c,vec3(.34,.13,.72),.24);
 if(h>.63)c=mix(c,vec3(.19,.06,.56),.32);
 if(h>.83)c=mix(c,vec3(.2,.1,.5),.32);
 if(h<.1)c=mix(dye,vec3(1.),.8);
 float dx=(U.x-center)*span/radius;
 float current=U.x*14.-tick*1.6;
 float band=h+.059*sin(current*1.6)+.038*sin(current*3.4+tick);
 float glint=fract(current*.48+sin(current*.8)*.08);
 if(abs(dx)>1.&&((abs(band-.29)<.038 && glint<.54)||(abs(band-.54)<.028 && fract(glint+.29)<.27))) c=mix(c,vec3(1.),.44);
 vec2 q=vec2(.5+dx/1.88,(h-.11)/.63);
 if(q.x>0.&&q.x<1.&&q.y>0.&&q.y<1.){
  vec4 ink=texture2D(sprite,q);
  c=mix(c,ink.rgb,ink.a);
 }
 gl_FragColor=vec4(c,1.);`);
  const surface = shader(`
 gl_FragColor=vec4(mix(dye,vec3(1.),U.y>.6?.6:.32),1.);`);
  const metal = shader(`
 vec3 c=vec3(.96,.52,.72);
 if(n.y>.4)c=vec3(1.,.73,.8);
 if(n.y>.68)c=vec3(1.,.93,.79);
 if(n.y<-.22)c=vec3(.76,.35,.65);
 if(n.y<-.67)c=vec3(.47,.23,.57);
 if(facing<.32)c=vec3(.16,.09,.32);
 gl_FragColor=vec4(c,1.);`);
  const black = shader("gl_FragColor=vec4(n.y>.5?vec3(.44,.34,.69):vec3(.19,.12,.36),1.);");
  const led = shader("gl_FragColor=vec4(dye*1.18+.22,1.);");
  const shadow = shader(
    `
 float d=abs(U.y-.5)*2.;
 gl_FragColor=vec4(.005,.009,.018,.28*bell(d,.38)*smoothstep(.0,.13,min(U.x,1.-U.x)));`,
    true,
  );
  const glow = shader(
    `
 float d=abs(U.y-.5)*2.;
 gl_FragColor=vec4(dye,.12*bell(d,.45)*smoothstep(0.,.12,min(U.x,1.-U.x)));`,
    true,
  );
  function mesh(geo, mat, parent = scene) {
    const obj = new T.Mesh(geo, mat);
    parent.add(obj);
    obj.frustumCulled = false;
    return obj;
  }
  function strip(cols, rows, mat) {
    const geo = new T.PlaneGeometry(1, 1, cols, rows);
    const obj = mesh(geo, mat),
      { position, normal, uv } = geo.attributes;
    position.setUsage(T.DynamicDrawUsage);
    normal.setUsage(T.DynamicDrawUsage);
    return { obj, cols, rows, position, normal, uv };
  }
  const shell = strip(192, 48, glass),
    body = strip(640, 16, fluid),
    top = strip(640, 8, surface);
  const shade = strip(96, 1, shadow),
    aura = strip(96, 1, glow);
  shade.obj.renderOrder = -3;
  aura.obj.renderOrder = -2;
  shell.obj.renderOrder = 4;
  const ends = [];
  for (const sign of [-1, 1]) {
    const group = new T.Group();
    scene.add(group);
    ends.push(group);
    if (sign < 0) group.rotation.y = Math.PI;
    function ring(x, w, r, mat) {
      const obj = mesh(new T.CylinderGeometry(r, r, w, 80), mat, group);
      obj.rotation.z = Math.PI / 2;
      obj.position.x = x;
      return obj;
    }
    ring(1.9, 3.7, 0.8, black);
    ring(0.68, 1.22, 1.04, metal);
    ring(0.5, 0.63, 1.175, black);
    ring(0.01, 0.24, 1.12, metal);
    ring(-0.125, 0.05, 1.06, black);
    ring(0.15, 0.049, 1.13, led);
    ring(0.87, 0.11, 1.2, metal);
    ring(0.98, 0.085, 1.1, black);
    ring(1.15, 0.18, 1.12, metal);
    ring(1.57, 0.12, 0.84, metal);
    ring(0.5, 0.51, 1.19, metal);
  }
  let z,
    dx = 0,
    dy = 0,
    tx = 0,
    ty = 0;
  canvas.addEventListener("pointermove", (e) => {
    const b = canvas.getBoundingClientRect();
    tx = (e.clientX / b.width - 0.5) * 0.115;
    ty = ((e.clientY - b.top) / b.height - 0.5) * 0.15;
  });
  canvas.addEventListener("pointerleave", () => {
    tx = ty = 0;
  });
  const dots = new T.BufferGeometry(),
    bubble = new T.BufferAttribute(new Float32Array(165 * 3), 3);
  dots.setAttribute("position", bubble);
  const bubbles = new T.Points(dots, new T.PointsMaterial({ color: 0xe1faff, size: 1.2, transparent: true, opacity: 0.68, sizeAttenuation: false }));
  bubbles.frustumCulled = false;
  bubbles.renderOrder = 2;
  scene.add(bubbles);
  return {
    resize(w, h) {
      renderer.setPixelRatio(w < 600 ? 0.62 : 0.34);
      renderer.setSize(w, h, false);
      z = Math.max(w * 1.12, h * (w < 620 ? 4.4 : 1.95));
      camera.aspect = w / h;
      camera.fov = (Math.atan(h / (2 * z)) * 360) / Math.PI;
      camera.updateProjectionMatrix();
    },
    draw({ t, p, W, D, R, m, power, wave, y, water, mix, hand, id, playing, rate, slide, loss }) {
      const rgb = parseInt(m[1].slice(1), 16);
      uniforms.dye.value.set(rgb >> 16, (rgb >> 8) & 255, rgb & 255).divideScalar(255);
      uniforms.tick.value = t * m[5];
      uniforms.radius.value = R;
      uniforms.span.value = D;
      uniforms.head.value = p;
      dx += (tx - dx) * 0.08;
      dy += (ty - dy) * 0.08;
      camera.position.set(z * dx, z * (W < 620 ? 0.042 : 0.128 - dy), z);
      camera.lookAt(0, 0, 0);
      for (let i = 0; i < 2; i++) {
        ends[i].position.x = (i - 0.5) * D;
        ends[i].scale.setScalar(R);
      }
      const a = animate(t, id, hand, y, mix, D, R, power, playing, rate),
        flow = a.flow;
      uniforms.tick.value = flow;
      uniforms.center.value = a.x;
      if (a.changed) {
        texture.image = a.face;
        texture.needsUpdate = true;
        canvas.dataset.mood = a.mood;
      }
      function sample(u) {
        let h = mix(y, u);
        const slope = (mix(y, u + 0.012) - mix(y, u - 0.012)) / (0.024 * D);
        const near = Math.exp(-((((u - a.x) * D) / (R * 1.38)) ** 4));
        h += (mix(y, a.x) - h) * near * 0.68;
        const r = R / Math.pow(1 + slope * slope, 0.085);
        const b = Math.floor(((((u - slide) % 1) + 1) % 1) * (wave.length - 1));
        let w = 0;
        for (let j = -4; j <= 4; j++) w += ((wave[b + j] || 0) * (5 - Math.abs(j))) / 25;
        const raw = Math.min(
          0.81,
          Math.max(
            -0.81,
            -0.39 -
              loss +
              w * (0.87 + power * 0.42) +
              0.14 * Math.sin(u * 18 - flow * 2.4) +
              0.055 * Math.sin(u * 35 + flow * 2.7) -
              Math.tanh((mix(water, u) - h * 0.35) / R) * 0.43,
          ),
        );
        const dist = (Math.abs(u - a.x) * D) / R;
        const level = raw + (a.arc - 0.18 * dist * dist - raw) * Math.exp(-((dist / 1.24) ** 6));
        return { x: D * (u - 0.5), h, r, level, slope };
      }
      for (const s of [shell, body, top, shade, aura]) {
        for (let i = 0; i <= s.cols; i++) {
          const u = i / s.cols,
            { x, h, r, level, slope } = sample(u);
          const angle = Math.acos(level / 0.87);
          for (let j = 0; j <= s.rows; j++) {
            const v = j / s.rows,
              k = i + j * (s.cols + 1);
            let height, depth;
            if (s === shell || s === body) {
              const a = s === shell ? Math.PI * 2 * v : angle + v * (Math.PI - angle);
              const rad = s === shell ? r : r * 0.87;
              height = rad * Math.cos(a);
              depth = rad * Math.sin(a);
              s.normal.setXYZ(k, slope * 0.38 * Math.cos(a), Math.cos(a), Math.sin(a));
            } else if (s === top) {
              const back = -0.16 + 0.08 * Math.sin(u * 24 - flow * 2) + 0.18 * level;
              const f = level + (back - level) * (1 - v) ** 1.6;
              height = r * f;
              depth = r * Math.sqrt(0.87 ** 2 - f * f) * (2 * v - 1);
              s.normal.setXYZ(k, slope, 1, 0);
            } else {
              height = (0.5 - v) * R * 6 - (s === shade ? R * 1.48 : 0);
              depth = -R * 1.4;
            }
            s.position.setXYZ(k, x, height - h, depth);
            s.uv.setXY(k, u, v);
          }
        }
        s.position.needsUpdate = s.normal.needsUpdate = true;
        s.uv.needsUpdate = true;
      }
      for (let i = 0; i < bubble.count; i++) {
        const u = (((i * 0.618 + flow * (0.053 + 0.009 * (i % 5))) % 1) + 1) % 1,
          { x, h, r, level } = sample(u);
        const l = -0.79 + ((((i * 0.387 + flow * (0.048 + 0.008 * (i % 7))) % 1) + 1) % 1) * (0.79 + level);
        bubble.setXYZ(i, x, l * r - h, Math.abs(u - a.x) * D < R ? -R : r * Math.sqrt(0.78 - l * l));
      }
      bubble.needsUpdate = true;
      renderer.render(scene, camera);
    },
  };
}
