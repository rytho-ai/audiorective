import { downloadCopy } from "./i18n/download";
import "./download.css";

const platforms = {
  macos: { name: "Mac", format: "AU + VST3 · Universal", file: "macos.pkg" },
  windows: { name: "Windows", format: "VST3 · x64", file: "windows.exe" },
  linux: { name: "Linux", format: "VST3 · x64", file: "linux.zip" },
};
type OS = keyof typeof platforms;

// An iPad requesting a desktop page identifies as a touch-capable Mac.
export function desktopOS(ua: string, touches: number): OS | undefined {
  if (/Android|iPhone|iPod|iPad|Mobile|CrOS/i.test(ua)) return;
  if (/Macintosh|Mac OS X/i.test(ua)) return touches > 0 ? undefined : "macos";
  if (/Windows/i.test(ua)) return "windows";
  if (/Linux (?:x86_64|amd64)/i.test(ua)) return "linux";
}

const copy = () => (document.documentElement.lang.startsWith("zh") ? downloadCopy.zh : downloadCopy.en);
function el<K extends keyof HTMLElementTagNameMap>(tag: K, text?: string) {
  const node = document.createElement(tag);
  if (text) node.textContent = text;
  return node;
}

export function showDownloads(slug: string, title: string, site = false) {
  const lang = copy();
  const preferred = desktopOS(navigator.userAgent, navigator.maxTouchPoints);
  const dialog = el("dialog");
  dialog.className = site ? "plugin-download site-download" : "plugin-download";
  dialog.dataset.languageIgnore = "";
  dialog.setAttribute("aria-labelledby", "plugin-title");
  const close = el("button", "×");
  close.type = "button";
  close.setAttribute("aria-label", lang.close);
  close.onclick = () => dialog.close();
  const heading = el("h2", site ? title : lang.title(title));
  heading.id = "plugin-title";
  const help = preferred ? (slug === "mochi-synth" ? lang.synth : lang.effect) : lang.choose;
  dialog.append(close, heading, el("p", help));

  function link(os: OS) {
    const item = platforms[os];
    const a = el("a");
    const path = `/plugins/${slug}-${item.file}`;
    a.href = site || location.pathname.startsWith("/showroom/apps/") ? path : new URL(path, "https://audiorective.rytho.ai").href;
    a.download = "";
    a.append(el("span", os === preferred ? lang.download(item.name) : item.name), el("small", item.format));
    if (os === preferred) a.className = "primary";
    return a;
  }
  const others = (Object.keys(platforms) as OS[]).filter((os) => os !== preferred).map(link);
  if (preferred) {
    const more = el("details");
    more.append(el("summary", lang.others), ...others);
    dialog.append(link(preferred), more);
  } else dialog.append(...others);
  dialog.append(el("small", lang.unsigned));
  dialog.addEventListener("click", (event) => {
    if (event.target !== dialog) return;
    const box = dialog.getBoundingClientRect();
    if (event.clientX < box.left || event.clientX > box.right || event.clientY < box.top || event.clientY > box.bottom) dialog.close();
  });
  dialog.addEventListener("close", () => dialog.remove(), { once: true });
  document.body.append(dialog);
  dialog.showModal();
}

export function addDownload(kind: "synth" | "color" | "play") {
  const button = el("button");
  button.id = "plugin-download";
  button.type = "button";
  button.dataset.languageIgnore = "";
  button.setAttribute("aria-haspopup", "dialog");
  const label = () => {
    button.title = copy().label;
    button.setAttribute("aria-label", button.title);
  };
  label();
  new MutationObserver(label).observe(document.documentElement, { attributes: true, attributeFilter: ["lang"] });
  button.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3v12m-5-5 5 5 5-5M4 16v4h16v-4"/></svg>';
  button.onclick = () => showDownloads("mochi-" + kind, "Mochi " + kind[0]!.toUpperCase() + kind.slice(1));
  document.getElementById("utilities")!.append(button);
}
