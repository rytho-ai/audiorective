import { playSound } from "@audiorective/core";
import { Clock } from "@audiorective/clock";
import {
  mount,
  ac,
  round,
  random,
  sin,
  T,
  exp,
  abs,
  min,
  button,
  $,
  stage,
  session,
  play,
  chime,
  out,
  floor,
  tone,
  max,
  cos,
  clamp,
  sqrt,
  hypot,
  seq,
  PI,
  bus,
  loop,
  info,
} from "./stage.js";
import { studio } from "./studio.js";
mount({
  tip: "Choose a creature and tap the grass to plant it. Drag it to change distance and direction.",
  make() {
    const names = [
      "Bellflower",
      "Mooncap",
      "Bird",
      "Tree frog",
      "Starflower",
      "Firefly",
      "Jellyfish",
      "Kick Crab",
      "Log Drum",
      "Seed Shaker",
      "Remove",
    ];
    const palette = [0xc699ff, 0xff7546, 0xffb532, 0x9fda4b, 0xff8aa7, 0xffef65, 0x76d6ff, 0xff6043, 0xce7733, 0x24bda5];
    const firstDrum = 7,
      remove = names.length - 1;
    // Synthesize each strike once. A short pitch dive gives the kick its attack.
    const drums = [0.52, 0.28, 0.15].map((duration, k) => {
      const sound = ac.createBuffer(1, round(ac.sampleRate * duration), ac.sampleRate);
      const samples = sound.getChannelData(0);
      let previous = 0;
      for (let i = 0; i < samples.length; i++) {
        const t = i / ac.sampleRate,
          noise = random() * 2 - 1;
        const strike = (noise - previous) * 0.5;
        previous = noise;
        const body =
          k === 0
            ? sin(T * (57 * t + 2.5 * (1 - exp(-55 * t)))) * exp(-10 * t) + strike * 0.22 * exp(-155 * t)
            : k === 1
              ? (sin(T * 298 * t) + 0.45 * sin(T * 697 * t)) * exp(-23 * t) + strike * 0.48 * exp(-110 * t)
              : strike * (exp(-32 * t) + 0.46 * exp(-58 * abs(t - 0.043)));
        samples[i] = body * min(1, t * 800, (duration - t) * 150);
      }
      return sound;
    });
    let selected = 0,
      night = false,
      list = [],
      step = 0;
    let listening = false,
      near = false,
      earX = 0,
      earZ = 2.25,
      weather = 0,
      refresh = () => {};
    const drops = [];
    const arrangeTip = stage.getAttribute("aria-label");
    const listen = button("Listen", () => setListening(!listening));
    const zoom = button("Walk in", () => {
      near = !near;
      setListening(true);
    });
    function setListening(on) {
      listening = on;
      if (!on) near = false;
      $("tips").textContent = on
        ? "Drag or use the arrow keys to move your listening position. Choose Arrange to edit the band."
        : selected === remove
          ? "Tap a creature to remove it. Choose Done to plant again."
          : arrangeTip;
      stage.setAttribute("aria-label", $("tips").textContent);
      listen.textContent = on ? "Arrange" : "Listen";
      listen.classList.toggle("selected", on);
      zoom.textContent = near ? "Wide view" : "Walk in";
      erase.classList.toggle("selected", !on && selected === remove);
      erase.textContent = selected === remove ? "Done" : "Remove";
      creature.hidden = on || selected === remove;
      erase.hidden = on;
      refresh();
    }
    const sky = document.createElement("select");
    sky.setAttribute("aria-label", "Weather");
    for (const name of ["Clear", "Rain", "Wind"]) sky.add(new Option(name));
    $("extra").append(sky);
    const ambience = ac.createGain(),
      air = ac.createBiquadFilter();
    const noise = ac.createBuffer(1, ac.sampleRate * 3, ac.sampleRate);
    const samples = noise.getChannelData(0);
    for (let i = 0; i < samples.length; i++) samples[i] = random() * 2 - 1;
    ambience.gain.value = 0;
    air.type = "bandpass";
    air.Q.value = 0.65;
    air.connect(ambience).connect(session);
    sky.onchange = () => {
      play();
      weather = sky.selectedIndex;
      ambience.gain.setTargetAtTime([0, 0.032, 0.095][weather], ac.currentTime, 0.24);
      air.frequency.setTargetAtTime(weather === 1 ? 3300 : 440, ac.currentTime, 0.12);
    };
    const creature = document.createElement("select");
    creature.setAttribute("aria-label", "Creature");
    for (const [label, start, end] of [
      ["Voices", 0, firstDrum],
      ["Drums", firstDrum, remove],
    ]) {
      const group = document.createElement("optgroup");
      group.label = label;
      names.slice(start, end).forEach((name) => group.append(new Option(name)));
      creature.append(group);
    }
    creature.onchange = () => {
      play();
      selected = creature.selectedIndex;
      setListening(false);
    };
    $("extra").append(creature);
    const erase = button("Remove", () => {
      selected = selected === remove ? creature.selectedIndex : remove;
      setListening(false);
    });
    let season = 0,
      cycling = false,
      nextSky = 0;
    // A long step and a short one share each beat. The season and the time of day set the tempo.
    const LONG = 1.09;
    const tempo = () => 30 / ([1, 0.91, 1.07, 1.17][season] * (night ? 0.421 : 0.31));
    const transport = new Clock({ context: ac, bpm: tempo(), lookAhead: 0.28 });
    transport.attach({ schedule });
    // Steps already queued keep their times, so the new tempo starts where the look-ahead ends.
    const retime = () => transport.bpm.setValueAtTime(tempo(), ac.currentTime + transport.lookAhead.value);
    const seasons = ["Spring", "Summer", "Autumn", "Winter"];
    const seasonMenu = document.createElement("select");
    seasonMenu.setAttribute("aria-label", "Season");
    seasons.forEach((name) => seasonMenu.add(new Option(name)));
    $("extra").append(seasonMenu);
    seasonMenu.onchange = () => {
      play();
      season = seasonMenu.selectedIndex;
      retime();
      chime(9 - season);
    };
    function sunset() {
      night = !night;
      daylight.textContent = night ? "Day" : "Night";
      if (!night && cycling) {
        season = (season + 1) % 4;
        seasonMenu.selectedIndex = season;
      }
      retime();
      nextSky = ac.currentTime + 12;
    }
    const daylight = button("Night", () => {
      sunset();
      chime(night ? 3 : 8);
    });
    button("Cycle seasons", (b) => {
      cycling = !cycling;
      nextSky = ac.currentTime + 12;
      b.textContent = cycling ? "Hold season" : "Cycle seasons";
      b.classList.toggle("selected", cycling);
    });
    const echo = ac.createDelay(),
      send = ac.createGain(),
      feed = ac.createGain();
    echo.delayTime.value = 0.32;
    send.gain.value = 0.18;
    feed.gain.value = 0.32;
    session.connect(echo);
    echo.connect(feed).connect(echo);
    echo.connect(send).connect(out);
    // Eight-bar phrases, eight steps to a bar.
    const chords = [
      [48, 55, 59, 62, 64],
      [47, 55, 59, 62, 67],
      [45, 52, 55, 60, 64],
      [41, 48, 55, 57, 64],
      [50, 57, 60, 64, 65],
      [52, 55, 59, 62, 67],
      [41, 53, 57, 60, 67],
      [43, 50, 57, 60, 62],
    ];
    let bar = 0;
    function sing(a, vol = 1, delay = 0) {
      const chord = chords[bar],
        degree = ((a.note + floor(step / 16)) % 4) + 1;
      const f = 440 * 2 ** ((chord[degree] + (a.note > 7 ? 12 : 0) - (night ? 5 : 0) - 69) / 12);
      const v = vol * 0.098;
      a.hits.push(ac.currentTime + delay);
      if (a.k >= firstDrum) {
        const pitch = (a.note - 6) * (a.k === 7 ? 0.65 : 1.6) - (night ? 2 : 0);
        const velocity = v * (a.k === 7 ? 3.2 : a.k === 8 ? 1.38 : 1.25);
        playSound(ac, drums[a.k - firstDrum], a.volume, { when: ac.currentTime + delay, velocity, pitch, duration: Infinity });
        return;
      }
      function voice(r, d, amp, offset = 0, end = 0, type = "sine") {
        tone(f * r, d, v * amp, type, 0, f * end, delay + offset, a.volume);
      }
      switch (a.k) {
        case 0:
          voice(2, 1.55, 0.92);
          voice(4.01, 0.38, 0.23);
          break;
        case 1:
          voice(0.5, 0.85, 1.24);
          voice(1, 0.24, 0.37, 0, 0, "triangle");
          break;
        case 2:
          voice(2, 0.18, 0.65, 0, 2.25);
          voice(2.25, 0.42, 0.5, 0.13, 2);
          break;
        case 3:
          voice(1, 0.19, 0.74, 0, 0.5, "triangle");
          voice(0.5, 0.24, 0.65, 0.12);
          break;
        case 4:
          voice(1, 1.48, 0.72);
          voice(1.5, 1.16, 0.41, 0.09);
          voice(2, 1.2, 0.36, 0.18);
          break;
        case 5:
          voice(3, 0.59, 0.38);
          voice(2, 0.82, 0.39, 0.21);
          break;
        case 6:
          voice(1, 2.5, 0.74);
          voice(1.003, 2.7, 0.61);
          voice(2, 1.5, 0.21);
      }
    }
    function schedule(window) {
      for (const click of transport.clicks(window, { pulse: 0.5 })) {
        const beat = click.pulse,
          at = click.when + (beat % 2 ? ((LONG - 1) * 30) / transport.bpm.valueAtTime(click.when) : 0),
          delay = max(0, at - ac.currentTime);
        step = click.bar * 8 + beat;
        if (cycling && at >= nextSky) sunset();
        bar = (click.bar + season * 2) % 8;
        const chord = chords[bar];
        if (weather === 1) {
          const x = sin(step * 2.7) * 1.02 - 1.58,
            z = 1.59 + 0.48 * cos(step * 4.7);
          drops.push({ x, z, at });
          tone(
            beat % 2 ? 1370 : 872,
            0.13,
            beat % 2 ? 0.034 : 0.061,
            "sine",
            clamp((x - (listening ? earX : 0)) / 5, -1, 1),
            beat % 2 ? 870 : 580,
            delay,
          );
        }
        const singers = list.filter((a) => a.k < firstDrum);
        if (singers.length && beat === 0) {
          const root = 440 * 2 ** ((chord[0] - 69 - (night ? 5 : 0)) / 12);
          tone(root / 2, 3.25, 0.16, "sine", 0, 0, delay);
          chord
            .slice(1)
            .forEach((n, j) => tone(440 * 2 ** ((n - 69 - (night ? 5 : 0)) / 12), 3.6, 0.038, "sine", j * 0.31 - 0.46, 0, delay + j * 0.043));
        }
        // Drums repeat on the back half of the bar. Keep them out of melodic echoes.
        const hits = list.filter((a) => a.k >= firstDrum && (beat - a.phase) % (a.k === 9 ? 2 : 4) === 0);
        for (const a of hits) sing(a, (beat === a.phase ? 1 : 0.74) / sqrt(hits.filter((b) => b.k === a.k).length), delay);
        const notes = singers.filter((a) => a.phase === beat || (a.k === (night ? 5 : 2) && a.phase === (step + 4) % 8 && bar % 2));
        for (const a of notes) sing(a, (beat % 2 ? 0.76 : 1) / sqrt(notes.length), delay);
        for (const a of singers)
          if (!notes.includes(a) && notes.some((b) => hypot(a.startX - b.startX, a.startZ - b.startZ) < 1.16)) sing(a, 0.32, delay + 0.105);
        // A species answers another across the island. Movement stays spatial only.
        if (notes.length && beat % [4, 2, 4, 8][season] === 0) {
          const lead = notes[0],
            others = singers.filter((a) => a.k !== lead.k && !notes.includes(a));
          if (others.length) {
            const reply = others[(bar + season) % others.length];
            sing(reply, 0.65, delay + [0.22, 0.15, 0.26, 0.37][season]);
          }
        }
      }
    }
    return studio(({ B, world, camera, add, light }) => {
      camera.position.set(0, 5.45, 9.4);
      camera.lookAt(0, 0.1, 0);
      const sun = light(0xffe6bf, 2.3, -4, 6, 4),
        moon = light(0xa1bdff, 1, 4, 5, -5);
      const hemi = new B.HemisphereLight(0xfff9ef, 0x7d93f9, 1.5);
      world.add(hemi);
      const sphere = new B.SphereGeometry(1, 20, 14),
        cone = new B.ConeGeometry(1, 1, 12);
      const materials = new Map();
      function mat(z) {
        if (!materials.has(z)) materials.set(z, new B.MeshStandardMaterial({ color: z, roughness: 0.71 }));
        return materials.get(z);
      }
      function ball(parent, z, x, y, d, w, h = w, l = w) {
        const obj = add(sphere, mat(z), x, y, d, parent);
        obj.scale.set(w, h, l);
        return obj;
      }
      const petals = Array.from({ length: 64 }, () => ball(world, 0xffb6bd, 0, 0, 0, 0.042, 0.014, 0.028));
      const clouds = [];
      for (const [x, y, z] of [
        [-6, 0.65, -4],
        [5, 1.2, -5],
        [-4, 1.65, -6],
        [7, -1, -4],
      ]) {
        const cloud = new B.Group();
        world.add(cloud);
        cloud.position.set(x, y, z);
        clouds.push(cloud);
        for (let i = -2; i <= 2; i++) ball(cloud, 0xfff4de, i * 0.42, 0.11 * cos(i * 2), 0, 0.58, 0.46 - 0.11 * abs(i), 0.44);
      }
      let land = ball(world, 0x84b976, 0, -0.64, 0, 5.45, 0.78, 3.64);
      ball(world, 0x366d62, 0, -0.95, 0, 5.33, 0.97, 3.55);
      ball(world, 0x384e58, 0, -1.23, 0, 5.16, 1.04, 3.45);
      function ground(x, z) {
        return -0.64 + 0.78 * sqrt(max(0, 1 - (x / 5.45) ** 2 - (z / 3.64) ** 2));
      }
      // Drape the shoreline and water over the island, including the slope at the front.
      const pond = (x, z) => hypot((x + 1.58) / 1.32, (z - 1.59) / 0.86);
      function lake(r, color, h) {
        const geo = new B.CircleGeometry(1, 64),
          p = geo.attributes.position;
        for (let i = 0; i < p.count; i++) {
          const x = -1.58 + p.getX(i) * 1.32 * r,
            z = 1.59 - p.getY(i) * 0.86 * r;
          p.setXYZ(i, x, ground(x, z) + h, z);
        }
        geo.computeVertexNormals();
        add(geo, new B.MeshStandardMaterial({ color, roughness: 0.24 }), 0, 0, 0);
      }
      lake(1.07, 0xe4ca89, 0.026);
      lake(1, 0x359fa7, 0.047);
      lake(0.81, 0x217b95, 0.062);
      for (let i = 0; i < 12; i++) {
        const a = i * 2.4,
          x = -1.58 + 1.34 * cos(a),
          z = 1.59 + 0.88 * sin(a);
        ball(world, i % 2 ? 0x82968d : 0xcca880, x, ground(x, z) + 0.04, z, 0.11, 0.085, 0.14);
      }
      for (let i = 0; i < 5; i++) {
        const x = -2.42 + 0.23 * i,
          z = 1.27 + 0.15 * sin(i * 7);
        ball(world, 0x91c94f, x, ground(x, z) + 0.09, z, 0.14, 0.016, 0.14);
        if (i === 1) ball(world, 0xffb5ce, x, ground(x, z) + 0.14, z, 0.089, 0.09, 0.07);
      }
      const ripple = seq(8, () =>
        add(new B.TorusGeometry(1, 0.025, 5, 36), new B.MeshBasicMaterial({ color: 0xcbffff, transparent: true, depthWrite: false })),
      );
      const rainData = new Float32Array(360 * 6),
        rainGeo = new B.BufferGeometry();
      rainGeo.setAttribute("position", new B.BufferAttribute(rainData, 3));
      const rain = new B.LineSegments(rainGeo, new B.LineBasicMaterial({ color: 0xd8faff, transparent: true, opacity: 0.55 }));
      rain.frustumCulled = false;
      world.add(rain);
      const pollen = new B.BufferGeometry();
      const specks = new Float32Array(160 * 3);
      for (let i = 0; i < specks.length; i += 3) {
        specks[i] = random() * 16 - 8;
        specks[i + 1] = random() * 4 - 0.2;
        specks[i + 2] = random() * 6 - 5;
      }
      pollen.setAttribute("position", new B.BufferAttribute(specks, 3));
      const motes = new B.Points(pollen, new B.PointsMaterial({ color: 0xffec99, size: 0.044, transparent: true, depthWrite: false }));
      world.add(motes);
      const listener = new B.Group();
      world.add(listener);
      const sunGold = new B.MeshBasicMaterial({ color: 0xffe396 });
      const arch = add(new B.TorusGeometry(0.24, 0.037, 8, 32, PI), sunGold, 0, 0.56, 0, listener);
      for (const side of [-1, 1]) ball(listener, 0x363553, side * 0.223, 0.52, 0, 0.092, 0.145, 0.11);
      const foot = add(new B.TorusGeometry(0.34, 0.021, 6, 40), sunGold, 0, 0.1, 0, listener);
      foot.rotation.x = PI / 2;
      const aim = new B.Vector3(0, 0.1, 0),
        eye = new B.Vector3();
      for (let j = 0; j < 48; j++) {
        let a = (T * j) / 48,
          r = 1 - 0.036 * sin(j * 14),
          x = 5.14 * r * cos(a),
          z = 3.39 * r * sin(a);
        ball(world, j % 3 ? 0x568e64 : 0x729c57, x, ground(x, z) - 0.16, z, 0.34, 0.25, 0.36);
        if (z < -1.6 && j % 2) {
          for (let i = 0; i < 3; i++)
            add(cone, mat([0x246059, 0x35806a, 0x59a179][i]), x, 0.13 + i * 0.32 + sin(j) * 0.22, z).scale.set(
              0.55 - i * 0.1,
              1.32 - i * 0.19,
              0.55 - i * 0.1,
            );
        }
      }
      const grass = new B.InstancedMesh(cone, mat(0x58834a), 480),
        g = new B.Object3D();
      world.add(grass);
      for (let j = 0; j < 480; j++) {
        let a = j * 2.39996,
          r = sqrt(random()) * 0.95,
          x = r * 5.4 * cos(a),
          z = r * 3.6 * sin(a);
        g.position.set(x, ground(x, z) + 0.047, z);
        g.scale.set(0.034, pond(x, z) < 1.1 ? 0 : 0.12 + random() * 0.13, 0.04);
        g.rotation.z = sin(a) * 0.49;
        g.updateMatrix();
        grass.setMatrixAt(j, g.matrix);
      }
      function spatial(a) {
        const dx = a.x - earX,
          dz = a.z - earZ;
        const pan = listening ? dx / sqrt(dx * dx + 0.42 * dz * dz + 0.84) : a.x / 4.9;
        const volume = listening ? 1.52 / (1 + 0.23 * (dx * dx + dz * dz)) : 0.88 + 0.095 * a.z;
        a.pan.pan.setTargetAtTime(clamp(pan, -1, 1), ac.currentTime, 0.022);
        a.volume.gain.setTargetAtTime(volume, ac.currentTime, 0.03);
      }
      refresh = () => list.forEach(spatial);
      function walk(p) {
        if (near) {
          const dx = (p.x - 500) / 470,
            dz = (p.y - 250) / 227;
          const r = max(1, hypot(dx, dz));
          earX = (dx * 5.05) / r;
          earZ = (dz * 3.22) / r;
        } else {
          ray.setFromCamera({ x: p.x / 500 - 1, y: 1 - p.y / 250 }, camera);
          const pos = ray.intersectObject(land)[0]?.point;
          if (!pos) return;
          earX = pos.x;
          earZ = pos.z;
        }
        refresh();
      }
      function place(a, x, z) {
        const y = ground(x, z);
        a.x = x;
        a.z = z;
        a.root.position.set(x, y, z);
        a.shade.position.set(x, y + 0.009, z);
        a.shade.quaternion.setFromUnitVectors(
          new B.Vector3(0, 0, 1),
          new B.Vector3((x * 0.78) / 5.45 ** 2, max(0.08, y + 0.64) / 0.78, (z * 0.78) / 3.64 ** 2).normalize(),
        );
        // Move ringing notes and scheduled strikes through the same stereo channel.
        spatial(a);
      }
      function plant(x, z, k) {
        if (list.length >= 32) return;
        const root = new B.Group();
        world.add(root);
        const shade = add(
          new B.CircleGeometry(0.45, 32),
          new B.MeshBasicMaterial({ color: 0x17332c, transparent: true, opacity: 0.18, depthWrite: false }),
          x,
          ground(x, z) + 0.009,
          z,
        );
        const a = { shade, root, k, hits: [], hit: -4, wings: [], volume: ac.createGain(), pan: bus(x / 4.9) };
        // The original planting positions define the score, including call and response.
        a.startX = x;
        a.startZ = z;
        a.note = clamp(round(6 - z * 1.16), 2, 10);
        a.phase = clamp(floor(((x + 5.5) / 11) * 8), 0, 7);
        a.volume.connect(a.pan);
        place(a, x, z);
        list.push(a);
        let y = [0.99, 0.48, 1.32, 0.37, 0.85, 1.7, 1.18, 0.53, 0.63, 0.66][k],
          col = palette[k];
        const b = (color, x, h, z, w, r, l) => ball(root, color, x, h, z, w, r, l);
        if (k === 5) {
          a.lantern = add(sphere, new B.MeshBasicMaterial({ color: 0xffec61, transparent: true, opacity: 0, depthWrite: false }), 0, y, 0, root);
          a.lantern.scale.setScalar(0.46);
        }
        if (k === 0 || k === 4) {
          b(0x23534a, 0, y / 2, 0, 0.045, y / 2, 0.045);
          for (let s of [-1, 1]) b(0x337956, s * 0.13, 0.33 + s * 0.08, 0, 0.18, 0.073, 0.09).rotation.z = s * 0.58;
          if (k === 0) {
            b(col, 0, y - 0.05, 0, 0.29, 0.36, 0.26);
            for (let i = -1; i <= 1; i++) b(col, i * 0.22, y - 0.26, 0, 0.16, 0.15, 0.26);
            b(0xffcc60, 0, y - 0.4, 0, 0.09);
          } else
            for (let i = 0; i < 7; i++) {
              let t = (T * i) / 7;
              const petal = b(col, 0.29 * cos(t), y + 0.29 * sin(t), 0, 0.19, 0.115, 0.13);
              petal.rotation.z = t;
              (a.petals ??= []).push(petal);
            }
          if (k === 4) b(0xffde69, 0, y, 0.04, 0.245);
        } else if (k === 1) {
          b(0xffebc7, 0, 0.33, 0, 0.28, 0.37, 0.25);
          b(col, 0, 0.68, 0, 0.48, 0.28, 0.46);
          for (let i = 0; i < 5; i++) b(0xffe7ae, 0.32 * cos((T * i) / 5), 0.858, 0.31 * sin((T * i) / 5), 0.079, 0.038, 0.08);
          y = 0.38;
        } else if (k === 2 || k === 5) {
          b(col, 0, y, 0, 0.35, 0.29, 0.28);
          for (let i of [-1, 1]) a.wings.push(b(k === 2 ? 0xe27536 : 0xfff9c7, i * 0.34, y + 0.09, 0, 0.25, 0.086, 0.16));
          if (k === 2) b(0xff7132, 0, y - 0.016, 0.293, 0.127, 0.066, 0.123);
        } else if (k === 3) {
          b(col, 0, y, 0, 0.43, 0.298, 0.35);
          b(0xffe790, 0, 0.235, 0.19, 0.318, 0.18, 0.17);
          for (let s of [-1, 1]) {
            b(col, s * 0.34, 0.16, 0, 0.19, 0.18, 0.25);
            b(col, s * 0.21, 0.586, 0.09, 0.14);
          }
        } else if (k >= firstDrum) {
          b(col, 0, y, 0, 0.37, 0.32, 0.29);
          a.sticks = [];
          for (const side of [-1, 1]) {
            b(col, side * 0.24, 0.14, 0.04, 0.17, 0.11, 0.19);
            if (k === 7) b(col, side * 0.25, y + 0.25, 0, 0.11, 0.16, 0.09);
            if (k === 8) b(0x65a849, side * 0.13, y + 0.32, 0, 0.19, 0.075, 0.09).rotation.z = side * 0.6;
            const stick = b(0x784327, side * 0.36, 0.45, 0.34, 0.035, 0.22, 0.035);
            stick.rotation.z = -side * 0.52;
            const tip = b(k === 9 ? 0xffbc31 : col, side * 0.46, 0.62, 0.34, 0.122, k === 9 ? 0.2 : 0.12, 0.12);
            a.sticks.push({ stick, tip });
          }
          if (k !== 9) {
            b(k === 7 ? 0x93313e : 0x75442c, 0, 0.2, 0.45, 0.41, 0.16, 0.25);
            b(0xffc366, 0, 0.314, 0.45, 0.42, 0.055, 0.26);
            a.skin = b(0xffedbc, 0, 0.34, 0.45, 0.36, 0.048, 0.22);
          } else {
            b(0xffe891, 0, 0.36, 0.1, 0.27, 0.24, 0.23);
            b(0x287c51, 0, 1, 0, 0.072, 0.17, 0.075).rotation.z = 0.55;
          }
        } else {
          b(col, 0, y, 0, 0.46, 0.39, 0.43);
          for (let i = -2; i <= 2; i++) b(i % 2 ? 0x72ade5 : 0xaca1eb, i * 0.135, y - 0.39, 0.05, 0.053, 0.37 + 0.065 * cos(i * 3), 0.052);
        }
        for (let i of [-1, 1])
          b(0x152331, i * (k === 3 ? 0.21 : 0.11), y + (k === 3 ? 0.26 : 0.075), k === 3 ? 0.212 : k === 6 ? 0.404 : 0.258, 0.042, 0.059, 0.038);
        a.mouth = b(0x522a2b, 0, y - 0.054, k === 6 ? 0.437 : k === 3 ? 0.355 : 0.301, 0.056, 0.019, 0.038);
        a.ring = add(
          new B.TorusGeometry(0.45, 0.014, 6, 40),
          new B.MeshBasicMaterial({ color: 0xffe797, transparent: true, depthWrite: false }),
          0,
          0.05,
          0,
          root,
        );
        a.ring.rotation.x = PI / 2;
        return a;
      }
      [
        [-4.13, 1.08, 7],
        [-2.16, 0.12, 8],
        [-0.32, 2.66, 9],
        [-4, 0.15, 2],
        [-3, 1.29, 1],
        [-2.2, -1.3, 0],
        [-1.53, 1.82, 3],
        [-0.67, -0.4, 4],
        [0.5, 1.65, 1],
        [1.1, -1.55, 5],
        [2.1, 0.58, 6],
        [3, -1.28, 2],
        [3.55, 1.25, 0],
        [4.45, -0.42, 3],
      ].forEach((q) => plant(...q));
      const ray = new B.Raycaster();
      let held = null;
      const arrows = new Set();
      function press(e) {
        if (!listening || e.altKey || e.ctrlKey || e.metaKey || !["ArrowRight", "ArrowLeft", "ArrowUp", "ArrowDown"].includes(e.key)) return;
        if (e.target.matches("input,select")) return;
        e.preventDefault();
        arrows.add(e.key);
      }
      const release = (e) => arrows.delete(e.key),
        stop = () => arrows.clear();
      addEventListener("keydown", press);
      addEventListener("keyup", release);
      addEventListener("blur", stop);
      return {
        start() {
          loop(air, noise);
          transport.play();
        },
        dispose() {
          transport.dispose();
          removeEventListener("keydown", press);
          removeEventListener("keyup", release);
          removeEventListener("blur", stop);
        },
        down(p) {
          if (listening) {
            walk(p);
            return;
          }
          ray.setFromCamera({ x: p.x / 500 - 1, y: 1 - p.y / 250 }, camera);
          const hit = ray
            .intersectObjects(
              list.map((a) => a.root),
              true,
            )
            .find((i) => i.object.geometry.type !== "TorusGeometry");
          if (hit) {
            const a = list.find((a) => a.root === hit.object.parent);
            if (selected === remove) {
              a.pan.disconnect();
              a.volume.disconnect();
              world.remove(a.root, a.shade);
              list.splice(list.indexOf(a), 1);
              a.lantern?.material.dispose();
              for (const mesh of [a.shade, a.ring]) {
                mesh.geometry.dispose();
                mesh.material.dispose();
              }
            } else {
              held = { a, p, offset: hit.point.clone().sub(a.root.position), moving: false };
            }
            return;
          }
          const pos = ray.intersectObject(land)[0]?.point;
          if (pos && selected !== remove) {
            let a = plant(pos.x, pos.z, selected);
            if (a) sing(a);
          }
        },
        move(p) {
          if (listening) {
            walk(p);
            return;
          }
          if (!held || (!held.moving && hypot(p.x - held.p.x, p.y - held.p.y) < 6)) return;
          held.moving = true;
          const { a, offset } = held;
          ray.setFromCamera({ x: p.x / 500 - 1, y: 1 - p.y / 250 }, camera);
          // Keep the grabbed point under the pointer as the terrain slopes away.
          const { origin, direction } = ray.ray;
          let x = a.x,
            z = a.z;
          for (let i = 0; i < 4; i++) {
            const d = (ground(x, z) + offset.y - origin.y) / direction.y;
            x = origin.x + d * direction.x - offset.x;
            z = origin.z + d * direction.z - offset.z;
            const limit = max(1, hypot(x / 5.12, z / 3.32));
            x /= limit;
            z /= limit;
          }
          place(a, x, z);
        },
        up() {
          if (held && !held.moving) sing(held.a);
          held = null;
        },
        update(dt, t) {
          if (listening && arrows.size) {
            earX += dt * 3.5 * (arrows.has("ArrowRight") - arrows.has("ArrowLeft"));
            earZ += dt * 3.5 * (arrows.has("ArrowDown") - arrows.has("ArrowUp"));
            const limit = max(1, hypot(earX / 5.14, earZ / 3.29));
            earX /= limit;
            earZ /= limit;
            refresh();
          }
          listener.visible = listening;
          listener.position.set(earX, ground(earX, earZ) + 0.06, earZ);
          arch.position.y = 0.56 + 0.017 * sin(t * 5);
          foot.scale.setScalar(1.12 + 0.14 * sin(t * 5));
          const k = 1 - exp(-dt * 4.2);
          camera.position.lerp(near ? eye.set(earX * 0.91, 2.52, earZ + 4.07) : eye.set(0, 5.45, 9.4), k);
          aim.lerp(near ? eye.set(earX * 0.91, 0.48, earZ - 0.62) : eye.set(0, 0.1, 0), k);
          camera.lookAt(aim);
          const gust = weather === 2 ? sin(2.5 * t) * 0.6 + 0.95 : 0;
          if (weather === 2) air.frequency.setTargetAtTime(350 + gust * 330, ac.currentTime, 0.11);
          if (gust || grass.userData.wind) {
            const transforms = grass.instanceMatrix.array;
            for (let i = 0; i < 480; i++) {
              const h = transforms[16 * i + 5];
              transforms[16 * i + 4] = -h * (Math.tan(sin(i) * 0.49) + 0.66 * gust * (1 + 0.36 * sin(t * 4 + i * 0.11)));
            }
            grass.userData.wind = gust;
            grass.instanceMatrix.needsUpdate = true;
          }
          clouds.forEach((cloud, i) => (cloud.position.x += dt * (0.27 + gust) * cos(0.42 * t + i * 1.74)));
          motes.visible = night && weather !== 1;
          motes.position.set(0.21 * sin(0.7 * t), 0.18 * sin(t * 0.97), 0);
          motes.material.opacity = 0.68 + 0.21 * sin(t * 1.35);
          rain.visible = weather === 1;
          if (rain.visible) {
            for (let i = 0; i < rainData.length; i += 6) {
              const x = sin(i * 2.79) * 5.9,
                z = sin(i * 1.29) * 3.45,
                y = 4.5 - ((t * 5.8 + i * 0.38) % 4.4);
              rainData[i] = x;
              rainData[i + 1] = y;
              rainData[i + 2] = z;
              rainData[i + 3] = x - 0.031;
              rainData[i + 4] = y - 0.17;
              rainData[i + 5] = z;
            }
            rainGeo.attributes.position.needsUpdate = true;
          }
          while (drops.length && drops[0].at < ac.currentTime - 0.94) drops.shift();
          ripple.forEach((o, i) => {
            const d = drops[i];
            o.visible = !!d && ac.currentTime >= d.at;
            if (!o.visible) return;
            const age = ac.currentTime - d.at;
            o.position.set(d.x, ground(d.x, d.z) + 0.105, d.z);
            o.rotation.x = -PI / 2;
            o.scale.setScalar(0.04 + age * 0.35);
            o.material.opacity = 0.88 * (1 - age);
          });
          world.background ??= new B.Color(0xffdfbd);
          land.material.color.lerp(new B.Color([0x84b976, 0x60ad67, 0xc18a4a, 0xe3f5ff][season]), 1 - exp(-dt * 3));
          petals[0].material.color.set([0xffb6bd, 0xffed85, 0xf06321, 0xffffff][season]);
          petals.forEach((o, i) => {
            const h = (i * 0.618 + t * (season === 1 ? 0.06 : 0.14)) % 1;
            o.position.set(5 * sin(i * 8.13) + 0.65 * cos(i + t), season === 1 ? 0.42 + 0.28 * sin(t + i) : 4 - 4.1 * h, 3 * cos(i * 2.72));
            o.rotation.set(i + t, t * 2, i + t * 0.74);
          });
          world.background.lerp(
            new B.Color(night ? 0x15152e : weather === 1 ? 0x95b5cc : [0xffdfbd, 0x9adffc, 0xffbc82, 0xcbd8ee][season]),
            1 - exp(-dt * 3),
          );
          sun.intensity = night ? 0.22 : weather === 1 ? 1.25 : 2.35;
          moon.intensity = night ? 3 : 1.2;
          hemi.intensity = night ? 0.69 : 1.58;
          for (let k of [0, 4, 5, 6])
            if (materials.has(palette[k]))
              mat(palette[k])
                .emissive.copy(mat(palette[k]).color)
                .multiplyScalar(night ? 0.68 : 0);
          for (let a of list) {
            while (a.hits.length && a.hits[0] <= ac.currentTime) a.hit = a.hits.shift();
            const elapsed = ac.currentTime - a.hit;
            const h = a.sticks ? exp(-12 * elapsed) : sin(PI * clamp(elapsed / 0.42)) ** 2;
            if (a.sticks) {
              a.sticks.forEach(({ stick, tip }, i) => {
                const hit = h * (a.skin ? 1 : i ? 1 : -1);
                stick.position.y = 0.45 - 0.18 * hit;
                tip.position.y = 0.62 - 0.23 * hit;
                tip.position.x = (i ? 1 : -1) * (0.46 - 0.17 * hit);
                stick.rotation.z = (i ? 1 : -1) * (-0.52 + 0.86 * hit);
              });
              if (a.skin) a.skin.scale.y = 0.048 - 0.03 * h;
            }
            a.root.position.y = ground(a.x, a.z) + ([2, 5, 6].includes(a.k) ? 0.11 * sin(t * 2 + a.x) : 0) + h * (a.sticks ? -0.04 : 0.18);
            if (pond(a.x, a.z) < 1) a.root.position.y += 0.08;
            if (a.petals) for (const petal of a.petals) petal.scale.x = 0.19 + 0.12 * h;
            if (a.lantern) {
              a.lantern.material.opacity = (night ? 0.16 : 0.03) + h * 0.21;
              a.lantern.scale.setScalar(0.43 + h * 0.23);
            }
            a.shade.material.opacity = 0.2 - h * 0.12;
            a.root.rotation.z = 0.076 * sin(t * 2 + a.x) - gust * 0.11;
            if (a.sticks) a.root.scale.set(1 + 0.1 * h, 1 - 0.14 * h, 1 + 0.1 * h);
            else a.root.scale.set(1 - 0.09 * h, 1 + 0.26 * h, 1 - 0.09 * h);
            a.wings.forEach((w, i) => (w.rotation.z = sin(15 * t) * (i ? 1 : -1) * 0.83));
            a.mouth.scale.y = 0.02 + h * 0.068;
            const frog = a.k === 3 && pond(a.x, a.z) < 1;
            a.ring.scale.setScalar(frog ? 0.7 + clamp(elapsed / 0.56) * 1.5 : 1.88 - 0.89 * h);
            a.ring.material.color.set(frog ? 0xb2f5ff : 0xffe797);
            a.ring.material.opacity = frog ? 1 - clamp(elapsed / 0.56) : h;
          }
          if (listening) {
            info(
              "Listening · " +
                (earX < -0.5 ? "Left" : earX > 0.5 ? "Right" : "Center") +
                " · " +
                (earZ < -0.6 ? "Back" : earZ > 0.6 ? "Front" : "Middle"),
            );
            return;
          }
          if (held?.moving) {
            const a = held.a;
            a.ring.material.opacity = 1;
            a.ring.scale.setScalar(1.45);
            const side = abs(a.x) < 0.25 ? "Center" : a.x < 0 ? "Left" : "Right";
            info(names[a.k] + " · " + side + " · " + (a.z < -0.8 ? "Far" : a.z > 0.8 ? "Near" : "Middle"));
            return;
          }
          const count = list.filter((a) => a.k >= firstDrum).length;
          info(
            seasons[season] +
              " · " +
              (list.length - count) +
              " singers · " +
              count +
              (count === 1 ? " drummer · " : " drummers · ") +
              (night ? "Nocturne" : "Daylight"),
          );
        },
      };
    });
  },
});
