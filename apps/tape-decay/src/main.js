import {
  mount,
  source,
  seq,
  ac,
  random,
  session,
  min,
  clamp,
  max,
  round,
  $,
  floor,
  stage,
  playing,
  time,
  play,
  draw,
  button,
  buffer,
  abs,
  sin,
  cos,
  exp,
  sqrt,
  slide,
  c,
  pause,
  loop,
  dot,
  local,
  line,
  rect,
  grad,
  txt,
  poly,
  bg,
  glow,
  oval,
  T,
  path,
  PI,
  meter,
  wave,
  info,
} from "@audiorective/sound-atlas/stage";
import { engraving } from "@audiorective/sound-atlas/paper";
let tapeMode = new URLSearchParams(location.search).get("decay") === "frequency" ? 1 : 0;
const tapeTips = [
  "Each pass lowers the volume and keeps the current cutoff. Drag through the dust to erase a section.",
  "Each pass softens the highs and keeps earlier volume loss. Drag the cutoff line to adjust the tone.",
];
mount({
  id: "tape",
  type: "Tape Decay",
  title: "Fading Memory",
  tip: tapeTips[0],
  make() {
    source();
    let age = 0,
      wear = seq(180, () => 0),
      speed = 1,
      saved,
      head = 0,
      last = 0,
      wow = 0.8,
      src;
    const filter = ac.createBiquadFilter(),
      g = ac.createGain();
    // Both kinds of wear stay in series. The switch selects what the head wears next.
    const input = ac.createAnalyser(),
      output = ac.createAnalyser();
    for (const probe of [input, output]) {
      probe.fftSize = 4096;
      probe.smoothingTimeConstant = 0.74;
    }
    const clean = ac.createGain(),
      noiseLevel = ac.createGain();
    const noise = ac.createBuffer(1, ac.sampleRate * 2, ac.sampleRate);
    const samples = noise.getChannelData(0);
    for (let i = 0; i < samples.length; i++) samples[i] = random() * 2 - 1;
    g.gain.value = clean.gain.value = noiseLevel.gain.value = 0;
    input.connect(clean).connect(output);
    noiseLevel.connect(output);
    input.connect(filter);
    filter.connect(g);
    g.connect(output).connect(session);
    const ceiling = min(16000, ac.sampleRate * 0.45),
      floorHz = 120;
    let passes = 0,
      blend = tapeMode,
      pausedStep = 0;
    function smooth(u) {
      return u * u * (3 - 2 * u);
    }
    function advance(dt) {
      blend += clamp(tapeMode - blend, -dt / 1.18, dt / 1.18);
    }
    // Roll off the top octaves early, then slow the loss in the bass.
    const cutoff = () => max(floorHz, ceiling / (1 + 1.12 * passes) ** 1.5);
    filter.frequency.value = cutoff();
    filter.Q.value = -3;
    const formatHz = (f) => (f >= 1000 ? (f / 1000).toFixed(1) + " kHz" : round(f) + " Hz");
    const modes = document.createElement("div");
    modes.className = "switches";
    modes.setAttribute("role", "group");
    modes.setAttribute("aria-label", "Decay mode");
    $("extra").append(modes);
    function updateSound() {
      const now = ac.currentTime,
        k = clamp(floor(head * 180), 0, 179);
      filter.frequency.setTargetAtTime(cutoff(), now, 0.03);
      const mix = mixOriginal.value / 100,
        level = (1 - wear[k]) * (1 - mix);
      clean.gain.setTargetAtTime(mix + (passes === 0 ? level : 0), now, 0.012);
      g.gain.setTargetAtTime(passes === 0 ? 0 : level, now, 0.012);
      noiseLevel.gain.setTargetAtTime(hiss * (1 - mix), now, 0.012);
    }
    function choose(i) {
      tapeMode = i;
      Array.from(modes.children).forEach((b, j) => {
        b.classList.toggle("selected", i === j);
        b.setAttribute("aria-pressed", i === j);
      });
      $("tips").textContent = tapeTips[i];
      stage.setAttribute("aria-label", tapeTips[i]);
    }
    for (const [i, name] of ["Amplitude", "Frequency"].entries()) {
      const b = document.createElement("button");
      b.textContent = name;
      b.onclick = () => {
        if (playing && src) advanceTape(time);
        choose(i);
        if (live) refreshShelf(selection);
        if (!src) play();
        else if (!playing) draw(0);
      };
      modes.append(b);
    }
    choose(tapeMode);
    let fast = null;
    function normal() {
      fast = null;
      src.params.rate.value = 1;
      skip.textContent = "Skip 10 loops";
    }
    const skip = button("Skip 10 loops", () => {
      if (fast) {
        normal();
        return;
      }
      // One pass per second for the built-in tape. Cap playback speed for long files.
      const seconds = max(1, buffer.duration / 12);
      last = ac.currentTime;
      fast = { start: last, seconds, origin: head, age, progress: 0 };
      src.params.rate.value = buffer.duration / seconds;
      skip.textContent = "Stop skipping";
    });
    // A shelf selection holds the wear fixed while the transport keeps moving.
    let live = null,
      selection = "Live",
      hiss = 0,
      copyCount = 0;
    const ages = [0, 10, 50, 100, 500];
    const names = ["Original", "10 passes", "50 passes", "100 passes", "500 passes"];
    const shelf = document.createElement("div");
    shelf.className = "memoryShelf";
    shelf.innerHTML = `
 <div class="cartridges" role="group" aria-label="Tape versions"></div>
 <div class="machine">
  <label class="timeDial"><i></i><span>Time Machine<output>Live</output></span>
   <input type="range" aria-label="Time Machine" min="0" max="400" value="0"></label>
  <select aria-label="Aging profile"><option>Both</option><option>Amplitude only</option><option>Frequency only</option></select>
  <label>Original mix <input type="range" min="0" max="100" value="0" aria-label="Original mix"><output>0%</output></label>
  <button>Dub to live</button>
 </div>`;
    $("extra").prepend(shelf);
    const rack = shelf.querySelector(".cartridges"),
      timeDial = shelf.querySelector(".timeDial");
    const era = timeDial.querySelector("input"),
      profile = shelf.querySelector("select");
    const mixOriginal = shelf.querySelector('[aria-label="Original mix"]'),
      dub = shelf.querySelector("button");
    const ink = ["#d25c3c", "#58947b", "#6497a9", "#d4a342", "#b66d42", "#91688f"];
    function cassette(label, action) {
      const b = document.createElement("button");
      b.style.setProperty("--stripe", ink[rack.children.length % ink.length]);
      b.innerHTML = "<span>" + label + "</span><i></i>";
      b.onclick = action;
      rack.append(b);
    }
    function snapshot() {
      return { age, wear: wear.slice(), passes, mode: tapeMode, hiss };
    }
    function apply(take) {
      age = take.age;
      wear = take.wear.slice();
      passes = take.passes;
      hiss = take.hiss;
      choose(take.mode);
      updateSound();
    }
    function refreshShelf(label) {
      selection = label;
      for (const b of rack.children) b.setAttribute("aria-pressed", b.textContent === label);
      era.setAttribute("aria-valuetext", label);
      dub.disabled = !live;
      skip.disabled = !!live;
      if (!live) rack.scrollLeft = 0;
      timeDial.querySelector("output").textContent = label;
      timeDial.style.setProperty("--angle", -135 + (270 * era.value) / 400 + "deg");
      $("tips").textContent = live
        ? "Frozen copy · Dub to live to keep aging it. Live returns to your working tape. Original mix blends in the clean track."
        : tapeTips[tapeMode];
      stage.setAttribute("aria-label", $("tips").textContent);
    }
    function swap(take, label) {
      play();
      advanceTape(time);
      normal();
      if (!live) live = snapshot();
      apply(take);
      refreshShelf(label);
    }
    function returnLive() {
      if (!live) {
        play();
        return;
      }
      const previous = live;
      live = null;
      era.value = 0;
      apply(previous);
      refreshShelf("Live");
      play();
    }
    // A fixed dropout map makes moving the dial reversible at every age.
    const fragility = seq(180, (i) => abs(sin(i * 73.37 + 1.1) * cos(i * 13.42)));
    function audition() {
      const u = Number(era.value) / 100,
        i = min(3, floor(u));
      const n = round(ages[i] + (ages[i + 1] - ages[i]) * (u - i));
      const volume = profile.selectedIndex !== 2,
        highs = profile.selectedIndex !== 1;
      const loss = volume ? 1 - exp(-n / 290) : 0;
      const gaps = volume ? clamp((n - 55) / 440) : 0;
      const curve = highs ? ceiling / (1 + (n / 43) ** 1.34) : ceiling;
      const take = {
        age: n,
        mode: profile.selectedIndex === 2 ? 1 : profile.selectedIndex === 1 ? 0 : tapeMode,
        passes: ((ceiling / max(floorHz, curve)) ** (2 / 3) - 1) / 1.12,
        hiss: profile.selectedIndex === 0 ? 0.012 * sqrt(gaps) : 0,
        wear: fragility.map((v) => loss + (1 - loss) * clamp((v + gaps * 0.94 - 1) * 7)),
      };
      swap(take, n ? n + " passes" : "Original");
    }
    cassette("Live", returnLive);
    names.forEach((label, i) =>
      cassette(label, () => {
        era.value = i * 100;
        audition();
      }),
    );
    era.oninput = audition;
    profile.onchange = () => {
      if (!+era.value) era.value = 200;
      audition();
    };
    const knob = timeDial.querySelector("i");
    let grip;
    knob.onpointerdown = (e) => {
      knob.setPointerCapture(e.pointerId);
      grip = { x: e.clientX, y: e.clientY, v: +era.value };
    };
    knob.onpointermove = (e) => {
      if (!grip) return;
      era.value = grip.v + (e.clientX - grip.x + grip.y - e.clientY) * 2;
      audition();
    };
    knob.onlostpointercapture = () => {
      grip = null;
    };
    mixOriginal.oninput = () => {
      mixOriginal.nextElementSibling.textContent = mixOriginal.value + "%";
      play();
      updateSound();
    };
    function remember(take) {
      const label = "Take " + ++copyCount;
      cassette(label, () => {
        era.value = 0;
        swap(take, label);
      });
      rack.scrollLeft = rack.scrollWidth;
      $("notice").textContent =
        label +
        " saved · " +
        take.age +
        " passes · " +
        formatHz(max(floorHz, ceiling / (1 + 1.12 * take.passes) ** 1.5)) +
        ". Copies last until reset or track change.";
    }
    dub.onclick = () => {
      if (!live) return;
      remember(live);
      live = null;
      era.value = 0;
      refreshShelf("Live");
      play();
      $("notice").textContent = "Now aging a duplicate. Previous working tape saved as Take " + copyCount + ".";
    };
    refreshShelf("Live");
    const save = button("Save now", () => {
      saved = snapshot();
      remember(saved);
      restore.disabled = false;
    });
    const restore = button("Rewind", () => {
      if (!saved) return;
      normal();
      live = null;
      era.value = 0;
      apply(saved);
      refreshShelf("Live");
      $("notice").textContent = "Saved take restored.";
    });
    restore.disabled = true;
    slide("Wear", 0, 4, 1, (v) => (speed = v));
    slide("Flutter", 0, 30, 8, (v) => (wow = v / 10));
    let previous = -1;
    function rub(p) {
      if (p.x < 581 || p.x > 937 || p.y < 81 || p.y > 316) {
        previous = -1;
        return;
      }
      if (live) {
        $("notice").textContent = "Dub to live before editing a frozen tape.";
        return;
      }
      if (tapeMode) {
        const hz = 40 * (ceiling / 40) ** clamp((p.x - 595) / 327);
        passes = ((ceiling / max(floorHz, hz)) ** (2 / 3) - 1) / 1.12;
        updateSound();
        return;
      }
      const k = clamp(floor(((p.x - 585) / 347) * 180), 0, 179);
      if (previous < 0) previous = k;
      for (let i = max(0, min(k, previous) - 2); i <= min(179, max(k, previous) + 2); i++) wear[i] = 1;
      previous = k;
    }
    function placeDeck() {
      c.save();
      c.translate(-14, 78);
      c.scale(0.82, 0.82);
    }
    function down(point) {
      previous = -1;
      const p = { x: (point.x + 14) / 0.82, y: (point.y - 78) / 0.82 };
      if (p.y < 263 || p.y > 306 || p.x < 223 || p.x >= 499) return rub(point);
      switch (floor((p.x - 223) / 46)) {
        case 0:
          if (saved) restore.click();
          else $("notice").textContent = "Press the red button to save a take before rewinding.";
          break;
        case 1:
          skip.click();
          break;
        case 2:
          normal();
          pause();
          head = 0;
          src.dispose();
          src = loop(input);
          last = ac.currentTime;
          draw(0);
          break;
        case 3:
          normal();
          play();
          break;
        case 4:
          pause();
          break;
        case 5:
          save.click();
          break;
      }
    }
    // Cache the worn case, rubbed lettering and tabletop at the stage resolution.
    const still = document.createElement("canvas");
    still.width = stage.width;
    still.height = stage.height;
    let painted = false,
      level = 0,
      seed = 729;
    function rnd() {
      seed = (seed * 16807) % 2147483647;
      return seed / 2147483647;
    }
    function metal(x, y, r) {
      const paint = c.createConicGradient(0.7, x, y);
      ["#5b5147", "#eee2c9", "#958976", "#443d35", "#b6a993", "#fff3d9", "#746959", "#5b5147"].forEach((z, i) => paint.addColorStop(i / 7, z));
      dot(x, y, r, paint, "#40392e", 0.9);
      dot(x, y, r - 1.4, null, "#ffffff70", 0.55);
    }
    function screw(x, y) {
      dot(x + 1, y + 1, 4.3, "#29231d");
      metal(x, y, 3.7);
      local(x, y, x * y * 0.015, () => line(-2.3, 0, 2.3, 0, "#241d17", 1.25));
    }
    function wood(x, y, w, h) {
      rect(x, y, w, h, 4, grad(x, y, x + w, y, "#3b1b0d", "#a7582d", "#764126", "#462310", "#29160d"));
      for (let i = 0; i < 90; i++) {
        let u = x + w * rnd(),
          v = y + h * rnd();
        line(u, v, u + rnd() * 1.4, min(y + h, v + 90 * rnd()), i % 2 ? "#15060341" : "#ffb67a29", rnd() * 1.1);
      }
    }
    function dial(x) {
      rect(x - 59, 334, 118, 61, 5, "#211d19", "#c2af91", 1);
      rect(x - 54, 339, 108, 50, 2, grad(0, 339, 0, 389, "#89532a", "#f7c176", "#ffe4a2", "#a56839"));
      local(x, 401, 0, () => {
        for (let i = 0; i <= 30; i++) {
          let a = -0.99 + i * 0.066,
            r = i % 5 ? 50 : 47;
          line(sin(a) * r, -cos(a) * r, sin(a) * 54, -cos(a) * 54, i < 22 ? "#483124" : "#ac2815", i % 5 ? 0.65 : 1.5);
        }
        for (let i = 0; i < 7; i++) {
          let a = -0.99 + i * 0.33;
          txt(["20", "10", "7", "5", "3", "0", "3"][i], sin(a) * 41, -cos(a) * 41, i < 5 ? "#4e3222" : "#aa2714", 6.8);
        }
        txt("VU", 0, -25, "#6e4727", 10);
      });
      poly(
        [
          [x - 53, 340],
          [x + 12, 340],
          [x - 19, 388],
          [x - 53, 388],
        ],
        "#ffffea21",
      );
    }
    function stillLife() {
      bg("#1d201a", "#443f2f", "#171b17");
      glow(674, 104, 525, "#f6c17c63");
      for (let i = 0; i < 4; i++)
        poly(
          [
            [585 + i * 95, 0],
            [660 + i * 95, 0],
            [363 + i * 95, 417],
            [284 + i * 95, 417],
          ],
          "#ffe2ad0d",
        );
      rect(0, 403, 1000, 97, 0, grad(0, 403, 0, 500, "#352219", "#966342", "#6c442e", "#38241b"));
      for (let i = 0; i < 1050; i++) {
        const x = rnd() * 1000,
          y = 404 + rnd() * 96;
        line(x, y, x + 200 * rnd(), y + 1.3 * rnd(), i % 3 ? "#27140829" : "#fbb87726", rnd() * 1.2);
      }
      placeDeck();
      for (let i = 0; i < 20; i++) oval(350, 438, 289 + i * 4, 7 + i * 0.9, "#10080220");
      for (let x of [111, 539]) rect(x, 419, 65, 23, 4, "#16130f");
      rect(48, 28, 622, 403, 13, "#20120b", "#130d08", 2);
      wood(49, 29, 26, 396);
      wood(643, 29, 26, 396);
      rect(75, 28, 568, 396, 3, grad(75, 28, 639, 361, "#f3e3c6", "#ada08d", "#d5c8b1", "#847966", "#b3a790"), "#382b20", 2);
      for (let i = 0; i < 800; i++) {
        const y = 31 + rnd() * 391;
        line(77, y, 641, y, i % 2 ? "#34271113" : "#fff4ca28", 0.45);
      }
      for (let x of [86, 632]) for (let y of [40, 302, 412]) screw(x, y);
      for (let i = 0; i < 22; i++) line(323, 49 + i * 2.4, 395, 49 + i * 2.4, "#3b362dbc", 1.32);
      rect(320, 110, 78, 24, 2, "#302923", "#f2ddbb");
      // Fit the ink, including italic overhangs, inside the engraved plate.
      local(359, 122, 0, () => {
        c.font = "italic bold 15px Georgia, serif";
        c.textAlign = "left";
        c.textBaseline = "alphabetic";
        const label = "Aurelia";
        const { actualBoundingBoxLeft: l, actualBoundingBoxRight: r, actualBoundingBoxAscent: a, actualBoundingBoxDescent: d } = c.measureText(label);
        const fit = min(1, 64 / (l + r), 14 / (a + d));
        c.scale(fit, fit);
        c.fillStyle = "#eddbba";
        c.fillText(label, (l - r) / 2, (a - d) / 2);
      });
      txt("MODEL   R – 67", 359, 144, "#423a32", 8);
      rect(331, 157, 56, 23, 3, "#362f28", "#ddd2b6");
      rect(75, 315, 568, 91, 1, grad(0, 315, 0, 406, "#534a3e", "#292721", "#191917", "#302c25"), "#171614", 1.6);
      line(76, 316, 640, 316, "#fff8db88");
      for (let x of [153, 565]) {
        for (let i = 0; i < 26; i++) local(x, 362, (i - 12.5) * 0.186, () => line(0, -31, 0, i % 5 ? -29 : -26, "#d7c8aa", 1));
        dot(x + 2, 367, 26, "#13110e");
        metal(x, 362, 24);
        dot(x, 362, 18, "#302d27", "#ebdeb3");
        for (let j = 0; j < 42; j++) local(x, 362, (j * T) / 42, () => line(0, -14, 0, -17, "#b2a28655", 0.9));
        local(x, 362, x === 153 ? -0.61 : 0.84, () => line(0, -8, 0, -17, "#f0e4c8", 2));
        txt(x === 153 ? "INPUT" : "MONITOR", x, 397, "#e0d4be", 8);
      }
      for (let x of [293, 425]) dial(x);
      for (let i = 0; i < 6; i++) {
        const x = 223 + i * 46;
        rect(x, 263, 45, 43, 3, "#181611");
        rect(x + 2, 265, 41, 35, 2, grad(0, 265, 0, 300, "#ede4d2", "#afa696", "#8b7d69", "#e0d1b3", "#76634b"));
        txt(["◀◀", "▶▶", "■", "▶", "Ⅱ", "●"][i], x + 22, 282, i === 5 ? "#952a1a" : "#342d24", 12);
      }
      for (let x of [182, 536]) {
        metal(x, 279, 15);
        dot(x, 279, 9, "#241f19");
        dot(x, 279, 5, "#0a0908");
      }
      for (let i = 0; i < 370; i++) {
        const x = 80 + rnd() * 556,
          y = 36 + rnd() * 379;
        line(x, y, x + 6 * rnd(), y + rnd() * 2, i % 3 ? "#37271041" : "#fff4d766", rnd() * 0.75);
      }
      c.restore();
      cabinet();
      // Grime and fine film grain are stationary, never regenerated during playback.
      for (let i = 0; i < 88000; i++) rect(rnd() * 1000, rnd() * 500, 0.85, 0.85, 0, i % 2 ? "#ffebbf14" : "#1a0d0017");
      still.getContext("2d").drawImage(stage, 0, 0);
      painted = true;
    }
    function reel(x, r, rotation) {
      local(x, 144, 0, () => {
        dot(3, 6, 104, "#251e18aa");
        dot(0, 0, 104, "#352e25");
        metal(0, 0, 103);
        dot(0, 0, 99, "#26231e");
        dot(0, 0, r, grad(-r, 0, r, 0, "#100e0b", "#62371e", "#251408", "#472617"));
        for (let i = 34; i < r; i += 1.45) dot(0, 0, i, null, "#e8b08135", 0.51);
        // Six open windows reveal the wound brown tape below the aluminium flange.
        const steel = grad(-90, -85, 100, 106, "#797265", "#e9dfca", "#9b9282", "#f6eed6", "#8f8676", "#61594e");
        local(0, 0, rotation, () => {
          for (let i = 0; i < 6; i++)
            local(0, 0, (i * T) / 6, () => {
              c.beginPath();
              c.moveTo(-17, -25);
              c.bezierCurveTo(-7, -48, -10, -84, -24, -96);
              c.lineTo(24, -96);
              c.bezierCurveTo(10, -84, 7, -48, 17, -25);
              c.closePath();
              path(steel, "#665e52", 0.8);
              dot(0, -76, 4, "#433a30", "#fff8e1", 0.75);
            });
          dot(0, 0, 38, steel);
          dot(0, 0, 36, null, "#554d3e", 0.6);
          for (let i = 0; i < 3; i++) screw(29 * cos((i * T) / 3), 29 * sin((i * T) / 3));
        });
        dot(0, 0, 97, null, steel, 9);
        dot(0, 0, 101, null, "#ffefd4aa", 0.85);
        dot(0, 0, 22, "#28221d");
        metal(0, 0, 17);
        dot(0, 0, 10, "#201f1b");
        metal(0, 0, 5);
      });
    }
    function deck() {
      if (!painted) stillLife();
      else c.drawImage(still, 0, 0, 1000, 500);
      placeDeck();
      const left = sqrt(92 ** 2 - head * 6700),
        right = sqrt(42 ** 2 + head * 6700);
      line(204 - left, 144, 142, 236, "#2e1e16", 3);
      line(514 + right, 144, 576, 236, "#2e1e16", 3);
      line(142, 236, 576, 236, "#332119", 3);
      for (let x of [142, 576]) {
        dot(x, 227, 11, "#29251e");
        metal(x, 227, 7);
      }
      reel(204, left, (-(92 - left) * T * 4) / (92 - sqrt(92 ** 2 - 6700)));
      reel(514, right, (-(right - 42) * T * 4) / (sqrt(42 ** 2 + 6700) - 42));
      rect(295, 202, 128, 46, 6, grad(0, 202, 0, 248, "#4e483e", "#28251e", "#151412", "#423931"), "#161410");
      txt("S T E R E O", 359, 224, "#d9c7a3", 10);
      for (let x of [306, 412]) screw(x, 224);
      if (fast) glow(291, 282, 23, "#ffc35cc9");
      if (saved) glow(475, 282, 19, "#ff3c16cb");
      for (let i = 0; i < 4; i++) {
        rect(333 + i * 13, 160, 12, 17, 1, "#151513");
        txt(String(age % 10000).padStart(4, "0")[i], 339 + i * 13, 168, "#ead8b7", 13);
      }
      for (let x of [293, 425]) {
        const a = -0.96 + clamp(level * (x === 293 ? 1 : 0.92)) * 1.87;
        line(x + 13 * Math.tan(a), 388, x + 53 * sin(a), 401 - 53 * cos(a), "#6a2015", 1.5);
      }
      c.restore();
    }
    // Both the audio gain and powder use the same 180 time slices.
    const channels = seq(buffer.numberOfChannels, (i) => buffer.getChannelData(i));
    const upper = [],
      lower = [],
      centers = [];
    const peaks = seq(540, (i) => {
      const start = floor((i * buffer.length) / 540),
        end = floor(((i + 1) * buffer.length) / 540);
      let hi = 0,
        lo = 0,
        center = start;
      for (const data of channels)
        for (let j = start; j < end; j++) {
          if (abs(data[j]) > max(hi, -lo)) center = j;
          hi = max(hi, data[j]);
          lo = min(lo, data[j]);
        }
      upper.push(hi);
      lower.push(lo);
      centers.push(center);
      return max(hi, -lo);
    });
    const highest = max(0.00001, ...peaks);
    const grains = [[], [], [], []];
    peaks.forEach((peak, i) => {
      const h = (88 * peak) / highest;
      for (let j = 0; j < h * 1.16; j++) {
        const y = (rnd() * 2 - 1) * h;
        grains[floor(rnd() * 4)].push({
          x: 585 + ((i + rnd()) * 347) / 540,
          y,
          column: i,
          drift: 26 * (rnd() - 0.5),
          bottom: 311 - rnd() * rnd() * 14,
          size: 0.62 + rnd() * 0.87,
          drop: 0,
        });
      }
    });
    // Spread the same particles evenly across log-frequency bins, even
    // when the recording has quiet sections or isolated transients.
    for (const batch of grains)
      batch.forEach((p, i) => {
        const u = (i + rnd()) / batch.length;
        p.band = floor(u * 64);
        p.fx = 595 + u * 327;
        p.rank = rnd();
        p.height = rnd();
        p.speed = 0.76 + 0.56 * rnd();
        p.delay = 0.32 * rnd();
        p.fall = 0;
        p.lag = 0.48 * rnd();
        p.bed = 288 - rnd() ** 2 * (12 + 19 * sin(u * PI));
      });
    function cabinet() {
      for (let i = 0; i < 18; i++) oval(758, 438, 183 + i * 3, 4 + i * 0.72, "#13090023");
      for (let x of [587, 885]) rect(x, 416, 42, 25, 4, "#181712");
      rect(548, 26, 422, 405, 11, "#23150e", "#1a1009", 2);
      wood(549, 27, 15, 399);
      wood(954, 27, 15, 399);
      rect(564, 27, 390, 398, 2, grad(564, 77, 945, 398, "#e8d8ba", "#aa9d89", "#d9cbb6", "#998d7a"), "#453e32");
      for (let i = 0; i < 410; i++) {
        const y = 28 + rnd() * 395;
        line(565, y, 952, y, i % 2 ? "#37220819" : "#fffae936", 0.48);
      }
      for (let x of [574, 944]) for (let y of [38, 414]) screw(x, y);
      c.font = "italic bold 18px Georgia";
      c.textAlign = "left";
      c.fillStyle = "#30271c";
      c.fillText("Aurelia", 584, 53);
      txt("MAGNETIC   MEMORY", 667, 52, "#42382a", 9, "left");
      rect(855, 38, 77, 26, 3, "#241e14", "#f4e3c5", 0.9);
      c.save();
      c.translate(0, -50);
      rect(574, 123, 370, 253, 10, grad(0, 123, 0, 376, "#544a3f", "#27251f", "#131210"), "#f6e6cc", 1.6);
      rect(580, 130, 358, 238, 7, grad(0, 130, 0, 366, "#0f1010", "#25201b", "#181710", "#080807"), "#050606", 2);
      for (let i = 0; i <= 60; i++) {
        const x = 585 + (i * 347) / 60;
        line(x, 136, x, i % 6 ? 139 : 144, "#ada188", 0.8);
        if (i % 6 === 0) line(x, 150, x, 349, "#e2bc8020", 0.65);
      }
      line(585, 249, 932, 249, "#bd89594d", 0.7);
      for (let i = 0; i < 1700; i++) dot(583 + 352 * rnd(), 135 + 227 * rnd(), 0.46 * rnd(), "#fff5bc45");
      c.restore();
      rect(574, 333, 370, 74, 6, "#4a4339", "#f4e3c5", 1.2);
      rect(580, 338, 358, 64, 3, "#121617", "#090c0c", 2);
      for (let i = 0; i <= 10; i++) line(585 + i * 34.7, 339, 585 + i * 34.7, 401, "#e8d4ba22", 0.7);
      line(585, 370, 932, 370, "#f7e8d245", 0.7);
      waveform(false);
    }
    // Rebuild the amber envelope at tape speed, independent of transport flutter.
    // Match the Web Audio low-pass biquad, whose Q is specified in dB.
    const filteredHi = new Float32Array(peaks.length),
      filteredLo = new Float32Array(peaks.length);
    let plottedHz = 0;
    function filterPeaks(hz) {
      if (!passes) {
        filteredHi.set(upper);
        filteredLo.set(lower);
        plottedHz = 0;
        return;
      }
      if (abs(hz - plottedHz) < plottedHz * 0.002) return;
      plottedHz = hz;
      const w = T * min(0.499, hz / buffer.sampleRate);
      const alpha = sin(w) / (2 * 10 ** (filter.Q.value / 20)),
        norm = 1 / (1 + alpha);
      const b = (1 - cos(w)) * 0.5 * norm,
        a1 = -2 * cos(w) * norm,
        a2 = (1 - alpha) * norm;
      filteredHi.fill(0);
      filteredLo.fill(0);
      for (const data of channels) {
        let z1 = 0,
          z2 = 0,
          prev = 0;
        for (let i = 0; i < peaks.length; i++) {
          const left = floor((i * data.length) / peaks.length),
            right = floor(((i + 1) * data.length) / peaks.length);
          // Bound work for long uploads. Sample around each peak with filter pre-roll.
          const start = max(left, min(centers[i] - 512, right - 1024)),
            end = min(right, start + 1024);
          let j = prev;
          if (start - prev > 512) {
            j = start - 512;
            z1 = z2 = 0;
          }
          let hi = filteredHi[i],
            lo = filteredLo[i];
          for (; j < end; j++) {
            const x = b * data[j],
              y = x + z1;
            z1 = 2 * x - a1 * y + z2;
            z2 = x - a2 * y;
            if (j >= start) {
              hi = max(hi, y);
              lo = min(lo, y);
            }
          }
          prev = end;
          filteredHi[i] = hi;
          filteredLo[i] = lo;
        }
      }
    }
    function waveform(worn) {
      const hi = worn ? filteredHi : upper,
        lo = worn ? filteredLo : lower;
      c.fillStyle = worn ? "#ffbb60" : "#777e80";
      const width = 347 / peaks.length;
      for (let i = 0; i < peaks.length; i++) {
        const scale = (29 * (worn ? 1 - wear[floor(i / 3)] : 1)) / highest;
        c.fillRect(585 + i * width, 370 - hi[i] * scale, width + 0.24, (hi[i] - lo[i]) * scale);
      }
    }
    // The upper chamber follows the live signal. The filter response controls
    // how many grains fall, so a rest in the music cannot erase a band.
    const bins = seq(2, () => new Float32Array(input.frequencyBinCount));
    const bandIndex = seq(65, (i) => round((40 * (ceiling / 40) ** (i / 64) * input.fftSize) / ac.sampleRate));
    const heights = seq(2, () => new Float32Array(64));
    const frequencies = Float32Array.from(seq(64, (i) => 40 * (ceiling / 40) ** ((i + 0.5) / 64)));
    // Evaluate the destination curve independently of the audible glide.
    // AudioParam automation freezes when the transport is paused.
    const curve = ac.createBiquadFilter();
    curve.Q.value = -3;
    const response = new Float32Array(64),
      phase = new Float32Array(64);
    const colors = ["#aa5425", "#e78e40", "#ffbe68", "#fff1bf"];
    const pitchX = (hz) => 595 + (327 * Math.log(hz / 40)) / Math.log(ceiling / 40);

    function spectrum(dt, mix) {
      const marker = pitchX(cutoff());
      input.getFloatFrequencyData(bins[0]);
      output.getFloatFrequencyData(bins[1]);
      curve.frequency.value = cutoff();
      curve.getFrequencyResponse(frequencies, response, phase);
      c.save();
      c.globalAlpha = mix;
      rect(581, 81, 356, 235, 6, grad(581, 81, 581, 316, "#151818", "#201e19", "#0f1212"));
      for (const hz of [50, 100, 250, 500, 1000, 2000, 4000, 8000, 16000]) {
        const x = pitchX(hz);
        line(x, 115, x, 288, "#dfc59720", 0.7);
        txt(hz < 1000 ? hz : hz / 1000 + "k", x, 301, "#c8b899", 10);
      }
      for (let i = 0; i < 64; i++) {
        for (let j = 0; j < 2; j++) {
          let db = -90;
          for (let k = bandIndex[i]; k < max(bandIndex[i] + 1, bandIndex[i + 1]); k++) db = max(db, bins[j][k]);
          const h = clamp((db + 90) / 90) * 122;
          heights[j][i] += (h - heights[j][i]) * (1 - exp(-dt * (h > heights[j][i] ? 28 : 9)));
        }
        c.fillStyle = "#9fa5a466";
        c.fillRect(595 + (i * 327) / 64, 232, 4.2, -heights[0][i]);
      }
      line(591, 233, 926, 233, "#ffca7f4a", 0.75);
      glow(marker, 176, 72, "#ff993021");
      line(marker, 116, marker, 288, "#ff7343", 1.4);
      poly(
        [
          [marker - 5, 111],
          [marker + 5, 111],
          [marker, 121],
        ],
        "#ff9461",
      );
      txt("INPUT", 598, 99, "#a9b3b4", 11, "left");
      txt("OUTPUT", 649, 99, "#ffc16d", 11, "left");
      txt("LOW PASS", 918, 99, "#ff9662", 11, "right");
      c.restore();
    }
    const sandHeight = new Float32Array(peaks.length);
    function powder(dt, loss) {
      // Use the same filtered peaks as the amber trace, even mid-transition.
      filterPeaks(cutoff());
      for (let i = 0; i < peaks.length; i++) {
        sandHeight[i] = (88 * max(filteredHi[i], -filteredLo[i]) * (1 - wear[floor(i / 3)])) / highest;
      }
      const mix = smooth(blend);
      const scan = 585 + 347 * head;
      c.save();
      c.beginPath();
      c.rect(581, 81, 356, 235);
      c.clip();
      if (mix > 0) spectrum(dt, mix);
      if (mix < 1) {
        c.globalAlpha = 1 - mix;
        glow(scan, 199, 79, "#ff882928");
        c.globalAlpha = 1;
      }
      const neck = smooth(clamp((0.5 - abs(blend - 0.5)) / 0.4));
      // Keep both destinations for each grain. Reversing the switch retraces
      // the same passage through the neck, even halfway through a transition.
      for (const [index, batch] of grains.entries()) {
        c.fillStyle = colors[index];
        for (const p of batch) {
          const lost = abs(p.y) >= sandHeight[p.column];
          p.drop = clamp(p.drop + dt * (lost ? 1.25 : -2.4));
          let x = p.x + p.drift * p.drop,
            y = 199 + p.y;
          y += (p.bottom - y) * p.drop * p.drop;
          let size = p.size;
          if (mix > 0) {
            const i = p.band;
            const falling = p.rank > response[i];
            const liveY = 232 - p.height * heights[1][i];
            if (p.fall <= p.lag) p.release = 232 - p.height * heights[0][i];
            p.fall = clamp(p.fall + dt * (falling ? 1.42 : -2.25) * p.speed, 0, 1 + p.lag);
            const d = max(0, p.fall - p.lag);
            const fx = p.fx + p.drift * d * 0.58;
            const start = liveY + (p.release - liveY) * min(1, d * 7);
            const fy = start + (p.bed - start) * d * d;
            const u = smooth(clamp((blend - p.delay) / 0.68));
            // The two cones meet at the center of the glass. Keep each path
            // deterministic so a mid-flight reversal never resets the particles.
            const funnelY = 188 * p.height - 94 + (blend - 0.5) * 106 * (1 - abs(p.height * 2 - 1));
            const funnelX = (p.rank - 0.5) * (abs(funnelY) * 2.2 + 6);
            x += (fx - x) * u;
            y += (fy - y) * u;
            x += (758 + funnelX - x) * neck;
            y += (199 + funnelY - y) * neck;
            // Thin unoccupied columns without drawing a false noise floor.
            const density = clamp(heights[1][i] / 48);
            size *= 1 + u * (1 - neck) * (max(density, smooth(d)) * 0.87 - 1);
          }
          if (size > 0.1) c.fillRect(x, y, size, size);
        }
      }
      poly(
        [
          [581, 81],
          [744, 81],
          [608, 316],
          [581, 316],
        ],
        "#ffffee0b",
      );
      poly(
        [
          [759, 81],
          [782, 81],
          [646, 316],
          [623, 316],
        ],
        "#ffffee07",
      );
      c.globalAlpha = 1 - mix;
      line(scan, 90, scan, 311, "#ff733c", 1.25);
      poly(
        [
          [scan - 5, 84],
          [scan + 5, 84],
          [scan, 95],
        ],
        "#ff8e4e",
      );
      c.restore();
      waveform(true);
      line(scan, 339, scan, 401, "#ff6538", 1.6);
      poly(
        [
          [scan - 4, 339],
          [scan + 4, 339],
          [scan, 346],
        ],
        "#ff9970",
      );
      txt(mix > 0.5 ? formatHz(cutoff()) : round((1 - loss) * 100) + " %", 894, 51, "#ffc071", mix > 0.5 ? 13 : 16);
    }
    function advanceTape(t) {
      const now = ac.currentTime,
        start = floor(head * 180);
      let end;
      if (fast) {
        const progress = clamp((now - fast.start) / fast.seconds, 0, 10);
        end = fast.origin + progress - (age - fast.age);
        fast.progress = progress;
      } else {
        end = head + ((now - last) * src.params.rate.value) / buffer.duration;
        const rate = live ? 1 : 1 + (0.007 + min(30, age) * 0.0007) * wow * (sin(t * 7) + 0.34 * sin(t * 43));
        src.params.rate.value = clamp(rate, 0.7, 1.3);
      }
      last = now;
      if (live) {
        head = end % 1;
        updateSound();
        return;
      }
      if (tapeMode === 1) passes += max(0, end - head) * speed;
      else
        for (let i = start; i < end * 180; i++) {
          const covered = min(i + 1, end * 180) - max(i, head * 180);
          const k = i % 180;
          const damage = fast
            ? 0.045 + random() * 0.024 + (random() < 0.07 ? 0.35 : 0)
            : 0.065 + 0.05 * sin(k * 0.18 + age) ** 2 + (random() < 0.057 ? 0.29 : 0);
          wear[k] = min(1, wear[k] + speed * damage * covered);
        }
      age += floor(end);
      head = end % 1;
      if (fast && fast.progress >= 10) {
        age = fast.age + 10;
        head = fast.origin;
        normal();
      }
      updateSound();
    }
    return {
      start() {
        updateSound();
        src = loop(input);
        loop(noiseLevel, noise);
        last = ac.currentTime;
      },
      down,
      move: rub,
      animatePaused(dt) {
        if (blend === tapeMode) return false;
        advance(dt);
        pausedStep = dt;
        return true;
      },
      draw(dt, t) {
        if (dt) {
          advance(dt);
          advanceTape(t);
        }
        const loss = wear.reduce((a, b) => a + b) / 180;
        meter.getFloatTimeDomainData(wave);
        let power = 0;
        for (const v of wave) power += v * v;
        level += (clamp(sqrt(power / wave.length) * 6) - level) * (1 - exp(-dt * 16));
        deck();
        powder(dt || pausedStep, loss);
        pausedStep = 0;
        if (live) {
          rect(42, 36, 244, 32, 5, "#281c16d9", "#8f7451", 1);
          engraving(selection + "  /  " + (selection.startsWith("Take") ? "ARCHIVE" : "SIMULATED"), 164, 52, "#f7d7a5", 13);
        }
        const counter = live ? selection : fast ? "Skipping " + (floor(fast.progress) + 1) + " / 10" : "Loop " + (age + 1);
        info(counter + " · Level " + round((1 - loss) * 100) + "% · Cutoff " + formatHz(cutoff()));
      },
    };
  },
});
