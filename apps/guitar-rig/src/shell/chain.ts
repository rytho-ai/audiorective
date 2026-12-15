import type { Ctx } from "./ctx";
import { PEDALS, type PedalType } from "./defs";
import type { ChainChange, ChainItem } from "./types";

const names = (c: ChainItem[]) => c.map((x) => PEDALS[x.type].name).join(" → ");

/** Apply a chain edit, render it, emit `chain`; a refusal restores the previous chain, selection and bypass. */
export function commitChain(ctx: Ctx, next: ChainItem[], change: ChainChange, sel?: string): void {
  const { state } = ctx;
  const snap = { chain: state.chain, on: { ...state.on }, sel: state.sel };
  state.chain = next;
  if (change.kind === "add") state.on[change.id] = true;
  if (change.kind === "remove") state.on[change.id] = false;
  if (sel) state.sel = sel;
  ctx.render();
  ctx.emit("chain", { order: next.map((x) => ({ ...x })), change }, () => {
    Object.assign(state, { chain: snap.chain, on: snap.on, sel: snap.sel });
    ctx.render();
  });
}

export function addPedal(ctx: Ctx, type: PedalType): void {
  const { state } = ctx;
  if (state.chain.some((x) => x.id === type)) return;
  const next = [...state.chain, { id: type, type }];
  ctx.toast(`${PEDALS[type].name} added before the amp`);
  commitChain(ctx, next, { kind: "add", id: type, type, at: next.length - 1 }, type);
}

export function removePedal(ctx: Ctx, id: string): void {
  const { state } = ctx;
  const from = state.chain.findIndex((x) => x.id === id);
  if (from < 0) return;
  const item = state.chain[from]!;
  ctx.toast(`${PEDALS[item.type].name} removed. Add it back from the library.`);
  commitChain(
    ctx,
    state.chain.filter((x) => x.id !== id),
    { kind: "remove", id, type: item.type, from },
    "amp",
  );
}

export function movePedal(ctx: Ctx, id: string, to: number, sel?: string): boolean {
  const { state } = ctx;
  const from = state.chain.findIndex((x) => x.id === id);
  if (from < 0 || to < 0 || to >= state.chain.length || from === to) return false;
  const next = state.chain.filter((x) => x.id !== id);
  next.splice(to, 0, state.chain[from]!);
  ctx.toast("Order: " + names(next) + " → Amp");
  commitChain(ctx, next, { kind: "reorder", id, from, to }, sel);
  return true;
}

export const chainText = (ctx: Ctx) =>
  "Guitar → " + ctx.state.chain.map((x) => PEDALS[x.type].name + (ctx.state.on[x.id] ? "" : " (off)")).join(" → ") + " → Amp";
