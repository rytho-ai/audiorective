import { t as translateLabel } from "./i18n";
import {
  source,
  nocturne,
  ac,
  session,
  mount,
  $,
  play,
  button,
  tone,
  custom,
  slide,
  sin,
  cos,
  exp,
  PI,
  max,
  abs,
  sqrt,
  clamp,
  hypot,
  c,
  T,
  round,
  loop,
  min,
  info,
} from "./stage.js";
import { studio } from "./studio.js";
function marbleAudio() {
  source(() => nocturne(false));
  const filter = ac.createBiquadFilter(),
    d = ac.createDelay(),
    wet = ac.createGain(),
    fb = ac.createGain();
  filter.connect(session);
  filter.connect(d);
  d.connect(wet).connect(session);
  d.connect(fb).connect(d);
  filter.frequency.value = 5300;
  filter.Q.value = 0.82;
  d.delayTime.value = 0.375;
  fb.gain.value = 0.29;
  wet.gain.value = 0.21;
  return { filter, wet };
}
mount({
  tip: "Drag to shape the clay. Tap to hear it, then fire a copy onto the shelf.",
  make() {
    const { filter, wet } = marbleAudio();
    function menu(label, items) {
      const select = document.createElement("select");
      select.setAttribute("aria-label", label);
      for (const item of items) select.add(new Option(item));
      $("extra").append(select);
      select.onchange = play;
      return select;
    }
    const finish = menu("Material", ["Marbled", "Jade", "Gilded", "Terracotta"]);
    const tool = menu("Tool", ["Stretch", "Dent", "Ridge", "Pinch"]);
    let cut = false,
      hollow = false,
      seam = 0;
    const cutTool = button("Slice", () => {
      cut = !cut;
      if (!cut) seam++;
      cutTool.textContent = cut ? "Join" : "Slice";
      cutTool.classList.toggle("selected", cut);
      tone(cut ? 520 : 220, 0.25, 0.12, "triangle", 0, cut ? 155 : 400);
    });
    const hollowTool = button("Hollow", () => {
      hollow = !hollow;
      hollowTool.textContent = hollow ? "Fill" : "Hollow";
      hollowTool.classList.toggle("selected", hollow);
      tone(hollow ? 260 : 410, 0.42, 0.12);
    });
    let speed = 0.21,
      twist = 0,
      edits = [],
      grip = null,
      src,
      angle = 0;
    const music = ac.createGain();
    music.connect(filter);
    music.gain.value = custom ? 0.65 : 0.16;
    const fire = button("Fire clay", () => bake());
    fire.classList.add("selected");
    fire.textContent = "Fire clay → 1";
    fire.disabled = true;
    const knock = button("Knock", () => strikeCurrent());
    knock.disabled = true;
    let bake, strikeCurrent;
    slide("Backing", 0, 100, custom ? 65 : 16, (v) => music.gain.setTargetAtTime(v / 100, ac.currentTime, 0.04));
    slide("Speed", 0, 70, 21, (v) => (speed = v / 100));
    const twistSlider = slide("Twist", -100, 100, 0, (v) => (twist = v / 68));
    button("Undo", () => {
      edits.pop();
    });
    button("Reset clay", () => {
      twist = 0;
      twistSlider.value = 0;
      edits = [];
      if (cut) cutTool.click();
      if (hollow) hollowTool.click();
      seam = 0;
    });
    return studio(({ B, world, camera, geo, add, light, environment }) => {
      world.background = new B.Color("#e0d4c3");
      world.fog = new B.Fog("#e0d4c3", 7, 15);
      camera.position.set(0, 1.32, 5.75);
      camera.lookAt(0, 0.02, 0);
      environment();
      world.add(new B.HemisphereLight(0xffedd9, 0xad6958, 1.23));
      light(0xffebda, 2.25, -5, 7, 3);
      light(0xf0f6ff, 2.8, 1, 3, -4);
      const ceramic = new B.MeshPhysicalMaterial({
        color: 0xffffff,
        vertexColors: true,
        roughness: 0.35,
        clearcoat: 0.47,
        clearcoatRoughness: 0.24,
        envMapIntensity: 0.48,
      });
      const obj = add(geo, ceramic),
        pos = geo.attributes.position,
        rest = pos.array.slice(),
        colors = [];
      const color = new B.Color();
      for (let i = 0; i < pos.count; i++) {
        let x = pos.getX(i),
          y = pos.getY(i),
          z = pos.getZ(i);
        let w = 4.5 * y + 2.7 * x + sin(x * 4 + z * 3) + 0.38 * cos(y * 6.2 - x * 3) + 0.102 * sin(y * 13 + z * 7);
        color.set("#d75e3e").lerp(new B.Color("#ffd3a0"), 0.48 + 0.46 * sin(w));
        color.lerp(new B.Color("#fff0d2"), exp(-22 * sin(w * 0.81) ** 2) * 0.65);
        color.lerp(new B.Color("#9d3928"), exp(-140 * sin(w * 1.2 + 0.41) ** 2) * 0.55);
        colors.push(...color.toArray());
      }
      geo.setAttribute("color", new B.Float32BufferAttribute(colors, 3));
      const stone = new B.MeshStandardMaterial({ color: 0xb39f8e, roughness: 0.78 });
      const bronze = new B.MeshStandardMaterial({ color: 0xaf7244, metalness: 0.77, roughness: 0.27 });
      add(new B.PlaneGeometry(90, 90), stone, 0, -1.41, 0).rotation.x = -PI / 2;
      for (let [r, y, h, m] of [
        [1.8, -1.31, 0.19, stone],
        [1.74, -1.205, 0.035, bronze],
        [1.8, -1.14, 0.119, stone],
      ])
        add(new B.CylinderGeometry(r, r, h, 96), m, 0, y, 0);
      for (let r of [1.14, 1.23, 1.52, 1.6, 1.63]) add(new B.TorusGeometry(r, 0.006, 6, 120), bronze, 0, -1.079, 0).rotation.x = PI / 2;
      for (let i = 0; i < 24; i++)
        add(
          new B.CircleGeometry(0.25 + i * 0.043, 64),
          new B.MeshBasicMaterial({ color: 0x441504, transparent: true, opacity: 0.065, depthWrite: false }),
          0,
          -1.076,
          0,
        ).rotation.x = -PI / 2;
      const shelf = [],
        markers = [],
        rings = [];
      const rotate = button("Rotate shelf", () => {
        if (shelf.length < 2) {
          $("notice").textContent = "Fire at least two pieces first.";
          return;
        }
        shelf.unshift(shelf.pop());
        shelf.forEach(({ mesh }, i) => (mesh.position.y = rings[i].position.y - mesh.geometry.boundingBox.min.y * mesh.scale.x));
        playSlot(0);
      });
      rotate.hidden = true;
      $("extra").querySelector('[aria-label="Shelf"]')?.append(rotate);
      const sliceTop = add(geo.clone(), ceramic, 0, 0, 0);
      sliceTop.visible = false;
      let next = 0,
        profile,
        flash = -5,
        stamp = "",
        hitPos,
        pending = false;
      const project = (v) => {
        const q = v.clone().project(camera);
        return { x: (q.x + 1) * 500, y: (1 - q.y) * 250 };
      };
      for (let i = 0; i < 3; i++) {
        const y = 0.79 - i * 0.94;
        add(new B.CylinderGeometry(0.56, 0.5, 0.082, 64), bronze, 2.59, y, -0.28);
        add(new B.CylinderGeometry(0.55, 0.56, 0.045, 64), stone, 2.59, y + 0.052, -0.28);
        const r = add(new B.TorusGeometry(0.46, 0.012, 8, 60), new B.MeshBasicMaterial({ color: 0xffdeb1 }), 2.59, y + 0.083, -0.28);
        r.rotation.x = PI / 2;
        rings.push(r);
        markers.push(new B.Vector3(2.59, y + 0.39, -0.28));
      }
      // Estimate the volume of the deformed mesh using signed tetrahedra.
      function measure(m) {
        const idx = geo.index.array,
          a = pos.array;
        let volume = 0;
        for (let i = 0; i < idx.length; i += 3) {
          const u = idx[i] * 3,
            v = idx[i + 1] * 3,
            w = idx[i + 2] * 3;
          volume +=
            a[u] * (a[v + 1] * a[w + 2] - a[v + 2] * a[w + 1]) +
            a[u + 1] * (a[v + 2] * a[w] - a[v] * a[w + 2]) +
            a[u + 2] * (a[v] * a[w + 1] - a[v + 1] * a[w]);
        }
        geo.computeBoundingBox();
        const size = geo.boundingBox.getSize(new B.Vector3()),
          radius = Math.cbrt(max(0.06, abs(volume) / 6));
        const aspect = size.y / sqrt(size.x * size.z);
        const irregular = clamp(((size.x * size.y * size.z) / radius ** 3 - 2) * 0.3);
        return { m, f: clamp([360, 465, 540, 288][m] / radius / aspect ** 0.44, 85, 1100), aspect, irregular, life: [1.05, 2.45, 3.1, 0.49][m] };
      }
      function tap(q, pan, edge) {
        const { f, m, aspect, life, irregular } = q;
        const modes = [1, 1.45 + 0.43 * aspect, 2.55 + irregular * 0.83, 4.3 + aspect * 0.41, 6.2 + irregular];
        modes.forEach((r, i) => {
          const strength = i ? (0.24 + edge * 0.85) * [0, 0.55, 0.36, 0.23, 0.14][i] : 1 - edge * 0.24;
          tone(f * r, life / (1 + i * 0.53), 0.24 * strength, "sine", pan);
        });
        tone(f * 4, 0.047, 0.06 + irregular * 0.04, "triangle", pan, f * 1.6);
        if (m === 2) tone(f * 1.013, life * 0.83, 0.08, "sine", pan);
      }
      function playSlot(i) {
        const a = shelf[i];
        if (!a) {
          $("notice").textContent = "Empty shelf. Press Fire clay to fill slot " + (next + 1) + ".";
          return;
        }
        $("notice").textContent = "";
        play();
        a.hit = ac.currentTime;
        tap(a.sound, 0.57, 0.52);
      }
      function keys(e) {
        if (e.repeat || e.ctrlKey || e.metaKey || e.altKey || !["Digit1", "Digit2", "Digit3"].includes(e.code)) return;
        playSlot(Number(e.code.slice(-1)) - 1);
      }
      addEventListener("keydown", keys);
      bake = () => {
        const i = next,
          old = shelf[i];
        if (old) {
          world.remove(old.mesh);
          old.mesh.geometry.dispose();
          old.mesh.material.dispose();
        }
        const mesh = add(geo.clone(), ceramic.clone(), 2.59, 0, -0.28);
        const bounds = geo.boundingBox,
          scale = (0.68 / bounds.getSize(new B.Vector3()).length()) * 1.65;
        mesh.scale.setScalar(scale);
        mesh.position.y = rings[i].position.y - bounds.min.y * scale;
        mesh.rotation.y = angle;
        shelf[i] = { mesh, sound: profile, hit: 0 };
        rotate.hidden = shelf.length < 2;
        $("tips").textContent =
          shelf.length === 3
            ? "Play keys 1–3. Rotate shelf changes their order. Replace overwrites the indicated piece."
            : "Press " + (i + 1) + " to hear this piece. Reshape the clay and fire another.";
        playSlot(i);
        next = (i + 1) % 3;
        fire.textContent = shelf.length === 3 ? "Replace " + (next + 1) : "Fire clay → " + (next + 1);
      };
      strikeCurrent = (v = new B.Vector3(0, 0, 1)) => {
        flash = ac.currentTime;
        hitPos = v.clone();
        tap(profile, clamp(v.x * 0.5, -0.6, 0.6), clamp(hypot(v.x, v.y)));
      };
      function hud() {
        c.save();
        c.font = "bold 13px monospace";
        c.textAlign = "center";
        markers.forEach((v, i) => {
          const { x, y } = project(v),
            a = shelf[i],
            heat = a ? exp(-5 * (ac.currentTime - a.hit)) : 0;
          c.fillStyle = heat > 0.12 || (!a && i === next) ? "#ffe4a6" : "#523725";
          c.beginPath();
          c.arc(x - 63, y, 13, 0, T);
          c.fill();
          c.fillStyle = heat > 0.12 || (!a && i === next) ? "#382010" : "#fff4d8";
          c.fillText(i + 1, x - 63, y + 4);
          c.fillStyle = "#483327";
          if (a) c.fillText(round(a.sound.f) + " Hz", x - 75, y + 28);
          else c.fillText(translateLabel(i === next ? "TAP TO FIRE" : "EMPTY"), x, y + 4);
        });
        c.textAlign = "left";
        c.fillStyle = "#704d37";
        c.font = "bold 13px monospace";
        c.fillText(translateLabel("RESONANCE") + "   /   " + translateLabel(finish.value.toUpperCase()), 38, 52);
        c.font = "italic 37px Georgia";
        c.fillText(round(profile.f) + " Hz", 36, 98);
        c.font = "13px monospace";
        c.fillText(translateLabel(profile.life.toFixed(2) + " s decay"), 38, 124);
        c.font = "bold 15px monospace";
        c.fillText(translateLabel("PLAY   /   1   2   3"), 38, 191);
        c.font = "15px system-ui";
        c.fillText(translateLabel(shelf.length ? "Tap a piece or press its key." : "Fire clay to fill the first slot."), 38, 215);
        const t = ac.currentTime - flash;
        if (t < 0.55 && hitPos) {
          const point = project(obj.localToWorld(hitPos.clone()));
          c.strokeStyle = "#fff0ce";
          c.lineWidth = 2;
          c.globalAlpha = 1 - t / 0.55;
          for (let i = 0; i < 3; i++) {
            c.beginPath();
            c.arc(point.x, point.y, 5 + t * 108 + i * 9, 0, T);
            c.stroke();
          }
        }
        c.restore();
      }
      let ray = new B.Raycaster();
      function down(p) {
        for (let i = 0; i < markers.length; i++) {
          const { x, y } = project(markers[i]);
          if (hypot(x - p.x, y - p.y) < 61 || hypot(x - 63 - p.x, y - p.y) < 17) {
            if (!shelf[i] && i === next) bake();
            else playSlot(i);
            return;
          }
        }
        ray.setFromCamera({ x: p.x / 500 - 1, y: 1 - p.y / 250 }, camera);
        let hit = ray.intersectObject(obj)[0];
        if (!hit) return;
        const local = obj.worldToLocal(hit.point);
        grip = { v: local.clone().normalize(), local, p, dx: 0, dy: 0, angle, tool: tool.selectedIndex };
      }
      return {
        hud,
        dispose() {
          removeEventListener("keydown", keys);
        },
        start() {
          src = loop(music);
        },
        down,
        move(p) {
          if (!grip) return;
          if (!grip.changed) {
            if (hypot(p.x - grip.p.x, p.y - grip.p.y) < 5) return;
            grip.changed = true;
            edits.push(grip);
            if (edits.length > 18) edits.shift();
          }
          grip.dx = clamp((p.x - grip.p.x) / 160, -0.88, 0.88);
          grip.dy = clamp((grip.p.y - p.y) / 160, -0.8, 0.8);
        },
        up() {
          if (grip) {
            if (grip.changed) pending = true;
            else strikeCurrent(grip.local);
          }
          grip = null;
        },
        update(dt) {
          if (!grip) angle += dt * speed;
          sliceTop.rotation.y = obj.rotation.y = angle;
          const m = finish.selectedIndex;
          if (ceramic.userData.finish !== m) {
            ceramic.userData.finish = m;
            ceramic.vertexColors = m === 0;
            ceramic.color.set([0xffffff, 0x56bca2, 0xf1ae58, 0xc65939][m]);
            ceramic.metalness = m === 2 ? 0.91 : 0;
            ceramic.clearcoat = [0.47, 0.94, 0.3, 0][m];
            ceramic.roughness = [0.35, 0.17, 0.24, 0.94][m];
            ceramic.envMapIntensity = [0.48, 0.64, 1.6, 0.12][m];
            ceramic.needsUpdate = true;
          }
          let h = 0,
            s = 0;
          for (let e of edits) {
            h += e.dy;
            s += e.dx;
          }
          let semis = clamp(round(h * 6), -9, 9);
          if (src) {
            src.params.rate.setTargetAtTime(2 ** (semis / 12), ac.currentTime, 0.08);
            filter.frequency.setTargetAtTime(clamp([4800, 3400, 7600, 1450][m] * 2 ** (s * 3), 340, 14000), ac.currentTime, 0.08);
            wet.gain.setTargetAtTime([0.12, 0.47, 0.29, 0.045][m] + abs(twist) * 0.3, ac.currentTime, 0.05);
          }
          shelf.forEach((a, i) => {
            const heat = exp(-7 * (ac.currentTime - a.hit));
            a.mesh.rotation.z = 0.055 * heat * sin(ac.currentTime * 42);
            rings[i].material.color.set(heat > 0.09 ? 0xfff7cd : 0x956c46);
            rings[i].scale.setScalar(1 + 0.21 * heat);
          });
          const key = JSON.stringify([m, twist, cut, hollow, seam, edits.map((e) => [e.v.x, e.v.y, e.v.z, e.dx, e.dy, e.tool, e.angle])]);
          if (stamp !== key) {
            stamp = key;
            for (let i = 0; i < rest.length; i += 3) {
              let x = rest[i],
                y = rest[i + 1],
                z = rest[i + 2],
                a = twist * y;
              let u = x * cos(a) + z * sin(a),
                v = z * cos(a) - x * sin(a),
                w = y;
              for (let e of edits) {
                let q = exp(-3.6 * ((x - e.v.x) ** 2 + (y - e.v.y) ** 2 + (z - e.v.z) ** 2));
                const power = min(1, hypot(e.dx, e.dy));
                if (e.tool === 0) {
                  u += q * e.dx * cos(e.angle);
                  v += q * e.dx * sin(e.angle);
                  w += q * e.dy;
                } else {
                  const band = exp(-14 * (y - e.v.y) ** 2);
                  const k = e.tool === 1 ? -0.56 * power * q : q ** 0.45 * band * power * 0.52;
                  const scale = e.tool === 3 ? 1 - 0.56 * power * band : 1 + k;
                  u *= scale;
                  v *= scale;
                  if (e.tool === 1) w += k * y;
                }
              }
              if (seam) {
                const bead = 1 + 0.12 * exp(-65 * (w - 0.26) ** 2);
                u *= bead;
                v *= bead;
              }
              if (hollow && y > 0) {
                const radius = hypot(x, z);
                w -= 1.53 * clamp(1 - (radius / 0.84) ** 3) * clamp(y * 2);
              }
              if (cut) {
                const lid = sliceTop.geometry.attributes.position;
                lid.setXYZ(i / 3, u, max(0.26, w), v);
                w = min(0.26, w);
              }
              pos.setXYZ(i / 3, u, max(-1.08, w), v);
            }
            pos.needsUpdate = true;
            geo.computeVertexNormals();
            geo.computeBoundingSphere();
            let base = 0;
            for (let i = 1; i < pos.array.length; i += 3) base = min(base, pos.array[i]);
            obj.position.y = -1.079 - base;
            sliceTop.visible = cut;
            if (cut) {
              const lid = sliceTop.geometry;
              lid.attributes.position.needsUpdate = true;
              lid.computeVertexNormals();
              lid.computeBoundingSphere();
              sliceTop.position.set(0.39, obj.position.y + 0.37, 0);
            }
            profile = measure(m);
            if (hollow) {
              profile.f *= 0.76;
              profile.life *= 1.63;
            }
            if (seam) profile.f *= 0.93;
            fire.disabled = knock.disabled = false;
          }
          if (pending) {
            pending = false;
            strikeCurrent();
          }
          info(round(profile.f) + " Hz · " + shelf.length + " / 3 fired");
        },
      };
    }, "porcelain");
  },
});
