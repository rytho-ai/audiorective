import type { EffectChain, AnyEffect } from "@audiorective/effects";
import { createPedal, applyKnob, type Knobs, type PedalType } from "./pedals";

/**
 * The pedal board: shell ids (= pedal types) to live effects inside one `EffectChain`. The chain disposes an effect it removes, so
 * a pedal that comes back is built again from the shell's remembered knob values.
 */
export class Board {
  readonly effects = new Map<string, AnyEffect>();
  constructor(
    readonly context: BaseAudioContext,
    readonly chain: EffectChain,
  ) {}

  /** Builds the pedal (and awaits its worklet) so that `add` itself is synchronous. */
  prepare(type: PedalType, knobs: Knobs): Promise<AnyEffect> {
    return createPedal(type, this.context, knobs);
  }

  add(id: string, fx: AnyEffect, at: number, bypassed = false): void {
    fx.params.bypass.value = bypassed;
    this.effects.set(id, fx);
    this.chain.add(fx, at);
  }

  move(id: string, to: number): void {
    const fx = this.effects.get(id);
    if (fx) this.chain.move(fx, to);
  }

  remove(id: string): void {
    const fx = this.effects.get(id);
    if (!fx) return;
    this.effects.delete(id);
    this.chain.remove(fx);
  }

  bypass(id: string, bypassed: boolean): void {
    const fx = this.effects.get(id);
    if (fx) fx.params.bypass.value = bypassed;
  }

  knob(id: string, type: PedalType, name: string, value: number): void {
    const fx = this.effects.get(id);
    if (fx) applyKnob(type, fx, name, value);
  }
}
