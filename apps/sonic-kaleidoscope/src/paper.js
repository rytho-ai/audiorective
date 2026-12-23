import { t as translateLabel } from "./i18n";
import { $, button, c, stage } from "./stage.js";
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

export { workshopTools, engraving, workshopPaper };
