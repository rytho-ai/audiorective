import {
  mount,
  button,
  $,
  play,
  slide,
  time,
  hz,
  clamp,
  tone,
  round,
  ac,
  session,
  out,
  random,
  PI,
  seq,
  T,
  min,
  cos,
  sin,
  sqrt,
  floor,
  abs,
  max,
  exp,
  info,
} from "@audiorective/sound-atlas/stage";
import { studio } from "@audiorective/sound-atlas/studio";
// The suspension points slide on individual retractable wires.
mount({
  id: "spring",
  type: "Spring Sculpture",
  title: "Brass Rain",
  tip: "Drag a weight or its hook. Couple two weights by tapping them in turn. Choose Record force, draw a magnetic path and release to loop. Orbit magnet follows the RPM dial. Choose a suspension and raise Wind to stir the weights.",
  make() {
    let orbit = false,
      rpm = 18,
      windPower = 1,
      layout;
    const spinButton = button("Orbit magnet", (b) => {
      orbit = !orbit;
      b.classList.toggle("selected", orbit);
      b.setAttribute("aria-pressed", orbit);
    });
    const mounts = document.createElement("select");
    mounts.setAttribute("aria-label", "Suspension");
    for (const n of ["Rail", "Arch", "Cascade", "Circle"]) mounts.add(new Option(n));
    $("extra").append(mounts);
    mounts.onchange = () => {
      play();
      layout?.(mounts.selectedIndex);
    };
    slide("RPM", -45, 45, 18, (v) => (rpm = v));
    slide("Wind", 0, 220, 100, (v) => (windPower = v / 100));
    let mode = 0,
      gravity = 0,
      wind = true,
      selected,
      field,
      held,
      anchor,
      collisions = 0,
      gust = () => {};
    const kinds = ["Brass", "Glass", "Ceramic", "Bell", "Chime"];
    const masses = [1.45, 0.73, 1.09, 1.26, 0.85];
    const partials = [
      [
        [1, 1.9, 1],
        [2.76, 0.82, 0.27],
        [5.4, 0.32, 0.14],
        [1.004, 1.6, 0.28],
      ],
      [
        [1, 2.9, 0.84],
        [2.01, 1.7, 0.37],
        [3.79, 0.76, 0.15],
        [6.22, 0.34, 0.065],
      ],
      [
        [1, 0.56, 1],
        [1.62, 0.26, 0.32],
        [2.38, 0.14, 0.19],
        [4.2, 0.062, 0.22],
      ],
      [
        [0.5, 1.5, 0.35],
        [1, 2.7, 0.72],
        [1.19, 1.4, 0.24],
        [1.51, 1.1, 0.22],
        [2, 2, 0.28],
        [2.54, 0.8, 0.14],
      ],
      [
        [1, 3, 0.78],
        [2.74, 1.2, 0.27],
        [5.41, 0.7, 0.16],
        [1.002, 2.4, 0.31],
      ],
    ];
    function strike(b, velocity) {
      b.hit = time;
      const f = hz(b.note) * (b.kind === 1 || b.kind === 4 ? 2 : 1),
        volume = clamp(velocity * 0.035, 0.025, 0.18);
      for (const [ratio, duration, weight] of partials[b.kind]) {
        tone(f * ratio, duration, volume * weight, "sine", clamp(b.p.x / 4, -1, 1));
      }
    }
    function choices(names, fn) {
      const group = document.createElement("span");
      group.className = "switches";
      $("extra").append(group);
      const buttons = names.map((n, i) => {
        const b = button(n, () => {
          mark(i);
          fn(i);
        });
        group.append(b);
        return b;
      });
      function mark(k) {
        buttons.forEach((b, i) => {
          b.classList.toggle("selected", i === k);
          b.setAttribute("aria-pressed", i === k);
        });
      }
      mark(0);
      return mark;
    }
    let pinMode = false,
      pinned = null,
      waiting = false,
      recording = false,
      looping = false;
    let path = [],
      duration = 0,
      started = 0,
      polarity = 1,
      first = null;
    let addOne, removeOne;
    function setMode(i) {
      mode = i;
      first = null;
      waiting = false;
      field = null;
      if (i < 2) pinMode = false;
      showMode(i);
      updateTools();
    }
    const showMode = choices(["Drag", "Couple", "Attract", "Repel"], setMode);
    const addWeight = button("+ Add", () => addOne());
    const removeWeight = button("Remove", () => removeOne());
    const pinButton = button("Pin", () => {
      waiting = false;
      if (pinned || pinMode) {
        pinned = null;
        pinMode = false;
      } else {
        if (mode < 2) setMode(2);
        pinMode = true;
      }
      updateTools();
    });
    const record = button("Record force", () => {
      if (waiting) {
        waiting = false;
        updateTools();
        return;
      }
      if (mode < 2) setMode(2);
      waiting = true;
      pinMode = false;
      updateTools();
    });
    const repeat = button("Stop loop", () => {
      looping = !looping;
      started = time;
      updateTools();
    });
    const clear = button("Clear forces", () => {
      orbit = false;
      spinButton.classList.remove("selected");
      spinButton.setAttribute("aria-pressed", false);
      path = [];
      field = pinned = null;
      recording = looping = waiting = pinMode = false;
      setMode(0);
    });
    function updateTools() {
      pinButton.textContent = pinned ? "Unpin" : pinMode ? "Place magnet" : "Pin";
      pinButton.classList.toggle("selected", !!pinned || pinMode);
      record.textContent = recording ? "Recording…" : waiting ? "Draw on stage" : "Record force";
      record.classList.toggle("selected", waiting || recording);
      repeat.disabled = !path.length || recording;
      repeat.textContent = looping ? "Stop loop" : "Play loop";
      clear.disabled = !path.length && !pinned && !waiting && !pinMode;
    }
    updateTools();
    addWeight.disabled = removeWeight.disabled = true;
    const gravityMenu = document.createElement("select");
    gravityMenu.setAttribute("aria-label", "Gravity direction");
    for (const n of ["Gravity ↓", "Zero G", "Gravity ←", "Gravity →", "Reverse ↑"]) gravityMenu.add(new Option(n));
    gravityMenu.onchange = () => {
      gravity = gravityMenu.selectedIndex;
      play();
      if (gravity === 1) gust();
    };
    $("extra").append(gravityMenu);
    button("Breeze on", (b) => {
      wind = !wind;
      b.textContent = wind ? "Breeze on" : "Breeze off";
    });
    button("Gust", () => gust());
    const showKind = choices(kinds, (i) => {
      if (selected) {
        selected.change(i);
        strike(selected, 4);
      }
    });
    const depth = slide("Depth", -60, 60, 0, (v) => {
      if (selected) selected.pin.z = v * 0.01;
    });
    const lengthControl = slide("Length", 75, 215, 139, (v) => {
      if (selected) selected.length = v / 100;
    });
    const tension = slide("Tension", 40, 215, 100, (v) => {
      if (selected) selected.tension = v / 100;
    });
    function select(b) {
      selected = b;
      showKind(b.kind);
      depth.value = round(b.pin.z * 100);
      lengthControl.value = round(b.length * 100);
      tension.value = round(b.tension * 100);
    }
    let damping = 0.94,
      changeCount;
    const settings = document.createElement("details");
    settings.className = "tuning";
    settings.innerHTML = "<summary>Tune</summary>";
    $("extra").append(settings);
    for (const slider of [
      slide("Count", 1, 9, 7, (v) => {
        if (addOne) changeCount(v);
      }),
      slide("Damping", 30, 300, 94, (v) => (damping = v / 100)),
    ])
      settings.append(slider.parentElement);
    const delay = ac.createDelay(),
      wet = ac.createGain();
    delay.delayTime.value = 0.213;
    wet.gain.value = 0.13;
    session.connect(delay).connect(wet).connect(out);
    return studio(
      ({ B, add, camera, world, geo, environment, light }) => {
        const V = B.Vector3;
        environment();
        camera.position.set(0, 0.44, 7.45);
        camera.lookAt(0, 0, 0);
        camera.updateMatrixWorld();
        world.background = new B.Color(0xcac0ab);
        world.add(new B.HemisphereLight(0xfff3da, 0x9299ac, 1.48));
        light(0xffedcc, 2.2, -4, 6, 4);
        light(0xcbe9ff, 1.65, 5, 3, -3);
        const material = (color, metalness, roughness, envMapIntensity = 1) =>
          new B.MeshStandardMaterial({ color, metalness, roughness, envMapIntensity });
        const gold = material(0xe7aa52, 0.86, 0.23, 1.72),
          wire = material(0xb28d57, 0.78, 0.26, 1.68);
        const dark = material(0x213531, 0.42, 0.31),
          pale = material(0xf3e6d2, 0.02, 0.67);
        const porcelain = new B.MeshPhysicalMaterial({ color: 0xfff4d8, roughness: 0.23, clearcoat: 1 });
        const glass = new B.MeshPhysicalMaterial({
          color: 0x3aaeb9,
          roughness: 0.08,
          metalness: 0.29,
          clearcoat: 1,
          envMapIntensity: 2.45,
          transparent: true,
          opacity: 0.71,
        });
        const patina = material(0xc78538, 0.73, 0.28, 1.6),
          steel = material(0xbad6df, 0.78, 0.21, 1.7);
        const bell = new B.LatheGeometry(
          [
            [0.02, 0.9],
            [0.28, 0.85],
            [0.55, 0.65],
            [0.61, 0.28],
            [0.69, -0.28],
            [0.9, -0.57],
            [1, -0.64],
            [1, -0.72],
            [0.9, -0.72],
            [0.6, -0.36],
            [0.48, 0.48],
            [0, 0.7],
          ].map(([x, y]) => new B.Vector2(x, y)),
          48,
        );
        const chime = new B.CylinderGeometry(0.44, 0.44, 2.1, 32);
        const shapes = [...geo.slice(0, 3), bell, chime],
          mats = [gold, glass, porcelain, patina, steel];
        const box = (x, y, z, w, h, d, m) => add(new B.BoxGeometry(w, h, d), m, x, y, z);
        const bar = (x, y, z, r, h, m, parent) => add(new B.CylinderGeometry(r, r, h, 32), m, x, y, z, parent);
        // Indirect light and the shadow of a high window on the plaster.
        const wall = document.createElement("canvas");
        wall.width = 1536;
        wall.height = 768;
        const ctx = wall.getContext("2d"),
          shade = ctx.createLinearGradient(0, 0, 1350, 680);
        ["#827766", "#d6cbb4", "#fff2d9", "#c0b59f"].forEach((v, i) => shade.addColorStop(i / 3, v));
        ctx.fillStyle = shade;
        ctx.fillRect(0, 0, 1536, 768);
        ctx.filter = "blur(24px)";
        ctx.transform(1, 0, -0.64, 1, 0, 0);
        ctx.fillStyle = "#584b3b44";
        for (const x of [380, 800, 1220, 1640]) ctx.fillRect(x, -50, 72, 890);
        ctx.fillRect(0, 344, 2400, 49);
        ctx.resetTransform();
        ctx.filter = "none";
        for (let i = 0; i < 54000; i++) {
          ctx.fillStyle = i % 2 ? "#fffefa15" : "#503d3114";
          ctx.fillRect(random() * 1536, random() * 768, 1.3, 1.3);
        }
        const tex = new B.CanvasTexture(wall);
        tex.colorSpace = B.SRGBColorSpace;
        add(new B.PlaneGeometry(15, 7.5), new B.MeshBasicMaterial({ map: tex }), 0, 0, -3);
        box(0, -2.35, 0, 16, 0.1, 8, pale);
        box(0, -2.22, 0, 8.48, 0.28, 2.4, dark);
        box(0, -2.08, 0, 8.51, 0.032, 2.43, gold);
        box(0, -2.03, 0, 8.48, 0.08, 2.4, dark);
        for (const side of [-1, 1]) {
          const x = side * 3.99;
          bar(x, -0.04, 0.02, 0.063, 3.96, wire);
          for (const y of [-1.91, 1.85]) bar(x, y, 0.02, 0.127, 0.19, gold);
          bar(x, 1.92, 0.02, 0.09, 0.25, dark);
        }
        bar(0, 1.92, 0, 0.059, 8.37, gold).rotation.z = PI / 2;
        const circle = new B.CircleGeometry(1, 48);
        const rim = new B.TorusGeometry(1, 0.021, 8, 64);
        const ceramicTrim = material(0x245777, 0.21, 0.24);
        const shine = new B.MeshBasicMaterial({ color: 0xffedaf, transparent: true, depthWrite: false });
        // A single coil geometry is stretched between each hook and its moving cap.
        const helix = new B.CatmullRomCurve3(
          seq(169, (i) => {
            const u = i / 168,
              a = u * T * 12,
              r = 0.064 * min(1, u * 24, (1 - u) * 24);
            return new V(r * cos(a), u, r * sin(a));
          }),
        );
        const spring = new B.TubeGeometry(helix, 196, 0.009, 6, false);
        const up = new V(0, 1, 0);
        const pool = [0.39, 0.49, 0.355, 0.55, 0.408, 0.465, 0.34, 0.37, 0.34].map((r, i) => {
          const x = (i - 3) * 0.918,
            z = [-0.16, 0.12, -0.03, 0.13, 0.08, -0.12, 0.06, 0.17, -0.04][i];
          const pin = new V(x, [1.36, 1.58, 1.19, 1.49, 1.25, 1.57, 1.35, 1.55, 1.27][i], z);
          const root = new B.Group();
          world.add(root);
          const mesh = add(geo[0], gold, 0, 0, 0, root);
          mesh.scale.setScalar(r);
          const cap = add(geo[3], wire, 0, r * 0.944, 0, root);
          cap.scale.setScalar(r);
          const trim = [-0.32, -0.25].map((h) => {
            const o = add(rim, ceramicTrim, 0, h * r, 0, root);
            o.rotation.x = PI / 2;
            o.scale.setScalar(r * sqrt(1 - h * h) * 1.025);
            return o;
          });
          const hook = bar(0, 0, 0, 0.103, 0.13, gold);
          const rail = bar(0, 1.92, 0, 0.079, 0.126, dark);
          rail.rotation.z = PI / 2;
          const cable = bar(0, 0, 0, 0.011, 1, wire);
          const coil = add(spring, wire);
          const halo = add(rim, shine.clone());
          halo.scale.setScalar(r * 1.1);
          const shadow = add(circle, new B.MeshBasicMaterial({ color: 0x030b09, transparent: true, opacity: 0.35, depthWrite: false }));
          shadow.rotation.x = -PI / 2;
          const striker = add(new B.SphereGeometry(r * 0.23, 16, 12), dark, 0, -r * 0.79, 0, root);
          const b = {
            id: i,
            striker,
            length: 1.39,
            tension: 1,
            r,
            pin,
            root,
            p: root.position,
            v: new V(),
            hit: -2,
            hook,
            rail,
            coil,
            cable,
            shadow,
            halo,
            note: [3, 5, 7, 4, 6, 8, 9, 10, 11][i],
            change(k) {
              this.kind = k;
              this.mass = (masses[k] * r) / 0.43;
              striker.visible = k === 3;
              mesh.geometry = shapes[k];
              mesh.material = mats[k];
              trim.forEach((o) => (o.visible = k === 2));
            },
          };
          b.p.set(x, pin.y - 1.62, z);
          b.change([0, 1, 2, 0, 2, 1, 0, 3, 4][i]);
          return b;
        });
        const balls = pool.slice(0, 7),
          links = [];
        const countControl = settings.querySelector("input");
        function sync() {
          for (const b of pool) for (const mesh of [b.root, b.hook, b.rail, b.coil, b.cable, b.shadow, b.halo]) mesh.visible = balls.includes(b);
          countControl.value = balls.length;
          addWeight.disabled = balls.length === pool.length;
          removeWeight.disabled = balls.length === 1;
          if (!balls.includes(selected)) select(balls[floor(balls.length / 2)]);
        }
        addOne = () => {
          const b = pool.find((q) => !balls.includes(q));
          if (!b) return;
          let best = -1,
            spot = 0;
          for (let x = -3.42; x <= 3.43; x += 0.09) {
            const gap = min(...balls.map((q) => abs(q.pin.x - x) - q.r));
            if (gap > best) {
              best = gap;
              spot = x;
            }
          }
          b.pin.set(spot, 1.6, 0);
          b.p.set(spot, 0.5, 0);
          b.v.set(0, -1, 0);
          balls.push(b);
          select(b);
          sync();
          strike(b, 3);
          setMode(0);
        };
        removeOne = () => {
          if (balls.length <= 1) return;
          for (const link of links.slice()) if (link.a === selected || link.b === selected) unlink(link);
          balls.splice(balls.indexOf(selected), 1);
          held = first = null;
          sync();
        };
        changeCount = (n) => {
          while (balls.length < n) addOne();
          while (balls.length > n) removeOne();
        };
        function unlink(link) {
          world.remove(link.coil);
          links.splice(links.indexOf(link), 1);
        }
        function couple(a, b) {
          const link = links.find((l) => (l.a === a && l.b === b) || (l.a === b && l.b === a));
          if (link) unlink(link);
          else links.push({ a, b, coil: add(spring, steel), rest: max(a.r + b.r + 0.05, a.p.distanceTo(b.p) * 0.86) });
          strike(a, 2);
          strike(b, 2);
        }
        sync();
        gust = () =>
          balls.forEach((b, i) => {
            b.v.set(i % 2 ? 3 : -3, 2.7 * sin(i + 1), 0.74 * cos(i));
          });

        const fields = seq(4, () => seq(4, () => add(rim, new B.MeshBasicMaterial({ transparent: true, depthWrite: false }))));
        const trace = new B.BufferGeometry();
        const points = new B.BufferAttribute(new Float32Array(600 * 3), 3);
        trace.setAttribute("position", points);
        trace.setDrawRange(0, 0);
        const trail = new B.Line(trace, new B.LineBasicMaterial({ color: 0x236863, transparent: true, opacity: 0.7 }));
        trail.frustumCulled = false;
        world.add(trail);
        const replay = new V();
        function sample() {
          if (path.length >= 600) return;
          const dt = time - started;
          if (path.length && dt === path.at(-1).t) path.pop();
          points.setXYZ(path.length, field.x, field.y, field.z);
          path.push({ t: dt, p: field.clone() });
          points.needsUpdate = true;
          trace.setDrawRange(0, path.length);
        }
        function finish() {
          sample();
          duration = max(0.6, time - started + 0.23);
          started = time;
          recording = false;
          looping = true;
          field = null;
          setMode(0);
        }
        function playback(t) {
          const elapsed = max(0, t - started) % duration;
          let lo = 0,
            hi = path.length;
          while (lo + 1 < hi) {
            const mid = (lo + hi) >> 1;
            if (path[mid].t <= elapsed) lo = mid;
            else hi = mid;
          }
          const a = path[lo],
            b = path[hi] || path[0];
          replay.lerpVectors(a.p, b.p, (elapsed - a.t) / ((hi === path.length ? duration : b.t) - a.t));
        }
        const ray = new B.Raycaster(),
          plane = new B.Plane(new V(0, 0, 1), 0);
        function cursor(p, z) {
          ray.setFromCamera({ x: p.x / 500 - 1, y: 1 - p.y / 250 }, camera);
          plane.constant = -z;
          return ray.ray.intersectPlane(plane, new V());
        }
        const delta = new V(),
          target = new V(),
          axis = new V(),
          springDir = new V(),
          offset = new V();
        const dragTarget = new V();
        let stamp = 0;
        function move(p) {
          if (field) {
            field.copy(cursor(p, 0));
            if (recording) sample();
            return;
          }
          if (!held) return;
          const v = anchor ? held.pin : held.p;
          const q = cursor(p, v.z).add(offset);
          if (anchor) {
            v.x = clamp(q.x, -3.54, 3.54);
            v.y = clamp(q.y, 0.55, 1.78);
          } else {
            stamp = performance.now();
            dragTarget.set(
              clamp(q.x, -3.96 + held.r, 3.96 - held.r),
              clamp(q.y, -1.98 + held.r, gravity === 1 ? 1.46 - held.r : held.pin.y - held.r * 1.45),
              v.z,
            );
          }
        }
        function down(p) {
          if (mode >= 2) {
            field = cursor(p, 0);
            if (waiting) {
              waiting = looping = false;
              recording = true;
              started = time;
              path = [];
              polarity = mode === 2 ? 1 : -1;
              sample();
              updateTools();
            }
            return;
          }
          let best = Infinity;
          for (const b of balls)
            for (const isHook of [true, false]) {
              const v = isHook ? b.pin : b.p;
              const distance = cursor(p, v.z).distanceTo(v) / (isHook ? 0.19 : b.r + 0.055);
              if (distance <= 1 && distance < best) {
                held = b;
                anchor = isHook;
                best = distance;
              }
            }
          if (held && mode === 1) {
            select(held);
            if (first && held !== first) {
              couple(first, held);
              first = null;
            } else first = first ? null : held;
            held = null;
            return;
          }
          if (held) {
            stamp = performance.now();
            held.v.set(0, 0, 0);
            select(held);
            const v = anchor ? held.pin : held.p;
            offset.copy(v).sub(cursor(p, v.z));
            if (!anchor) {
              dragTarget.copy(v);
              strike(held, 2.8);
            }
          }
        }
        const forces = [
          [0, -6],
          [0, 0],
          [-10, 0],
          [10, 0],
          [0, 10],
        ];
        const recent = new Map();
        function magnet(b, pos, sign, h) {
          delta.subVectors(pos, b.p);
          const d = delta.lengthSq();
          b.v.addScaledVector(delta.normalize(), (h * sign * 38) / (0.76 + d));
        }
        const rotor = new V();
        let rotation = 0;
        layout = (style) => {
          balls.forEach((b, i) => {
            const u = balls.length === 1 ? 0.5 : i / (balls.length - 1),
              a = (i * T) / balls.length;
            b.pin.set(style === 3 ? 2.5 * cos(a) : 5.6 * (u - 0.5), style === 1 ? 1.05 + 0.76 * sin(PI * u) : 1.58, style === 3 ? 0.58 * sin(a) : 0);
            b.length = style === 2 ? 0.82 + 1.16 * u : style === 1 ? 1.04 + 0.8 * sin(PI * u) : 1.39;
          });
          select(selected);
        };
        if (mounts.selectedIndex) layout(mounts.selectedIndex);
        function integrate(h, t) {
          if (orbit) {
            rotation += (h * rpm * T) / 60;
            rotor.set(2.42 * cos(rotation), 0.82 * sin(rotation), 0.32 * sin(rotation * 2));
          }
          if (looping) playback(t);
          for (const { a, b, rest } of links) {
            delta.subVectors(b.p, a.p);
            const d = delta.length();
            delta.normalize();
            const impulse = h * (17 * (d - rest) + 0.9 * (b.v.dot(delta) - a.v.dot(delta)));
            if (a !== held) a.v.addScaledVector(delta, impulse / a.mass);
            if (b !== held) b.v.addScaledVector(delta, -impulse / b.mass);
          }
          const [gx, gy] = forces[gravity];
          for (const [i, b] of balls.entries()) {
            const { p, v, pin, r } = b;
            // Sweep through contacts even when pointer events arrive several frames apart.
            if (b === held && !anchor) {
              v.subVectors(dragTarget, p)
                .multiplyScalar((1 - exp(-55 * h)) / h)
                .clampLength(0, 6);
              p.addScaledVector(v, h);
              continue;
            }
            target.copy(pin);
            target.y -= b.length;
            delta.subVectors(target, p).multiplyScalar(b.tension);
            if (gravity === 1) delta.set(0, 0, 0);
            v.x += h * (gx + (delta.x * 17) / b.mass + (wind ? windPower * 5.5 * sin(t * 3.6 + 2.36 * i) : 0));
            v.y += h * (gy + (delta.y * 29) / b.mass + (wind ? windPower * 1.7 * cos(t * 4 + i) : 0));
            v.z += h * ((delta.z * 21) / b.mass + (wind ? windPower * 0.9 * sin(t * 3 + i) : 0));
            if (orbit) magnet(b, rotor, 1, h);
            if (field) magnet(b, field, mode === 2 ? 1 : -1, h);
            if (pinned) magnet(b, pinned.p, pinned.sign, h);
            if (looping) magnet(b, replay, polarity, h);
            v.multiplyScalar(exp(-h * (gravity === 1 ? 0.21 : damping))).clampLength(0, 8);
            p.addScaledVector(v, h);
            for (const [k, lo, hi] of [
              ["x", -3.94 + r, 3.94 - r],
              ["y", -1.98 + r, gravity === 1 ? 1.46 - r : pin.y - r * 1.39],
              ["z", -0.73, 0.73],
            ]) {
              if (p[k] < lo) {
                p[k] = lo;
                if (v[k] < 0) v[k] *= -0.71;
              }
              if (p[k] > hi) {
                p[k] = hi;
                if (v[k] > 0) v[k] *= -0.71;
              }
            }
          }
          for (let i = 0; i < balls.length; i++)
            for (let j = i + 1; j < balls.length; j++) {
              const a = balls[i],
                b = balls[j];
              axis.subVectors(b.p, a.p);
              const d = axis.length(),
                contact = a.r + b.r;
              if (d >= contact) continue;
              if (d < 0.00001) axis.set(1, 0, 0);
              else axis.divideScalar(d);
              const u = a === held && !anchor ? 0 : 1 / a.mass,
                v = b === held && !anchor ? 0 : 1 / b.mass;
              const shift = (contact - d) / (u + v);
              a.p.addScaledVector(axis, -shift * u);
              b.p.addScaledVector(axis, shift * v);
              const impact = delta.subVectors(a.v, b.v).dot(axis);
              if (impact <= 0) continue;
              const impulse = (1.84 * impact) / (u + v);
              a.v.addScaledVector(axis, -impulse * u);
              b.v.addScaledVector(axis, impulse * v);
              const key = a.id * 10 + b.id;
              if (impact > 0.42 && t - (recent.get(key) ?? -1) > 0.105) {
                collisions++;
                recent.set(key, t);
                strike(a, impact);
                strike(b, impact);
              }
            }
        }
        return {
          directCanvas: true,
          start() {
            balls[0].v.x = 5;
            balls.at(-1).v.x = -4;
          },
          down,
          move,
          up() {
            if (held && !anchor) {
              if (performance.now() - stamp > 95) held.v.set(0, 0, 0);
              // Preserve a flick that began and ended between two animation frames.
              else if (held.p.distanceToSquared(dragTarget) > 0.0001) held.v.subVectors(dragTarget, held.p).multiplyScalar(55).clampLength(0, 6);
            }
            if (field && recording) finish();
            else if (field && pinMode) {
              pinned = { p: field.clone(), sign: mode === 2 ? 1 : -1 };
              pinMode = false;
              setMode(0);
            }
            held = field = null;
          },
          dispose() {
            tex.dispose();
            bell.dispose();
            chime.dispose();
            geo.forEach((g) => g.dispose());
            mats.forEach((m) => m.dispose());
            shine.dispose();
          },
          update(dt, t) {
            if (recording && field && (time - started >= 8 || path.length >= 600)) finish();
            const steps = Math.ceil(dt * 240);
            for (let j = 0; j < steps; j++) integrate(dt / steps, t - dt + ((j + 1) * dt) / steps);
            for (const b of balls) {
              const { p, pin, r } = b;
              const age = t - b.hit;
              b.striker.position.x = 0.27 * r * sin(age * 36) * exp(-age * 5);
              b.coil.visible = gravity !== 1;
              b.hook.position.copy(pin);
              b.rail.position.x = pin.x;
              axis.set(pin.x, 1.92, 0).sub(pin);
              b.cable.position.copy(pin).addScaledVector(axis, 0.5);
              b.cable.scale.y = axis.length();
              b.cable.quaternion.setFromUnitVectors(up, axis.normalize());
              springDir.subVectors(pin, p);
              b.coil.scale.y = max(0.01, springDir.length() - r * 1.25);
              springDir.normalize();
              b.root.quaternion.setFromUnitVectors(up, gravity === 1 ? up : springDir);
              b.coil.position.copy(p).addScaledVector(springDir, r * 1.25);
              b.coil.quaternion.copy(b.root.quaternion);
              b.shadow.position.set(p.x, -1.986, p.z);
              b.shadow.scale.set(r * 1.32, r * 0.63, 1);
              b.halo.position.copy(p);
              const glow = b.halo.material,
                goal = max(b === selected ? 0.54 : 0, exp(-5 * (t - b.hit)));
              glow.opacity = dt ? glow.opacity + (goal - glow.opacity) * (1 - exp(-dt * (goal > glow.opacity ? 22 : 10))) : goal;
              b.hook.material = b === selected ? dark : gold;
            }
            for (const { a, b, coil } of links) {
              axis.subVectors(b.p, a.p);
              coil.position.copy(a.p);
              coil.scale.y = max(0.01, axis.length());
              coil.quaternion.setFromUnitVectors(up, axis.normalize());
            }
            trail.visible = recording || looping;
            trail.material.color.set(polarity === 1 ? 0x236863 : 0xa0492c);
            function display(rings, pos, sign) {
              rings.forEach((o, i) => {
                o.visible = !!pos;
                if (!pos) return;
                const phase = (t * 1.1 + i / 4) % 1;
                o.position.copy(pos);
                o.scale.setScalar(0.12 + 1.1 * (sign === 1 ? 1 - phase : phase));
                o.material.color.set(sign === 1 ? 0x075f66 : 0xb94216);
                o.material.opacity = 0.8 * sin(phase * PI);
              });
            }
            display(fields[3], orbit ? rotor : null, 1);
            display(fields[0], field, mode === 2 ? 1 : -1);
            display(fields[1], pinned?.p, pinned?.sign);
            display(fields[2], looping ? replay : null, polarity);
            const status = recording
              ? "Recording " + (time - started).toFixed(1) + " s"
              : waiting
                ? "Drag to record"
                : pinMode
                  ? "Tap to pin"
                  : mode === 1
                    ? first
                      ? "Pick a second weight"
                      : "Pick two weights"
                    : looping
                      ? "Loop " + duration.toFixed(1) + " s"
                      : kinds[selected.kind];
            info(status + " · " + links.length + (links.length === 1 ? " link · " : " links · ") + collisions + " hits");
          },
        };
      },
      ["brass", "crystal", "ceramic", "collar"],
    );
  },
});
