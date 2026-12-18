import { chainText, movePedal } from "./chain";
import type { Ctx } from "./ctx";
import { $, el } from "./dom";
import { PEDAL_TYPES } from "./defs";
import { ampEl, pedalEl } from "./gear";

export function renderRow(ctx: Ctx): void {
  const row = $("#rig-row", ctx.root);
  row.innerHTML = "";
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.classList.add("cables");
  row.append(svg);
  row.append(el("div", "gear inplate", `<i class="hole"></i>INPUT`));
  for (const item of ctx.state.chain) {
    const g = pedalEl(ctx, item.id, false);
    g.classList.add("gear");
    row.append(g);
  }
  if (ctx.state.chain.length < PEDAL_TYPES.length) {
    const add = el("button", "gear addslot", "<b>＋</b>Add pedal");
    add.addEventListener("click", () => $("#rig-lib", ctx.root).scrollIntoView({ behavior: "smooth", block: "center" }));
    row.append(add);
  }
  const amp = ampEl(ctx, false);
  amp.classList.add("gear");
  amp.addEventListener("click", () => ctx.select("amp"));
  row.append(amp);
  requestAnimationFrame(() => drawCables(row, svg));
  $("#rig-chaintext", ctx.root).textContent = chainText(ctx);
}

export function drawCables(row: HTMLElement, svg: SVGSVGElement): void {
  const r = row.getBoundingClientRect();
  const at = (e: Element, side: "in" | "out"): [number, number] => {
    const b = e.getBoundingClientRect();
    return [(side === "in" ? b.left - 2 : b.right + 2) - r.left, b.top - r.top + b.height * 0.18 + 9];
  };
  const plate = row.querySelector(".inplate");
  const amp = row.querySelector(".ampstack .head");
  if (!plate || !amp) return;
  const pts: [number, number][] = [
    (() => {
      const b = plate.getBoundingClientRect();
      return [b.right - r.left - 8, b.top - r.top + b.height / 2];
    })(),
  ];
  for (const p of row.querySelectorAll(".pedal")) pts.push(at(p, "in"), at(p, "out"));
  const ab = amp.getBoundingClientRect();
  pts.push([ab.left - r.left + 27, ab.bottom - r.top - 1]);
  svg.setAttribute("width", String(r.width));
  svg.setAttribute("height", String(r.height));
  svg.innerHTML = "";
  for (let i = 0; i < pts.length; i += 2) {
    const [x1, y1] = pts[i]!;
    const [x2, y2] = pts[i + 1]!;
    const last = i === pts.length - 2;
    const sag = last ? 70 : 34 + Math.abs(x2 - x1) * 0.1;
    const d = last
      ? `M${x1},${y1} C${x1 + 40},${y1 + sag} ${x2},${y2 + sag} ${x2},${y2}`
      : `M${x1},${y1} C${x1 + 16},${y1 - sag} ${x2 - 16},${y2 - sag} ${x2},${y2}`;
    for (const [w, c] of [
      [7, "#050506"],
      [5, "#16171a"],
      [1.4, "#ffffff22"],
    ] as const) {
      const p = document.createElementNS("http://www.w3.org/2000/svg", "path");
      p.setAttribute("d", d);
      p.setAttribute("fill", "none");
      p.setAttribute("stroke", c);
      p.setAttribute("stroke-width", String(w));
      p.setAttribute("stroke-linecap", "round");
      svg.append(p);
    }
  }
}

/** Drag a pedal to reorder; dropping off the floor (or Escape) cancels. Returns the cleanup. */
export function installRowDrag(ctx: Ctx): () => void {
  const row = $("#rig-row", ctx.root);
  let drag: { p: HTMLElement; id: string; x0: number; y0: number; moved: boolean } | null = null;

  const down = (e: PointerEvent) => {
    const p = (e.target as Element).closest<HTMLElement>(".pedal");
    if (!p || (e.target as Element).closest(".cap2, .stomp")) return;
    drag = { p, id: p.dataset.k!, x0: e.clientX, y0: e.clientY, moved: false };
    p.setPointerCapture(e.pointerId);
  };
  const move = (e: PointerEvent) => {
    if (!drag) return;
    const dx = e.clientX - drag.x0;
    const dy = e.clientY - drag.y0;
    if (!drag.moved && Math.hypot(dx, dy) < 6) return;
    drag.moved = true;
    drag.p.classList.add("drag");
    drag.p.style.transform = `translate(${dx}px, ${dy}px) rotate(${Math.max(-4, Math.min(4, dx / 40))}deg)`;
  };
  const end = (e: { clientX: number; clientY: number }, cancel: boolean) => {
    if (!drag) return;
    const d = drag;
    drag = null;
    d.p.classList.remove("drag");
    d.p.style.transform = "";
    if (!d.moved) {
      ctx.select(d.id);
      return;
    }
    const fr = $(".floor", ctx.root).getBoundingClientRect();
    if (cancel || e.clientY < fr.top - 30 || e.clientY > fr.bottom + 30) {
      ctx.render();
      ctx.toast("Cancelled. Order unchanged.");
      return;
    }
    const others = [...row.querySelectorAll<HTMLElement>(".pedal")].filter((x) => x !== d.p);
    let ix = others.findIndex((x) => e.clientX < x.getBoundingClientRect().left + x.getBoundingClientRect().width / 2);
    if (ix < 0) ix = others.length;
    if (!movePedal(ctx, d.id, ix)) ctx.render();
    ctx.select(d.id);
  };
  const up = (e: PointerEvent) => end(e, false);
  const cancel = (e: PointerEvent) => end(e, true);
  const esc = (e: KeyboardEvent) => {
    if (e.key === "Escape" && drag) end({ clientX: drag.x0, clientY: drag.y0 }, true);
  };
  row.addEventListener("pointerdown", down);
  row.addEventListener("pointermove", move);
  row.addEventListener("pointerup", up);
  row.addEventListener("pointercancel", cancel);
  addEventListener("keydown", esc);
  return () => removeEventListener("keydown", esc);
}
