import { t as translateLabel } from "./i18n";
import { $, button, c, dot, grad, line, stage, hypot, local, rect, path } from "./stage.js";
// Shared controls and drawing tools for the workshop tables.
function workshopTools(names, choose) {
  const row = document.createElement("div");
  row.className = "switches";
  $("extra").append(row);
  const keys = names.map((name, i) => {
    const key = button(name, () => {
      mark(i);
      choose(i);
    });
    row.append(key);
    return key;
  });
  function mark(i) {
    keys.forEach((key, j) => {
      key.classList.toggle("selected", i === j);
      key.setAttribute("aria-pressed", i === j);
    });
  }
  mark(0);
  return mark;
}
function engraving(text, x, y, color, size = 12, align = "center") {
  c.font = "bold " + size + "px monospace";
  c.textAlign = align;
  c.textBaseline = "middle";
  c.fillStyle = color;
  c.fillText(translateLabel(String(text)), x, y);
}
function brass(x, y, r) {
  dot(x + 1, y + 3, r + 1, "#160d09ab");
  dot(x, y, r, grad(x - r, y - r, x + r, y + r, "#8d5426", "#ffe3a2", "#b28146", "#704527", "#ffca76"), "#522f14", 1);
  dot(x, y, r * 0.64, "", "#654424", 0.9);
  line(x - r * 0.4, y + r * 0.23, x + r * 0.4, y - r * 0.23, "#654424", 1.6);
}
function workshopPaper(paint) {
  const sheet = document.createElement("canvas");
  sheet.width = 2000;
  sheet.height = 1000;
  const target = sheet.getContext("2d");
  // Cache the static layer at the stage resolution.
  paint();
  target.drawImage(stage, 0, 0);
  return sheet;
}
function textile(x, y, X, Y, w, col) {
  const length = hypot(X - x, Y - y);
  local(x, y, Math.atan2(Y - y, X - x), () => {
    rect(0, -w * 0.5, length, w, w * 0.47, col);
    line(1, w * 0.27, length - 1, w * 0.27, "#190d144f", w * 0.34);
    line(1, -w * 0.25, length - 1, -w * 0.25, "#fff4d34a", w * 0.23);
    c.beginPath();
    for (let i = 3; i < length - 2; i += 3.6) {
      c.moveTo(i - 1, -w * 0.35);
      c.lineTo(i + 1, w * 0.35);
    }
    path(null, "#fff4d32b", 0.8);
  });
}
export { workshopTools, engraving, brass, workshopPaper, textile };
