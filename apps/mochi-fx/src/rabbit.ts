// Draw the jelly, then animate the reels or elastic ear from the gesture and output meter.
export const clamp = (x: number, a = 0, b = 1) => Math.min(b, Math.max(a, x));
const circle = (x: number, y: number, r: number, fill: string) => '<circle cx="' + x + '" cy="' + y + '" r="' + r + '" fill="' + fill + '"/>';
const path = (d: string, attrs = "") => '<path d="' + d + '" ' + attrs + "/>";
const ellipse = (x: number, y: number, a: number, b: number, fill: string, attr = "") =>
  '<ellipse cx="' + x + '" cy="' + y + '" rx="' + a + '" ry="' + b + '" fill="' + fill + '" ' + attr + "/>";
const line = (d: string, w = 7, c = "#442720") =>
  path(d, 'stroke="' + c + '" fill="none" stroke-linecap="round" stroke-linejoin="round" stroke-width="' + w + '"');
export const icon = (a: string, w = 2) => '<svg viewBox="0 0 32 32">' + line(a, w, "currentColor") + "</svg>";
const colors = [
  ["#fff0b5", "#ffc271", "#ee824c", "#c05634"],
  ["#f2faff", "#d8b1ff", "#af7af2", "#8951db"],
];
function ear(side: number, k: number) {
  const dots = Array.from({ length: 7 }, (_, i) => circle(5 * (i % 2 ? 1 : -1), -119 + i * 15, 4.6, "#fff5e9")).join("");
  return (
    '<g class="ear">' +
    path("M-26 16 C-29 -32 -43 -158 2 -152 C48 -146 31 -34 26 16Z", 'fill="url(#ear' + k + ')"') +
    (side ? dots : line("M-3 -109L1 -30", 14, "#fff5e6cc")) +
    "</g>"
  );
}
// The same window on Color changes its mechanism with the selected medium.
function media() {
  const reel = (x: number) => `<g transform="translate(${x} 1)">
    <circle r="25" fill="#654037"/><circle r="19" fill="#ffdfa6"/>
    <g class="spool" fill="#684239">${[0, 90, 180, 270].map((angle) => `<rect x="-4" y="-16" width="8" height="9" rx="3" transform="rotate(${angle})"/>`).join("")}
    <circle r="5"/></g></g>`;
  const grooves = [21, 27, 30, 34].map((r) => `<circle r="${r}" stroke="#927063" stroke-width="1.2" fill="none"/>`).join("");
  const bits = [-4, -2, 0, 2, 4]
    .map(
      (i, j) =>
        `<path class="bit" transform="translate(${i * 16} 19)" d="M0 0v-6" stroke-width="14" stroke="${["#df6b50", "#ef9561", "#fbc169", "#6aab92", "#569797"][j]}"/>`,
    )
    .join("");
  return `<g transform="translate(310 257)">
    <rect x="-110" y="-42" width="220" height="86" rx="17" fill="#ad4e2d" opacity=".55"/>
    <rect x="-110" y="-44" width="220" height="84" rx="16" fill="#fff0cb" stroke="#d0794b" stroke-width="3"/>
    <path stroke="#f2b854" stroke-width="9" d="M-108-12H108"/><path stroke="#dc724a" stroke-width="9" d="M-108-3H108"/><path stroke="#548e80" stroke-width="9" d="M-108 6H108"/>
    <g fill="#af6c4f">${[-95, 95].map((x) => circle(x, -30, 3, "currentColor") + circle(x, 26, 3, "currentColor")).join("")}</g>
    <g class="tape"><rect x="-79" y="-26" width="158" height="54" fill="#654037" rx="27"/>
    ${reel(-52)}${reel(52)}<rect x="-19" y="-7" width="38" height="16" rx="5" fill="#fff2c9"/>
    <path stroke="#a66149" stroke-width="2" d="M-10-7v7M0-7v10M10-7v7"/></g>
    <g class="vinyl"><circle r="39" fill="#523736"/>${grooves}<g class="spool"><circle r="16" fill="#f08a5f"/><circle r="4" fill="#fffadc"/><path d="M-33 -10l7 -11 12 11 -1 4zM33 10l-7 11 -12 -11 1 -4z" fill="#fff4ce" opacity=".5"/></g>
    <path d="M64 -26V0L33 20" fill="none" stroke="#402b2a" stroke-linecap="round" stroke-width="5"/><circle cx="64" cy="-26" r="9" fill="#ad664b"/></g>
    <g class="dust"><rect x="-87" y="-32" width="174" height="61" fill="#553830" rx="10"/>${bits}</g>
  </g>`;
}
function display() {
  return `<g transform="translate(310 223)">
    <rect x="-76" y="-24" width="152" height="48" rx="24" fill="#654ba3" stroke="#faf1ff" stroke-width="3"/>
    <rect x="-71" y="-19" width="142" height="38" rx="19" fill="#30285b"/>
    <path class="trace" stroke="var(--light)" stroke-width="2.5" stroke-linecap="round"/>
  </g>`;
}
function orbit() {
  return `<g class="orbit" fill="none" stroke="var(--light)">
   <ellipse cx="310" cy="417" rx="247" ry="35" stroke-width="2.8" opacity=".82"/>
   <ellipse cx="310" cy="417" rx="274" ry="47" opacity=".44" stroke-dasharray="24 11 4 8" stroke-width="2"/>
   <g class="playhead" fill="var(--light)"><circle r="14" opacity=".35"/><circle r="7" fill="white"/></g></g>`;
}

function face(k: number) {
  const y = [288, 348, 310][k],
    x = k === 2 ? 313 : 310;
  const eye = (u: number) => ellipse(u, 0, 15.6, 19, "#44241b") + circle(u + 4, -7, 5, "white");
  const blush = ellipse(-84, 34, 22, 13, "#ff6f76ca") + ellipse(84, 34, 22, 13, "#ff6f76ca");
  return (
    '<g class="face" transform="translate(' +
    x +
    " " +
    y +
    ')">' +
    blush +
    (k === 1
      ? line("M-95 -3 Q-73 -29 -51 -3 M51 -3 Q73 -29 95 -3 M-22 9 C-22 25 0 24 0 10 C0 24 22 25 22 9", 8)
      : eye(-55) +
        (k === 2 ? line("M72 -14 L45 4 L72 7", 9) : eye(55)) +
        path("M-23 20 Q-24 15 -17 15 H17 Q24 15 23 20 C21 60 -21 60 -23 20Z", 'fill="#43241d"') +
        path("M-15 33 Q0 24 15 33 Q0 55 -15 33Z", 'fill="#ff8b87"')) +
    "</g>"
  );
}
function bunny(k: number) {
  const c = colors[k - 1],
    body = [
      "M310 181 C463 181 571 291 571 359 C571 439 443 443 310 443 C177 443 49 439 49 359 C49 291 157 181 310 181Z",
      "M310 153 C418 153 497 227 497 315 C497 411 411 443 310 443 C205 443 123 405 123 320 C123 226 201 153 310 153Z",
    ][k - 1];
  const gradient = (id: string, x: number, y: number, r: number) =>
    '<radialGradient id="' +
    id +
    k +
    '" cx="' +
    x +
    '%" cy="' +
    y +
    '%" r="' +
    r +
    '%">' +
    [0, 1, 2].map((j) => '<stop offset="' + [0, 61, 100][j] + '%" stop-color="' + c[j] + '"/>').join("") +
    "</radialGradient>";
  const shine = (x: number, y: number) =>
    ellipse(x, y, 38, 15, "#ffffffad", 'transform="rotate(-30 ' + x + " " + y + ')"') +
    ellipse(x - 43, y + 37, 10, 7, "#ffffffc2", 'transform="rotate(-35 ' + (x - 43) + " " + (y + 37) + ')"');
  return (
    '<svg viewBox="0 0 620 460" aria-hidden="true" class="bunny"><defs>' +
    gradient("body", 32, 23, 81) +
    gradient("ear", 30, 18, 92) +
    '<radialGradient id="shade' +
    k +
    '"><stop stop-color="' +
    c[3] +
    '" stop-opacity=".34"/><stop offset="1" stop-color="' +
    c[3] +
    '" stop-opacity="0"/></radialGradient></defs>' +
    ellipse(310, 439, k === 1 ? 276 : 211, 19, "url(#shade" + k + ")") +
    (k === 2 ? orbit() : "") +
    '<g class="jelly">' +
    ear(0, k) +
    ear(1, k) +
    path(body, 'class="body" fill="url(#body' + k + ')"') +
    path(body, 'class="rim" fill="none" stroke="#fff" stroke-opacity=".25" stroke-width="5" transform="translate(4.65 4) scale(.985 .984)"') +
    (k === 1
      ? media()
      : k === 2
        ? '<g class="freckles">' + Array.from({ length: 7 }, (_, i) => circle(5 * (i % 2 ? 1 : -1), i * 14, 4.3, "#fffb")).join("") + "</g>"
        : "") +
    (k === 1 ? shine(151, 256) : shine(189, 251)) +
    (k === 2 ? display() : "") +
    face(k) +
    [238, 382].map((x) => ellipse(x, 435, 32, 19, "url(#body" + k + ")", 'stroke="#fff9" stroke-width="2"')).join("") +
    "</g></svg>"
  );
}

export function rabbit(
  el: HTMLElement,
  color: boolean,
  read: () => {
    analyser?: AnalyserNode;
    meter?: number;
    enabled: boolean;
    warm: number;
    wobble: number;
    mix: number;
    wear: number;
    playing: boolean;
    choice: number;
    activeFX: string;
    bpm: number;
    beats: number;
  },
) {
  const i = color ? 1 : 2;
  el.innerHTML = bunny(i);
  const a = {
    box: el.querySelector(".jelly")!,
    ears: el.querySelectorAll<SVGGElement>(".ear"),
    reels: el.querySelectorAll(".spool"),
    trace: el.querySelector(".trace"),
    bits: el.querySelectorAll(".bit"),
    head: el.querySelector(".playhead"),
    freckles: el.querySelector(".freckles")!,
    body: el.querySelector(".body")!,
    rim: el.querySelector(".rim")!,
  };
  const m = { x: 0, y: 0, vx: 0, vy: 0 },
    p = { x: 0, y: 0 };
  let previous = 0,
    energy = 0,
    spin = 0;
  let phase = 0,
    lastFx = "";
  const reduced = matchMedia("(prefers-reduced-motion: reduce)");
  const samples = new Float32Array(1024);
  const bins = new Uint8Array(512);
  const bands = [1, 3, 8, 24, 75, 240];
  const peak = (from: number, to: number) => {
    let high = 0;
    for (let j = from; j < to; j++) high = Math.max(high, bins[j]);
    return high / 255;
  };
  function updateArt(now: number) {
    const { analyser, meter, enabled, warm, wobble, activeFX, bpm, beats, choice, mix, wear, playing } = read();
    const effect = color ? ["tape", "vinyl", "dust"][choice] : activeFX || "live";
    if (el.dataset.effect !== effect) el.dataset.effect = effect;
    if (color) {
      const strength = enabled ? mix : 0;
      el.style.setProperty("--warmth", String(warm * strength));
      el.style.setProperty("--wear", String(wear * strength));
    }
    const dt = clamp((now - previous) / 1000, 0, 0.04);
    previous = now;
    let sum = 0;
    if (meter !== undefined) {
      samples.copyWithin(0, 32);
      samples.fill(meter, 992);
      sum = 1024 * meter * meter * 0.14;
    }
    if (analyser) {
      analyser.getFloatTimeDomainData(samples);
      for (const x of samples) sum += x * x;
    }
    energy += (Math.min(1, Math.sqrt(sum / 1024) * 7) - energy) * 0.33;

    for (const key of ["x", "y"] as const) {
      const v = key === "x" ? "vx" : "vy";
      m[v] += ((p[key] - m[key]) * 310 - m[v] * 21) * dt;
      m[key] += m[v] * dt;
    }
    const { x, y } = m,
      e = enabled ? energy : 0;
    let sx = 1,
      sy = 1,
      skew = 0;
    if (color) {
      sx = 0.88 + 0.22 * warm;
      sy = 1.23 - 0.54 * warm - 0.03 * e;
      skew = Math.sin(now / 244) * wobble * e * 9;
      if (choice === 2 && (analyser || meter !== undefined)) {
        analyser?.getByteFrequencyData(bins);
        a.bits.forEach((bit, j) => {
          const level =
            playing && !reduced.matches ? (meter === undefined ? peak(bands[j], bands[j + 1]) : Math.min(1, samples[992 - j * 96] * 2)) : 0;
          bit.setAttribute("d", "M0 0v-" + (6 + Math.round(level * 7) * 5));
        });
      }
      if (playing && enabled && !reduced.matches) spin = (spin + dt * (58 + e * 155)) % 360;
      a.reels.forEach((r) => r.setAttribute("transform", "rotate(" + spin + ")"));
    } else {
      // A live scope on the forehead. Hold its last frame during Freeze.
      if (lastFx !== activeFX) {
        lastFx = activeFX;
        if (activeFX) phase = 0;
      }
      if (playing && enabled && activeFX !== "freeze" && !reduced.matches) {
        const speed = activeFX === "reverse" ? -1 : activeFX === "repeat" ? 1 : 1 - 0.8 * clamp(Math.hypot(x, y));
        phase = (1 + phase + (speed * dt * bpm) / (60 * beats)) % 1;
      }
      if (activeFX !== "freeze" || !playing) {
        let d = "";
        for (let j = 0; j < 32; j++) {
          let peak = 0;
          for (let n = j * 32; n < (j + 1) * 32; n++) peak = Math.max(peak, Math.abs(samples[n]));
          const height = 1 + (playing && !reduced.matches ? Math.min(13, peak * 45) : 0);
          d += "M" + (j * 3.8 - 59).toFixed(1) + " " + (-height).toFixed(1) + "v" + (2 * height).toFixed(1);
        }
        a.trace?.setAttribute("d", d);
      }
      const angle = phase * 2 * Math.PI;
      a.head?.setAttribute("transform", "translate(" + (310 + 247 * Math.cos(angle)) + " " + (417 + 35 * Math.sin(angle)) + ")");
      skew = -2 * x;
      sy = 1 - y * 0.15 + (activeFX === "repeat" ? Math.sin((now * 2 * Math.PI * bpm) / 60000 / beats) * 0.065 : 0);
      if (activeFX === "freeze") sy *= 0.84;
      if (activeFX === "reverse") sx = -1;
      const point = clamp(500 + 119 * x, 365, 563),
        top = clamp(36 + y * 91, 21, 129);
      const shape =
        "M283 157 C375 157 " +
        (point - 65) +
        " " +
        (top + 12) +
        " " +
        (point - 12) +
        " " +
        (top - 5) +
        " C" +
        (point + 13) +
        " " +
        (top - 12) +
        " " +
        (point + 26) +
        " " +
        (top + 14) +
        " " +
        (point + 5) +
        " " +
        (top + 40) +
        " C" +
        (point - 30) +
        " " +
        (top + 86) +
        " 458 183 464 290 C489 411 402 443 302 443 C199 443 107 399 107 320 C107 232 176 162 283 157Z";
      a.body.setAttribute("d", shape);
      a.rim.setAttribute("d", shape);
      a.ears[1].style.display = "none";
      a.freckles.setAttribute(
        "transform",
        "translate(" +
          (point - 7) +
          " " +
          (top + 13) +
          ") rotate(" +
          Math.max(-31, (point - 432) * 0.49) +
          ") scale(1 " +
          (0.91 - (top - 36) / 200) +
          ")",
      );
    }
    a.box.setAttribute("transform", "translate(310 443) skewX(" + skew + ") scale(" + sx + " " + sy + ") translate(-310 -443)");
    for (let j = 0; j < 2; j++) {
      if (i === 2 && j) continue;
      const s = j ? 1 : -1;
      const xx = 310 + s * [71, 151, 111][i],
        yy = [142, 224, 205][i];
      const angle = s * (color ? 50 + 5 * warm : 28) + x * 8 + e * 5 * Math.sin(now / 135 + j);
      a.ears[j].setAttribute("transform", "translate(" + xx + " " + yy + ") rotate(" + angle + ") scale(1 " + (color ? 0.91 : 0.97) + ")");
    }
    requestAnimationFrame(updateArt);
  }
  requestAnimationFrame(updateArt);
  return p;
}
