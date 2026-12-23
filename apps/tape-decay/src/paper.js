import { t as translateLabel } from "./i18n";
import { c } from "./stage.js";
// Shared controls and drawing tools for the workshop tables.

function engraving(text, x, y, color, size = 12, align = "center") {
  c.font = "bold " + size + "px monospace";
  c.textAlign = align;
  c.textBaseline = "middle";
  c.fillStyle = color;
  c.fillText(translateLabel(String(text)), x, y);
}

export { engraving };
