import "./i18n";
import "./style.css";
import { createShell, SKINS, type Shell, type SkinName, type ViewName } from "./shell";

const shell: Shell = createShell(document.getElementById("stage")!, { skin: "field" });

// ---------- top bar: skins and views ----------
const VIEW_LABELS: Record<ViewName, string> = { angle: "Angle", top: "Top", front: "Front", side: "Side", screen: "Screen" };
const hex = (n: number) => "#" + n.toString(16).padStart(6, "0");
const skinBar = document.querySelector<HTMLElement>(".devices")!;
const viewBar = document.querySelector<HTMLElement>(".views")!;
const mark = (bar: HTMLElement, key: string, attr: "skin" | "view") =>
  bar.querySelectorAll("button").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset[attr] === key)));

(Object.entries(SKINS) as [SkinName, (typeof SKINS)[SkinName]][]).forEach(([key, k]) => {
  const b = document.createElement("button");
  b.type = "button";
  b.dataset.skin = key;
  const sw = document.createElement("span");
  sw.className = "sw";
  sw.style.background = hex(k.plate.color);
  sw.style.boxShadow = `inset 0 -4px 0 ${hex(k.shell)}`;
  b.append(sw, document.createTextNode(k.label));
  b.addEventListener("click", () => {
    shell.setSkin(key);
    mark(skinBar, key, "skin");
  });
  skinBar.append(b);
});
mark(skinBar, "field", "skin");

(Object.keys(VIEW_LABELS) as ViewName[]).forEach((name) => {
  const b = document.createElement("button");
  b.type = "button";
  b.dataset.view = name;
  b.textContent = VIEW_LABELS[name];
  b.addEventListener("click", () => {
    shell.view(name);
    mark(viewBar, name, "view");
  });
  viewBar.append(b);
});
mark(viewBar, "angle", "view");

void import("./app").then((m) => m.startApp(shell));
