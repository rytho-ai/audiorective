import { CATEGORIES, SPECS, type ModuleType } from "../modules/specs";
import { openPop } from "./menus";

const SEARCH = `<svg viewBox="0 0 14 14"><path d="M6 1.5a4.5 4.5 0 1 0 2.7 8.1l3 3 1.3-1.3-3-3A4.5 4.5 0 0 0 6 1.5zm0 1.8a2.7 2.7 0 1 1 0 5.4 2.7 2.7 0 0 1 0-5.4z"/></svg>`;
const norm = (s: string) => s.toLowerCase().replace(/[·\s]/g, "");

/**
 * The module browser of AppEdit.dc.html: a search field, category chips, a list, Enter to add.
 * `add` puts the module in the first free space (the caller dispatches the command and says where it went).
 */
export function openModuleBrowser(add: (type: ModuleType) => void) {
  const types = Object.keys(SPECS) as ModuleType[];
  let query = "";
  let chip: string = "All";
  let cursor = 0;

  const el = document.createElement("div");
  el.id = "module-browser";
  el.style.cssText = "width: 336px; padding: 12px; display: flex; flex-direction: column; gap: 10px;";
  el.innerHTML = `
    <div style="display: flex; justify-content: space-between; align-items: center;"><span style="font-size: 15px;">Add a module</span><span class="kbd">Enter</span></div>
    <div class="field focus">${SEARCH}<input id="mb-q" type="text" placeholder="Search modules" autocomplete="off" spellcheck="false" style="flex: 1; min-width: 0; border: 0; outline: 0; background: transparent; font: inherit; color: inherit;" /><span id="mb-n" class="mute" style="font-weight: 500; font-size: 12px;"></span></div>
    <div id="mb-chips" style="display: flex; flex-wrap: wrap; gap: 6px;"></div>
    <div id="mb-list" style="display: flex; flex-direction: column; gap: 1px; max-height: calc(100vh - 270px); overflow-y: auto;"></div>
    <span class="mute" style="font-weight: 500; font-size: 12px; line-height: 1.35;">Add puts it in the first free space. Arrow keys move, Enter adds, Esc closes.</span>`;

  const matches = () =>
    types.filter((t) => {
      const s = SPECS[t];
      if (chip !== "All" && s.cat !== chip) return false;
      const q = norm(query);
      return !q || norm(s.title).includes(q) || norm(s.blurb).includes(q) || norm(s.cat).includes(q) || t.includes(q);
    });

  const close = openPop(el, { right: 14, top: 12 });
  const list = el.querySelector<HTMLElement>("#mb-list")!;
  const input = el.querySelector<HTMLInputElement>("#mb-q")!;

  const paint = () => {
    const found = matches();
    cursor = Math.max(0, Math.min(cursor, found.length - 1));
    el.querySelector("#mb-n")!.textContent = `${found.length} of ${types.length}`;
    el.querySelector("#mb-chips")!.innerHTML = ["All", ...CATEGORIES]
      .map((c) => `<div class="chip${c === chip ? " on" : ""}" data-chip="${c}" role="button" tabindex="-1" style="cursor: pointer;">${c}</div>`)
      .join("");
    list.innerHTML = found.length
      ? found
          .map((t, i) => {
            const s = SPECS[t];
            return `<div class="mi${i === cursor ? " on" : ""}" data-type="${t}" data-i="${i}" role="option" style="padding: 9px 10px;"><div style="display: flex; flex-direction: column; gap: 3px;"><span style="font-family: 'Barlow Semi Condensed', sans-serif; font-weight: 700; font-size: 16px; letter-spacing: .06em;">${s.title}</span><span class="mute" style="font-size: 12px; font-weight: 500;">${s.blurb}</span></div><div style="display: flex; align-items: center; gap: 10px;"><span class="kbd">${s.cat}</span>${i === cursor ? `<div class="tb acc" style="height: 26px;" data-add="${t}">Add</div>` : ""}</div></div>`;
          })
          .join("")
      : `<div class="mi mute" style="font-weight: 500;">No module matches &ldquo;${query.replace(/</g, "&lt;")}&rdquo;${chip === "All" ? "" : ` in ${chip}`}.</div>`;
  };
  const commit = (t: ModuleType | undefined) => {
    if (!t) return;
    close();
    add(t);
  };

  input.addEventListener("input", () => {
    query = input.value;
    cursor = 0;
    paint();
  });
  el.addEventListener("keydown", (e) => {
    const found = matches();
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      cursor = (cursor + (e.key === "ArrowDown" ? 1 : -1) + found.length) % Math.max(1, found.length);
      paint();
      e.preventDefault();
    } else if (e.key === "Enter") {
      commit(found[cursor]);
      e.preventDefault();
      e.stopPropagation();
    }
  });
  el.addEventListener("click", (e) => {
    const t = e.target as HTMLElement;
    const c = t.closest<HTMLElement>("[data-chip]");
    if (c) {
      chip = c.dataset.chip!;
      cursor = 0;
      paint();
      input.focus();
      return;
    }
    commit(t.closest<HTMLElement>("[data-type]")?.dataset.type as ModuleType | undefined);
  });
  el.addEventListener("pointermove", (e) => {
    const row = (e.target as HTMLElement).closest<HTMLElement>("[data-i]");
    if (row && +row.dataset.i! !== cursor) {
      cursor = +row.dataset.i!;
      paint();
    }
  });
  paint();
  input.focus();
}
