const svg = (box, content) => '<svg xmlns="http://www.w3.org/2000/svg" shape-rendering="crispEdges" viewBox="' + box + '">' + content + "</svg>";
const faces = [
  "M5 8v2m6-2v2M7 10v1h2v-1",
  "M4 9h2m4 0h2M7 10h2",
  "M4 8h3v2H4zm5 0h3v2H9zM7 9h2",
  "M4 8l2 1m6-1-2 1M7 11v-1h2v1",
  "M4 9V8h2v1m4 0V8h2v1M7 10v1h2v-1",
];
export function pixelDrop(i) {
  return svg(
    "0 0 16 16",
    '<path stroke="#2a1749" fill="var(--c)" d="M2 13V7h1V5h2V3h2V1h2v2h2v2h2v2h1v6h-2v1H4v-1Z"/><path fill="#4b226c" opacity=".35" d="M3 12h8v-1h2v2H3z"/><path fill="white" d="M5 5h2v1H5zM4 6h1v1H4z"/><path fill="none" stroke="#301944" d="' +
      faces[i] +
      '"/><path fill="#ff819a" d="M3 10h2v1H3zm8 0h2v1h-2z"/>',
  );
}
function paintSky() {
  let sky = "";
  for (let i = 0; i < 83; i++) {
    const x = (i * 167) % 399,
      y = (i * i * 41) % 149;
    sky += '<path fill="' + (i % 4 ? "#baa4eb" : "#ffe2a6") + '" d="M' + x + " " + y + (i % 6 ? "h1v1h-1z" : "h1v2h2v1h-2v2h-1v-2h-2v-1h2z") + '"/>';
  }
  for (const [x, y, s] of [
    [-16, 52, 1],
    [312, 39, 0.7],
    [56, 34, 0.42],
    [230, 58, 0.31],
    [362, 94, 1],
    [-15, 98, 0.6],
  ]) {
    sky +=
      '<g transform="translate(' +
      x +
      " " +
      y +
      ") scale(" +
      s +
      ')"><path fill="#9c87db" d="M0 0h4v-4h6v-4h7v-5h6v-3h12v3h5v6h8v3h6v4z"/><path fill="#c9aeeb" d="M4-4h6v-4h7v-5h6v-3h12v3H23v3h-5v4h-7v3H4z"/></g>';
  }
  for (const [y, c] of [
    [144, "#7055a6"],
    [151, "#58428d"],
    [158, "#402d70"],
  ]) {
    sky += '<path fill="' + c + '" d="M0 240';
    for (let i = 0; i <= 100; i++)
      sky += "V" + (y - Math.floor((Math.sin(i * 0.22 + y) + Math.cos(i * 0.47)) * (1 + (4 * Math.abs(i - 50)) / 50))) + "h4";
    sky += 'V240z"/>';
  }
  document.querySelector("#sky").innerHTML = svg(innerWidth < 620 ? "0 0 165 230" : "0 0 400 230", sky).replace(
    "<svg ",
    '<svg preserveAspectRatio="none" ',
  );
}

const preference = "audiorective.pluck.style";
export let pixel = false;

function setLook(on) {
  pixel = on;
  document.documentElement.dataset.style = on ? "pixel" : "glass";
  if (on && !document.querySelector("#sky").firstChild) paintSky();
  const button = document.querySelector("#look");
  button.querySelector("span").textContent = on ? "Glass" : "Pixel";
  button.setAttribute("aria-label", on ? "Switch to glass" : "Switch to pixel art");
}

export function restoreLook() {
  let saved;
  try {
    saved = localStorage.getItem(preference);
  } catch {
    /* Storage is optional. */
  }
  setLook(saved === "pixel");
}

export function switchLook() {
  setLook(!pixel);
  try {
    localStorage.setItem(preference, document.documentElement.dataset.style);
  } catch {
    /* Keep the choice for this visit. */
  }
}
