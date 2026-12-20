/** What every score operation factory (`setTempoOperation`, `writeRangeOperation` and the others) accepts. */
export type ScoreOperationOptions = Readonly<{
  /** The label of the operation's Undo step; default: an English name such as "Tempo". An app that speaks another language passes its own. */
  label?: string;
}>;
