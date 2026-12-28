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
  ["#ffdf9c", "#ffc365", "#ffa43a", "#e9892a"],
  ["#eedcff", "#d6b2ff", "#bc89ee", "#975ddb"],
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
function tape() {
  let reels = "";
  for (const x of [-62, 62]) {
    reels +=
      '<g transform="translate(' +
      x +
      ' 0)"><g class="spool">' +
      circle(0, 0, 27, "none").replace("/>", ' stroke="currentColor" stroke-width="4"/>') +
      circle(0, 0, 9, "currentColor");
    for (let i = 0; i < 3; i++) reels += path("M-4 4L-10 25H10L4 4Z", 'fill="currentColor" transform="rotate(' + i * 120 + ')"');
    reels += "</g></g>";
  }
  return (
    '<g transform="translate(310 261)" style="color:#e58b32" opacity=".82"><rect x="-112" y="-42" width="224" height="84" rx="9" stroke="currentColor" stroke-width="5" fill="#ffe4b45c"/>' +
    reels +
    [-101, 101].map((x) => circle(x, -31, 4, "currentColor") + circle(x, 31, 4, "currentColor")).join("") +
    '<rect x="-18" y="-10" width="36" height="20" fill="none" stroke="currentColor" stroke-width="4"/></g>'
  );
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
    '<g class="jelly">' +
    ear(0, k) +
    ear(1, k) +
    path(body, 'class="body" fill="url(#body' + k + ')"') +
    path(body, 'class="rim" fill="none" stroke="#fff" stroke-opacity=".25" stroke-width="5" transform="translate(4.65 4) scale(.985 .984)"') +
    (k === 1
      ? tape()
      : k === 2
        ? '<g class="freckles">' + Array.from({ length: 7 }, (_, i) => circle(5 * (i % 2 ? 1 : -1), i * 14, 4.3, "#fffb")).join("") + "</g>"
        : "") +
    shine([238, 151, 207][k], [181, 256, 251][k]) +
    face(k) +
    [238, 382].map((x) => ellipse(x, 435, 32, 19, "url(#body" + k + ")", 'stroke="#fff9" stroke-width="2"')).join("") +
    "</g></svg>"
  );
}

export function rabbit(
  el: HTMLElement,
  color: boolean,
  read: () => { analyser?: AnalyserNode; enabled: boolean; warm: number; wobble: number; activeFX: string; bpm: number; beats: number },
) {
  const i = color ? 1 : 2;
  el.innerHTML = bunny(i);
  const a = {
    box: el.querySelector(".jelly")!,
    ears: el.querySelectorAll<SVGGElement>(".ear"),
    reels: el.querySelectorAll(".spool"),
    freckles: el.querySelector(".freckles")!,
    body: el.querySelector(".body")!,
    rim: el.querySelector(".rim")!,
  };
  const m = { x: 0, y: 0, vx: 0, vy: 0 },
    p = { x: 0, y: 0 };
  let previous = 0,
    energy = 0,
    spin = 0;
  const samples = new Float32Array(1024);
  function updateArt(now: number) {
    const { analyser, enabled, warm, wobble, activeFX, bpm, beats } = read();
    const dt = clamp((now - previous) / 1000, 0, 0.04);
    previous = now;
    let sum = 0;
    if (analyser) {
      analyser.getFloatTimeDomainData(samples);
      for (const x of samples) sum += x * x;
    }
    energy += (Math.min(1, Math.sqrt(sum / 1024) * 7) - energy) * 0.33;

    spin += dt * energy * 200;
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
      a.reels.forEach((r) => r.setAttribute("transform", "rotate(" + spin + ")"));
    } else {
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
