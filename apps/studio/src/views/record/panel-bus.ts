/** Tiny signal so the recovery list refreshes after a new checkpoint is written. */
import { cell } from "@audiorective/core";
const tick = cell(0);
export const recoveryTick = tick;
export const refreshRecoveryList = () => void (tick.value += 1);
