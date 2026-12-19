/** Dropping records whose note is gone. Records are kept by note ID, so a note deleted elsewhere leaves them orphaned. */

/** The records for which `alive` holds. Returns the same object when nothing is dropped. */
export function sweepRecords<T>(
  records: Readonly<Record<string, T>>,
  alive: (noteId: string, record: T) => boolean,
): { records: Readonly<Record<string, T>>; dropped: readonly string[] } {
  const dropped = Object.keys(records).filter((id) => !alive(id, records[id]));
  if (!dropped.length) return { records, dropped };
  const kept: Record<string, T> = {};
  for (const id of Object.keys(records)) if (!dropped.includes(id)) kept[id] = records[id];
  return { records: kept, dropped };
}
