/** The sentence a Workspace adds when a custom insert cannot play as the song says (no definition, `create` or loading failed, a lane it cannot follow). `problem` completes "effect X ...". */
export function effectInsertWarning(trackName: string, slotId: string, effectId: string, problem: string): string {
  return `Track "${trackName}" insert "${slotId}": effect "${effectId}" ${problem}.`;
}

/** Whether `message` is one `effectInsertWarning` wrote: the insert still plays (dry audio, or without that lane), so an offline render carries on and reports it instead of refusing. */
export function isEffectInsertWarning(message: string): boolean {
  return /^Track "[\s\S]*" insert "[\s\S]*": effect "[\s\S]*" [\s\S]*\.$/.test(message);
}
