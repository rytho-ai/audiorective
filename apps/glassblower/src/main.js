import {
  mount,
  ac,
  session,
  random,
  play,
  button,
  $,
  slide,
  seq,
  bg,
  glow,
  line,
  exp,
  sin,
  round,
  oval,
  rect,
  grad,
  txt,
  dot,
  info,
  tone,
  PI,
  floor,
  max,
  T,
  cos,
  clamp,
  min,
  time,
  abs,
  c,
  playing,
  loop,
} from "./stage.js";
import { studio } from "./studio.js";
import { workshopTools, engraving } from "./paper.js";
mount({
  tip: "Hold to blow, then pinch the hot glass. Choose Cool to set its shape.",
  make() {
    let heat = 1,
      targetHeat = 1,
      size = 0.32,
      blowing = false,
      turn = 0.7,
      rot = 0,
      freq = 420,
      hue = 0;
    let broken = false,
      grip = null,
      breakGlass,
      restore,
      trigger,
      ready = false;
    let pinch = 0,
      bulge = 0,
      reshape;
    const voices = [
      {
        name: "Crystal",
        pitch: 1,
        life: 4.4,
        modes: [
          [1, 0.14],
          [1.004, 0.07],
          [2.71, 0.078],
          [4.14, 0.049],
          [6.3, 0.026],
        ],
      },
      {
        name: "Chime",
        pitch: 1.5,
        life: 1.55,
        modes: [
          [1, 0.12],
          [1.51, 0.089],
          [2.04, 0.072],
          [3.54, 0.05],
          [5.06, 0.045],
        ],
      },
      {
        name: "Bottle",
        pitch: 0.5,
        life: 0.57,
        modes: [
          [1, 0.21],
          [2, 0.06],
          [3, 0.025],
          [4, 0.009],
        ],
      },
    ];
    const profile = new Float32Array(65);
    const oscillator = ac.createOscillator(),
      breath = ac.createGain();
    oscillator.type = "sine";
    oscillator.connect(breath).connect(session);
    breath.gain.value = 0;
    const hiss = ac.createBuffer(1, ac.sampleRate, ac.sampleRate),
      samples = hiss.getChannelData(0);
    for (let i = 0; i < samples.length; i++) samples[i] = random() * 2 - 1;
    const air = ac.createBiquadFilter();
    air.type = "bandpass";
    air.frequency.value = 1450;
    air.Q.value = 1.5;
    air.connect(breath);
    function blow(on) {
      blowing = !!(on && ready && !broken && targetHeat);
      pressure.classList.toggle("selected", blowing);
      if (blowing) play();
    }
    const pressure = button("Hold to blow", () => {});
    pressure.style.touchAction = "none";
    pressure.onpointerdown = (e) => {
      pressure.setPointerCapture(e.pointerId);
      blow(true);
    };
    pressure.onlostpointercapture = () => blow(false);
    pressure.onkeydown = (e) => {
      if (e.key === " " || e.key === "Enter") blow(true);
    };
    pressure.onkeyup = () => blow(false);
    const cool = button("Cool", () => {
      blow(false);
      targetHeat = 1 - targetHeat;
      cool.textContent = targetHeat ? "Cool" : "Reheat";
      $("tips").textContent = targetHeat
        ? $("stage").getAttribute("aria-label")
        : "Tap the cooled glass to play. Open Glass & session to shatter it into playable pieces.";
      tools();
    });
    const knock = button("Tap", () => trigger());
    const shatter = button("Shatter", () => breakGlass());
    const fresh = button("New glass", () => {
      if (!ready) return;
      blow(false);
      profile.fill(0);
      size = 0.32;
      heat = targetHeat = 1;
      restore();
      cool.textContent = "Cool";
      $("tips").textContent = $("stage").getAttribute("aria-label");
      tools();
    });
    workshopTools(
      voices.map((v) => v.name),
      (i) => {
        hue = i;
        if (ready) {
          reshape();
          if (water) strikeCup(3);
          else trigger();
        }
      },
    );
    const spinLabel = $("extra").children.length;
    slide("Spin", 0, 240, 70, (v) => (turn = v / 100));
    const bench = [pressure, cool, knock, shatter, fresh, $("extra").children[spinLabel]];
    const scaleFill = () => [0, 2, 4, 5, 7, 9, 11, 12].map((n) => 1 - n / 12);
    let water = false,
      fills = scaleFill(),
      cup = null,
      lastFill = 0;
    const hits = seq(8, () => -10);
    function strikeCup(i) {
      hits[i] = ac.currentTime;
      ring(freq * 2 ** (0.5 - fills[i]), (i - 3.5) / 5, 0.76);
    }
    const tune = button("Tune scale", () => {
      fills = scaleFill();
      strikeCup(0);
    });
    tune.hidden = true;
    button("Water glasses", (b) => {
      blow(false);
      water = !water;
      cup = null;
      bench.forEach((el) => (el.hidden = water));
      tune.hidden = !water;
      $("tips").textContent = water
        ? "Drag up to add water and lower the pitch. Tap a glass or press 1–8 to play."
        : $("stage").getAttribute("aria-label");
      tools();
      b.textContent = water ? "Back to furnace" : "Water glasses";
      if (water) strikeCup(0);
    });
    function glasses() {
      bg("#0d101e", "#233b50", "#080f1b");
      glow(200, 265, 400, "#ba58353d");
      glow(770, 250, 420, "#239cee42");
      engraving("WATER  /  HARMONICS", 500, 45, "#efd3ae", 15);
      line(0, 345, 1000, 345, "#9ce9ff42");
      fills.forEach((v, i) => {
        const x = 94 + i * 116,
          h = ac.currentTime - hits[i],
          k = exp(-4 * h),
          y = 336 - v * 201 + k * 4 * sin(44 * h);
        const color = "hsl(" + (176 + i * 8) + " 88% 72%)";
        glow(x, y, 90, "#9bfaff" + round(30 + 120 * k).toString(16));
        oval(x, 368, 57, 14, "#06101ba1");
        oval(x, 358, 45, 13, "#bbecff33", "#aaeeff");
        rect(x - 45, 115, 90, 246, 15, grad(x - 45, 0, x + 45, 0, "#c3ebff89", "#ffffff04", "#7bcaed1c", "#08192866", "#cbfaff80"), "#c4f7ff9c");
        rect(x - 41, y, 82, 354 - y, 9, grad(0, y, 0, 360, color, "#3379b886", "#101b3f"));
        oval(x, y, 41, 10, "#e5ffff88", color, 2);
        oval(x, 117, 45, 12, "#020c1966", "#c9f8ff", 2);
        line(x - 35, 135, x - 35, 337, "#ffffff8a", 3);
        line(x + 39, 130, x + 39, 332, "#ffffff63");
        for (let n = 1; n <= 9; n++) line(x + 21, 336 - n * 20, x + 31, 336 - n * 20, "#fff9");
        if (k > 0.01) oval(x, 117, 45 + 14 * (1 - k), 12 + 6 * (1 - k), null, "rgba(255,255,255," + k + ")", 2);
        txt(round(v * 100) + "%", x, 87, color, 15);
        txt(round(freq * 2 ** (0.5 - v)) + " Hz", x, 396, "#d4e6ef", 16);
        dot(x, 445, 18, k > 0.25 ? color : "#142334", color);
        txt(i + 1, x, 445, k > 0.25 ? "#111" : "#fff");
      });
      info("Drag to fill · Tap or play 1–8");
    }
    function tools() {
      pressure.hidden = water || broken || !targetHeat;
      cool.hidden = knock.hidden = water || broken;
      shatter.hidden = water || broken || !!targetHeat || heat > 0.06;
      pressure.disabled = !ready || broken || !targetHeat;
      cool.disabled = !ready || broken;
      knock.disabled = !ready || broken;
      shatter.disabled = !ready || broken || !!targetHeat || heat > 0.06;
    }
    tools();
    function key(e) {
      if (e.ctrlKey || e.altKey || e.metaKey || e.repeat) return;
      if (water) {
        if (/^Digit[1-8]$/.test(e.code)) {
          play();
          strikeCup(+e.code.slice(-1) - 1);
        }
        return;
      }
      if (e.code === "KeyB") blow(true);
      if (broken && /^Digit[1-8]$/.test(e.code)) {
        play();
        trigger(Number(e.key) - 1);
      }
    }
    const end = (e) => {
      if (e.code === "KeyB" || e.type === "blur") blow(false);
    };
    function ring(f, pan = 0, strength = 1) {
      const { life, modes } = voices[hue];
      modes.forEach(([ratio, v], j) => {
        const brightness = 1 + pinch * 0.9 - bulge * 0.33;
        const overtone = j > 0 ? ratio * (1 + pinch * 0.052 * j) : 1;
        const tail = (life * (1 + bulge * 0.45 - pinch * 0.66)) / (1 + j * j * 0.43);
        if (f * overtone < ac.sampleRate * 0.45) tone(f * overtone, tail, strength * v * (j > 1 ? brightness : 1), "sine", pan);
      });
    }
    return studio(({ B, world, camera, add, light, environment }) => {
      environment();
      camera.position.set(0, 0.28, 7);
      camera.lookAt(0, 0, 0);
      world.background = new B.Color(0x100d16);
      light(0xffb061, 2.1, -3, 4, 3);
      light(0x78dafa, 2, 4, 2, -2);
      const wall = new B.ShaderMaterial({
        uniforms: { heat: { value: 1 } },
        vertexShader: "varying vec2 q; void main(){q=uv;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}",
        fragmentShader: `varying vec2 q;uniform float heat;
   void main(){
    vec2 d=(q-vec2(.50,.49))*vec2(1.8,1.);
    vec3 base=mix(vec3(.018,.023,.048),vec3(.105,.044,.044),heat);
    vec3 light=mix(vec3(.02,.38,.51),vec3(1.,.24,.024),heat);
    float glow=exp(-4.8*length(d));
    float line=pow(abs(cos(33.*q.x)),48.)*.06;
    vec3 col=base+light*glow+.035*q.y+line*vec3(.68,.42,.24);
    gl_FragColor=vec4(col,1.);
   }`,
      });
      add(new B.PlaneGeometry(14, 7), wall, 0, -0.09, -2.4);
      const bronze = new B.MeshStandardMaterial({ color: 0xca7534, metalness: 0.89, roughness: 0.26, envMapIntensity: 1.8 });
      const iron = new B.MeshStandardMaterial({ color: 0x474659, metalness: 0.88, roughness: 0.3, envMapIntensity: 1.95 });
      const pipe = new B.Group();
      world.add(pipe);
      function tube(x, r, w, material) {
        const o = add(new B.CylinderGeometry(r, r, w, 50), material, x, 0, 0, pipe);
        o.rotation.z = PI / 2;
      }
      tube(-3.08, 0.084, 4.12, iron);
      tube(-1.61, 0.118, 0.72, bronze);
      for (let i = 0; i < 14; i++) tube(-3.85 + i * 0.073, 0.115, 0.048, bronze);
      for (const x of [-2, -1.9, -1.38, -1.29]) tube(x, 0.162, 0.059, iron);
      // Each band of the glass has its own radius. Split the actual triangles on impact.
      const bands = 64,
        sides = 72,
        coords = new Float32Array((bands + 1) * sides * 3);
      const geometry = new B.BufferGeometry(),
        triangles = [],
        groups = seq(8, () => []);
      geometry.setAttribute("position", new B.BufferAttribute(coords, 3));
      for (let i = 0; i < bands; i++)
        for (let j = 0; j < sides; j++) {
          const a = i * sides + j,
            b = i * sides + ((j + 1) % sides);
          const face = [a, b, b + sides, a, b + sides, a + sides];
          triangles.push(...face);
          const part = (i < 32 + round(5 * sin(j * 0.34)) ? 0 : 4) + floor(((j + round(3 * sin(i * 0.4)) + sides) % sides) / 18);
          groups[part].push(...face);
        }
      geometry.setIndex(triangles);
      const glass = new B.ShaderMaterial({
        side: B.DoubleSide,
        uniforms: { heat: { value: 1 }, tint: { value: new B.Color() }, ping: { value: 0 } },
        vertexShader: `varying vec3 n,v,p;
   void main(){vec4 q=modelViewMatrix*vec4(position,1.);v=-q.xyz;n=normalMatrix*normal;p=position;gl_Position=projectionMatrix*q;}`,
        fragmentShader: `varying vec3 n,v,p;uniform float heat,ping;uniform vec3 tint;
   void main(){
    vec3 N=normalize(n),V=normalize(v);if(dot(N,V)<0.)N=-N;
    vec3 R=reflect(-V,N);
    float rim=pow(1.-max(0.,dot(N,V)),2.);
    float ring=pow(abs(sin(p.x*24.+p.y*4.+p.z*6.)),24.);
    float ripple=.5+.5*cos(p.x*6.+p.z*8.+N.y*5.);
    vec3 cold=.075+tint*(.23+.55*abs(R.y)+.26*ripple)+vec3(.27,.72,.91)*rim;
    vec3 hot=mix(vec3(.49,.042,.012),vec3(1.25,.48,.052),.54+.45*R.y);
    hot+=vec3(.56,.21,.02)*ripple+vec3(.86,.59,.2)*rim;
    vec3 base=mix(cold,hot,heat);
    float streak=smoothstep(.91,.998,abs(cos(R.x*6.+.73*R.z)))*smoothstep(.08,.52,R.y);
    float strip=pow(max(0.,1.-abs(R.y+.68)),42.);
    float key=pow(max(0.,dot(R,normalize(vec3(-.6,.65,.62)))),48.);
    base+=vec3(.93,.97,1.)*(.62*streak+.6*strip+key+.43*rim+.09*ring+ping*.33);
    base+=vec3(1.,.46,.13)*pow(max(0.,-R.x),10.);
    gl_FragColor=vec4(base,1.);
   }`,
      });
      const vessel = add(geometry, glass);
      const pieces = [];
      let last = -10,
        impact = 0;
      function shape() {
        let volume = 0;
        for (let i = 0; i <= bands; i++) {
          const u = i / bands,
            neck = 0.13 * (1 - u) ** 8;
          const radius = neck + (0.52 + size * 0.92) * Math.pow(max(0, sin(u * PI)), 0.62) * (0.65 + u * 0.62) * exp(profile[i]);
          volume += radius * radius;
          for (let j = 0; j < sides; j++) {
            const a = (T * j) / sides,
              r = radius * (1 + 0.041 * sin(10 * a + u * 5) + 0.017 * sin(a * 3 - u * 8));
            const k = 3 * (i * sides + j);
            coords[k] = -1.29 + (2.61 + size * 0.58) * u;
            coords[k + 1] = r * cos(a);
            coords[k + 2] = r * sin(a);
          }
        }
        pinch = clamp(-min(...profile));
        bulge = clamp(max(...profile) / 0.48);
        const body = (volume * (2.61 + size * 0.58)) / bands;
        freq = voices[hue].pitch * clamp((440 * (1 + pinch * 0.48 - bulge * 0.18)) / body ** 0.85, 125, 940);
        geometry.attributes.position.needsUpdate = true;
        geometry.computeVertexNormals();
        geometry.computeBoundingSphere();
      }
      reshape = () => {
        shape();
        pieces.forEach((o, i) => (o.f = freq * 2 ** ([0, 2, 4, 7, 9, 12, 14, 16][i] / 12)));
      };
      shape();
      trigger = (i = 0) => {
        if (broken) {
          const o = pieces[i];
          o.hit = time;
          ring(o.f, (i - 3.5) / 4, 0.78);
        } else {
          last = time;
          ring(freq, 0, 1);
        }
      };
      function restorePieces() {
        for (const o of pieces) {
          world.remove(o);
          o.geometry.dispose();
          o.material.dispose();
        }
        pieces.length = 0;
        broken = false;
        vessel.visible = pipe.visible = true;
      }
      restore = () => {
        restorePieces();
        shape();
        last = -10;
        grip = null;
      };
      breakGlass = () => {
        broken = true;
        $("tips").textContent = "Play the shards with 1–8. Choose New glass to start again.";
        vessel.visible = pipe.visible = false;
        impact = time;
        groups.forEach((indices, i) => {
          const g = new B.BufferGeometry();
          const vertices = new Float32Array(indices.length * 3);
          indices.forEach((j, k) => vertices.set(coords.subarray(3 * j, 3 * j + 3), k * 3));
          g.setAttribute("position", new B.BufferAttribute(vertices, 3));
          g.computeVertexNormals();
          g.computeBoundingBox();
          const center = g.boundingBox.getCenter(new B.Vector3());
          g.translate(-center.x, -center.y, -center.z);
          const o = add(g, glass.clone());
          pieces.push(o);
          o.rotation.x = rot;
          o.position.copy(center.applyAxisAngle(new B.Vector3(1, 0, 0), rot));
          o.home = o.position.clone();
          o.hit = -5;
          o.f = freq * 2 ** ([0, 2, 4, 7, 9, 12, 14, 16][i] / 12);
          o.destination = new B.Vector3(((i % 4) - 1.5) * 1.86, i < 4 ? 0.87 : -0.84, 0);
          o.shrink = 0.92 / max(...g.boundingBox.getSize(new B.Vector3()).toArray());
          tone(o.f, 0.39, 0.065, "sine", (i - 3.5) / 4, 0, i * 0.037);
        });
        tools();
      };
      const ray = new B.Raycaster();
      function down(p) {
        if (water) {
          cup = { i: clamp(round((p.x - 94) / 116), 0, 7), y: p.y };
          cup.v = lastFill = fills[cup.i];
          strikeCup(cup.i);
          return;
        }
        if (broken) {
          const col = clamp(round((p.x - 192) / 205), 0, 3);
          trigger(col + (p.y >= 250 ? 4 : 0));
          return;
        }
        if (heat <= 0.06) {
          trigger();
          return;
        }
        if (!targetHeat) return;
        ray.setFromCamera({ x: p.x / 500 - 1, y: 1 - p.y / 250 }, camera);
        const hit = ray.intersectObject(vessel)[0];
        if (hit)
          grip = { index: round((64 * (hit.point.x + 1.29)) / (2.61 + size * 0.58)), start: p.y, dir: p.y < 250 ? -1 : 1, prior: profile.slice() };
      }
      function move(p) {
        if (water) {
          if (cup) {
            const v = (fills[cup.i] = clamp(cup.v + (cup.y - p.y) / 201));
            if (abs(v - lastFill) > 0.09) {
              lastFill = v;
              strikeCup(cup.i);
            }
          }
          return;
        }
        if (!grip || broken || !targetHeat) return;
        const amount = clamp(((p.y - grip.start) * grip.dir) / 130, -1, 1);
        for (let j = 1; j < bands; j++) profile[j] = clamp(grip.prior[j] + amount * exp(-(((j - grip.index) / 7) ** 2)), -1.15, 0.48);
        shape();
      }
      function hud() {
        if (water) return glasses();
        c.save();
        if (broken) {
          if (playing) info("Play shards · 1–8");
          for (const [i, o] of pieces.entries()) {
            const x = ((i % 4) - 1.5) * 205 + 500,
              y = i < 4 ? 229 : 420;
            const h = exp(-5 * (time - o.hit));
            glow(
              x,
              y - 74,
              108,
              "#8ddefe" +
                Math.floor(90 * h)
                  .toString(16)
                  .padStart(2, "0"),
            );
            engraving(i + 1 + "   /   " + round(o.f) + " Hz", x, y, "#cef5ff", 15);
          }
        } else {
          info((targetHeat ? "Shape" : heat > 0.06 ? "Cooling" : "Tap to play") + " · " + round(freq) + " Hz");
          engraving(targetHeat ? "MOLTEN" : heat > 0.06 ? "COOLING" : "COLD GLASS", 42, 48, "#ffe0ac", 15, "left");
          c.font = "italic 40px Georgia";
          c.fillStyle = "#fff0d9";
          c.textAlign = "left";
          c.fillText(round(freq) + " Hz", 39, 99);
          engraving(
            voices[hue].name.toUpperCase() + "  /  " + (voices[hue].life * (1 + bulge * 0.45 - pinch * 0.66)).toFixed(1) + " s",
            42,
            143,
            "#f9cc99",
            15,
            "left",
          );
          engraving("INFLATION", 42, 415, "#efd6b3", 13, "left");
          for (let i = 0; i < 26; i++) rect(42 + i * 7, 432, 4, 14, 1, i / 26 < size ? "#ffc677" : "#624742");
          engraving(targetHeat ? "HOLD  B  TO BLOW" : heat > 0.06 ? "ANNEALING" : "TAP TO RING", 950, 444, "#fff2e0", 14, "right");
        }
        c.restore();
      }
      ready = true;
      tools();
      addEventListener("keydown", key);
      addEventListener("keyup", end);
      addEventListener("blur", end);
      return {
        start() {
          oscillator.start();
          loop(air, hiss);
          ring(freq, 0, 0.8);
        },
        down,
        move,
        up() {
          if (cup) {
            if (fills[cup.i] !== cup.v) strikeCup(cup.i);
            cup = null;
            return;
          }
          if (grip) ring(freq, 0, 0.83);
          grip = null;
        },
        hud,
        dispose() {
          removeEventListener("keydown", key);
          removeEventListener("keyup", end);
          removeEventListener("blur", end);
          geometry.dispose();
          glass.dispose();
        },
        update(dt, t) {
          const old = heat;
          heat += (targetHeat - heat) * (1 - exp(-dt * 2.7));
          if (old > 0.06 !== heat > 0.06) tools();
          if (blowing && size < 1) {
            size = min(1, size + dt * 0.31);
            shape();
          }
          const now = ac.currentTime;
          air.frequency.setTargetAtTime(min(8000, freq * (3 + pinch * 4)), now, 0.025);
          oscillator.frequency.setTargetAtTime(freq, now, 0.025);
          breath.gain.setTargetAtTime(blowing ? 0.14 : grip ? 0.075 : 0, now, 0.035);
          rot += dt * turn;
          vessel.rotation.x = rot;
          glass.uniforms.heat.value = wall.uniforms.heat.value = heat;
          glass.uniforms.tint.value.set([0x26b5d7, 0xe44687, 0xf2ae32][hue]);
          glass.uniforms.ping.value = exp(-6 * (t - last));
          for (const [i, o] of pieces.entries()) {
            const u = clamp((t - impact) / 0.86),
              v = 1 - (1 - u) ** 3;
            o.position.lerpVectors(o.home, o.destination, v);
            o.position.y += sin(PI * u) * (0.46 + 0.34 * (i % 3));
            o.rotation.set(rot * (1 - v) + (i + 0.15 * sin(t)) * v, i * 0.46 * v, (t * 0.14 + i) * v);
            o.scale.setScalar(1 + v * (o.shrink - 1));
            o.material.uniforms.ping.value = exp(-6 * (t - o.hit));
            o.material.uniforms.tint.value.copy(glass.uniforms.tint.value);
          }
        },
      };
    });
  },
});
