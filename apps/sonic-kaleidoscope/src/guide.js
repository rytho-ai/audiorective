import "../../instrument-controls.js";
import "./guide.css";
const panel = document.querySelector("#instructions");
const help = document.querySelector("#how");
const seen = "audiorective.sonic-kaleidoscope.guide";
help.onclick = () => panel.showModal();
panel.addEventListener("close", () => {
  try {
    localStorage.setItem(seen, "seen");
  } catch {
    /* Storage is optional. */
  }
});
window.addEventListener(
  "keydown",
  (event) => {
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    if ((event.key === "?" || event.key.toLowerCase() === "h") && !event.target.matches("input[type=text], textarea, [contenteditable]")) {
      event.preventDefault();
      event.stopImmediatePropagation();
      if (event.repeat) return;
      if (panel.open) panel.close();
      else panel.showModal();
    } else if (panel.open) event.stopImmediatePropagation();
  },
  true,
);
let first = true;
try {
  first = !localStorage.getItem(seen);
} catch {
  /* Private session. */
}
if (first) panel.showModal();
