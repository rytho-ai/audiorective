import catalog from "../catalog.json";
import "./style.css";
const nav = document.querySelector("#nav");
const link = document.querySelector("#open");
const frame = document.querySelector("#frame");
for (const [index, { id, title }] of catalog.entries()) {
  const item = document.createElement("a");
  item.href = "#" + id;
  const number = document.createElement("small");
  number.textContent = String(index + 1).padStart(2, "0");
  item.append(number, title);
  nav.append(item);
}
function load() {
  const selected = catalog.findIndex((item) => item.id === location.hash.slice(1));
  const index = Math.max(0, selected);
  const { id, app, title } = catalog[index];
  document.title = title + " · Sound Atlas";
  document.querySelector("h1").textContent = title;
  for (const item of nav.children) {
    const active = item.hash === "#" + id;
    item.classList.toggle("on", active);
    if (active) {
      item.setAttribute("aria-current", "page");
      if (nav.scrollWidth > nav.clientWidth) nav.scrollLeft = item.offsetLeft - nav.offsetLeft - 12;
    } else item.removeAttribute("aria-current");
  }
  link.href = "./" + app + "/";
  document.querySelector("#next").onclick = () => (location.hash = catalog[(index + 1) % catalog.length].id);
  const view = document.createElement("iframe");
  view.title = title;
  view.allow = "microphone; autoplay";
  view.src = link.href + "?embed";
  view.onload = () => view.focus();
  frame.replaceChildren(view);
}
window.addEventListener("hashchange", load);
load();
