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
uniform float kind,tick,head,radius,span;
uniform vec2 pixels;
uniform sampler2D inside;
vec3 studio(vec3 r){
 float a=r.y+.021*sin(r.x*3.+P.x/radius);
 float w=.74+.26*cos(P.x/radius*.8);
 vec3 c=vec3(.033,.045,.072)+vec3(.14,.17,.19)*max(a,0.);
 c+=vec3(1.,.98,.91)*smoothstep(.936,.984,a)*w*1.48;
 c+=vec3(.81,.92,1.)*(1.7*exp(-pow(abs((a-.78)/.034),2.))+.9*exp(-pow(abs((a+.955)/.028),2.)));
 c+=vec3(.36,.55,.73)*exp(-pow(abs((a+.51)/.19),2.));
 c+=vec3(.71,.78,.82)*smoothstep(.8,1.,abs(r.x));
 return c;
}
float bell(float x,float w){return exp(-x*x/(w*w));}
`;
function pixelMaterials(shader) {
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
  return { glass, fluid, surface, metal, black };
}

function glassMaterials(shader) {
  const glass = shader(
    `
    vec2 uv=gl_FragCoord.xy/pixels;
    vec3 ray=refract(-V,n,.716);
    vec2 offset=(ray.xy+V.xy)*radius/pixels*.34;
    vec3 c=texture2D(inside,uv+offset).rgb;
    c.r=texture2D(inside,uv+offset*1.035).r;
    c.b=texture2D(inside,uv+offset*.96).b;
    float edge=pow(1.-facing,2.15);
    vec3 light=studio(refl);
    float wall=bell(facing-.41,.036);
    float glint=bell(facing-.2,.042);
    float d=(U.x-head)*span;
    float line=bell(d,1.12);
    vec3 halo=bell(d,14.)*dye*.35;
    c=c*(.99-edge*.61)+vec3(.035,.06,.077)+light*(.14+.68*edge);
    c+=edge*vec3(.34,.54,.71)+wall*(.26+.32*light)+glint*.56;
    c+=.19*bell(n.y+.74,.035)*dye+line*vec3(1.2)+halo;
    gl_FragColor=vec4(c,1.);`,
    true,
  );
  glass.side = T.FrontSide;
  const fluid = shader(`
   float h=U.y;
   float x=U.x*span/radius;
   float phase=x-tick*.86;
   float drift=sin(phase*2.1+.6*sin(phase*3.4)+h*2.);
   float thread=sin(phase*5.1+drift*2.+h*5.);
   float caustic=bell(h-.8-.046*drift-.012*thread,.052);
   float rim=bell(h,.025);
   vec3 base=pow(dye,vec3(1.7));
   float depth=sqrt(max(.0,1.-(h-.22)*(h-.22)));
   vec3 transmittance=exp(-depth*3.8*(1.02-base));
   vec3 c=vec3(.005,.018,.031)+transmittance*(.16+.38*h+.14*drift*.25);
   c+=dye*(.07+.2*exp(-h*11.)+.14*bell(h-.62,.3));
   c+=dye*(.08+.22*caustic)*(.7+.3*thread);
   c+=studio(refl)*(.054+.13*pow(1.-facing,2.));
   c+=vec3(.75,.95,1.)*bell(h-.83-.04*drift-.012*thread,.012)*(.25+.21*drift);
   if(kind==2.)c=studio(normalize(refl+.08*vec3(thread,drift,.0)))*.97+vec3(.11,.13,.16);
   if(kind==3.)c+=vec3(1.,.27,.01)*(.3+.31*thread)*(.45+.45*drift);
   if(kind==4.)c+=dye*bell(h-.52+.19*drift,.08)*.52;
   c+=rim*(dye*.37+.37);
   float d=(U.x-center)*span/radius;
   vec2 q=vec2(.5+d/1.41,(h-.12)/.52);
   if(q.x>0.&&q.x<1.&&q.y>0.&&q.y<1.){
    vec4 ink=texture2D(sprite,q);
    c=mix(c,ink.rgb,ink.a);
   }
   gl_FragColor=vec4(c,1.);`);
  const surface = shader(`
   float u=U.x*span/radius;
   float z=U.y;
   float wave=sin(u*5.4-tick*1.8+z*4.);
   vec3 normal=normalize(cross(dFdx(P),dFdy(P)));
   if(normal.y<0.)normal=-normal;
   normal=normalize(normal+vec3(.035*wave,0.,.018*sin(8.*u+wave+z*9.-tick)));
   float fresnel=.025+.975*pow(1.-abs(dot(normal,V)),4.);
   vec3 reflected=studio(reflect(-V,normal));
   vec3 c=mix(dye*.43+.06,reflected,.24+.62*fresnel);
   c+=dye*(.13+.15*wave*.3)+.38*bell(z-.95,.025)+.27*bell(z-.08,.034);
   if(kind==2.)c=reflected+.19;
   gl_FragColor=vec4(c,1.);`);
  const metal = shader(`
    float brush=fract(sin(dot(floor(P.xy*vec2(4.,.12)),vec2(27.36,45.91)))*37862.);
    vec3 c=studio(refl)*(.77+.09*brush)+vec3(.086,.094,.103)+.036*brush;
    c+=dye*.19*pow(1.-facing,3.);
    gl_FragColor=vec4(c,1.);`);
  const black = shader("gl_FragColor=vec4(.018+studio(refl)*.13,1.);");
  return { glass, fluid, surface, metal, black };
}
export function stage(canvas) {
  const renderer = new T.WebGLRenderer({ canvas, alpha: true, antialias: true });
  const animate = spirit();
  const scenes = new Map();
  let active;
  return {
    resize(w, h, d, style) {
      const pixel = style === "pixel";
      if (!scenes.has(pixel)) scenes.set(pixel, createScene(canvas, renderer, animate, pixel));
      active = scenes.get(pixel);
      active.resize(w, h, d);
    },
    draw(state) {
      active.draw(state);
    },
  };
}
function createScene(canvas, renderer, animate, pixel) {
  const scene = new T.Scene(),
    camera = new T.PerspectiveCamera(33, 1, 1, 12000);
  const uniforms = { dye: { value: new T.Vector3() }, head: { value: 0 }, tick: { value: 0 }, radius: { value: 1 }, span: { value: 1 } };
  const texture = new T.CanvasTexture(document.createElement("canvas"));
  texture.magFilter = texture.minFilter = pixel ? T.NearestFilter : T.LinearFilter;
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
  const inside = new T.WebGLRenderTarget(1, 1);
  uniforms.inside = { value: inside.texture };
  uniforms.pixels = { value: new T.Vector2() };
  const { glass, fluid, surface, metal, black } = pixel ? pixelMaterials(shader) : glassMaterials(shader);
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
    top = strip(640, pixel ? 8 : 18, surface);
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
    if (pixel) ring(0.5, 0.51, 1.19, metal);
    else {
      for (let j = 0; j < 13; j++) ring(0.255 + j * 0.041, 0.033, 1.19, metal);
      ring(-0.17, 0.018, 1.049, metal);
      ring(1.34, 0.065, 0.86, black);
    }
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
  uniforms.kind = { value: 0 };
  let previousWave,
    smooth,
    lastTime = 0,
    current = 0;
  const dots = new T.BufferGeometry(),
    bubble = new T.BufferAttribute(new Float32Array(165 * 3), 3);
  dots.setAttribute("position", bubble);
  const bubbles = pixel
    ? new T.Points(dots, new T.PointsMaterial({ color: 0xe1faff, size: 1.2, transparent: true, opacity: 0.68, sizeAttenuation: false }))
    : new T.Points(
        dots,
        new T.ShaderMaterial({
          uniforms,
          transparent: true,
          depthWrite: false,
          vertexShader: `
     uniform float radius;
     varying float opacity;
     void main(){
       float seed=fract(float(gl_VertexID)*.41421356);
       gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);
       gl_PointSize=max(2.,radius*(.037+.129*pow(seed,5.)));
       opacity=.53+.44*seed;
     }`,
          fragmentShader: `
    varying float opacity;
    uniform vec3 dye;
    void main(){
     vec2 p=2.*gl_PointCoord-1.;
     float r=length(p);
     if(r>.98)discard;
     float reflected=smoothstep(.68,.96,r)*.66;
     float light=exp(-22.*dot(p+vec2(.29,.45),p+vec2(.29,.45)));
     vec3 c=mix(vec3(.01,.04,.06),dye*.65+.28,reflected+max(0.,p.y)*.42)+light;
     gl_FragColor=vec4(c,(.22+reflected+light)*opacity);
    }`,
        }),
      );

  bubbles.frustumCulled = false;
  bubbles.renderOrder = 2;
  scene.add(bubbles);
  return {
    resize(w, h, d) {
      renderer.setPixelRatio(pixel ? (w < 600 ? 0.62 : 0.34) : Math.min(d, 1.6));
      renderer.setSize(w, h, false);
      renderer.getDrawingBufferSize(uniforms.pixels.value);
      if (!pixel) inside.setSize(canvas.width, canvas.height);
      z = Math.max(w * 1.12, h * (w < 620 ? 4.4 : 1.95));
      camera.aspect = w / h;
      camera.fov = (Math.atan(h / (2 * z)) * 360) / Math.PI;
      camera.updateProjectionMatrix();
    },
    draw({ t, p, W, D, R, m, power, wave, y, water, mix, hand, id, playing, rate, slide, style }) {
      const pure = style === "pure";
      const rgb = parseInt(m[1].slice(1), 16);
      uniforms.dye.value.set(rgb >> 16, (rgb >> 8) & 255, rgb & 255).divideScalar(255);
      uniforms.tick.value = t * m[5];
      uniforms.radius.value = R;
      uniforms.span.value = D;
      uniforms.head.value = p;
      uniforms.kind.value = id;
      if (!pixel && wave !== previousWave) {
        previousWave = wave;
        // Average the true envelope over a short span to keep the surface continuous.
        smooth = wave.map((_, i) => {
          let sum = 0;
          for (let j = -40; j <= 40; j++) sum += wave[Math.max(0, Math.min(i + j, wave.length - 1))] * (41 - Math.abs(j));
          return sum / 1681;
        });
      }
      dx += (tx - dx) * 0.08;
      dy += (ty - dy) * 0.08;
      camera.position.set(z * dx, z * (W < 620 ? 0.042 : 0.128 - dy), z);
      camera.lookAt(0, 0, 0);
      for (let i = 0; i < 2; i++) {
        ends[i].position.x = (i - 0.5) * D;
        ends[i].scale.setScalar(R);
      }
      const a = animate(t, id, hand, y, mix, D, R, power, playing, rate, pixel),
        dt = Math.min(0.08, t - lastTime);
      lastTime = t;
      current += (a.flow - current) * (1 - Math.exp(-dt * [8, 2.6, 12, 3.5, 10][id]));
      const flow = pixel ? a.flow : current;
      uniforms.tick.value = flow;
      uniforms.center.value = pure ? -2 : a.x;
      if (a.changed) {
        texture.image = a.face;
        texture.needsUpdate = true;
        canvas.dataset.mood = a.mood;
      }
      function sample(u) {
        let h = mix(y, u);
        const slope = (mix(y, u + 0.012) - mix(y, u - 0.012)) / (0.024 * D);
        const near = pure ? 0 : Math.exp(-((((u - a.x) * D) / (R * 1.38)) ** 4));
        h += (mix(y, a.x) - h) * near * 0.68;
        const r = R / Math.pow(1 + slope * slope, 0.085);
        let raw;
        if (pixel) {
          const b = Math.floor(((((u - slide) % 1) + 1) % 1) * (wave.length - 1));
          let w = 0;
          for (let j = -4; j <= 4; j++) w += ((wave[b + j] || 0) * (5 - Math.abs(j))) / 25;
          raw = Math.min(
            0.81,
            Math.max(
              -0.81,
              -0.39 +
                w * (0.87 + power * 0.42) +
                0.14 * Math.sin(u * 18 - flow * 2.4) +
                0.055 * Math.sin(u * 35 + flow * 2.7) -
                Math.tanh((mix(water, u) - h * 0.35) / R) * 0.43,
            ),
          );
        } else {
          const pos = ((((u - slide) % 1) + 1) % 1) * Math.max(0, wave.length - 1);
          const idx = Math.floor(pos),
            f = pos - idx;
          const w = (smooth[idx] || 0) * (1 - f) + (smooth[idx + 1] || 0) * f;
          raw = Math.min(
            0.81,
            Math.max(
              -0.81,
              -0.34 +
                w * (0.81 + power * 0.26) +
                0.115 * Math.sin(u * 17 - flow * 2.4) +
                (0.043 + power * 0.066) * Math.sin(u * 35 + flow * 2.7) -
                Math.tanh((mix(water, u) - h * 0.31) / R) * 0.43,
            ),
          );
        }
        const dist = (Math.abs(u - a.x) * D) / R;
        const level = pure ? raw : raw + (a.arc - 0.18 * dist * dist - raw) * Math.exp(-((dist / 1.24) ** 6));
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
              const back = pixel ? -0.16 + 0.08 * Math.sin(u * 24 - flow * 2) + 0.18 * level : level * 0.83 + 0.044 * Math.sin(u * 23 - flow * 2);
              const f = pixel
                ? level + (back - level) * (1 - v) ** 1.6
                : level +
                  (back - level) * (1 - v) -
                  0.054 * (1 - Math.pow(2 * v - 1, 6)) +
                  0.022 * Math.sin(v * 6 + u * 45 - flow * 2) * Math.sin(v * Math.PI);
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
        if (pixel) {
          const l = -0.79 + ((((i * 0.387 + flow * (0.048 + 0.008 * (i % 7))) % 1) + 1) % 1) * (0.79 + level);
          bubble.setXYZ(i, x, l * r - h, Math.abs(u - a.x) * D < R ? -R : r * Math.sqrt(0.78 - l * l));
          continue;
        }
        const rise = (i * 0.75487766 + t * (0.11 + 0.021 * (i % 7)) * m[5]) % 1;
        const l = -0.78 + rise * (0.71 + level);
        bubble.setXYZ(i, x, l * r - h, id === 2 || (!pure && Math.abs(u - a.x) * D < R) ? -R : r * Math.sqrt(0.78 - l * l));
      }
      bubble.needsUpdate = true;
      if (!pixel) {
        shell.obj.visible = false;
        renderer.setRenderTarget(inside);
        renderer.render(scene, camera);
        renderer.setRenderTarget(null);
        shell.obj.visible = true;
      }
      renderer.render(scene, camera);
    },
  };
}
