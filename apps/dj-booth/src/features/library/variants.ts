// features/library/variants.ts: the analyses the library keeps for each track, one per variant (the beat model, its clean-up, the key
// model, tags and chords that made it). A pure in-memory index (no DOM, no IndexedDB) so the bound and the lookups can be checked alone;
// the controller mirrors every change into the `variants` store of `db.ts`.
//
// Bound: at most `MAX_VARIANTS_PER_TRACK` variants per track. A new result beyond that drops the one saved longest ago (the one the user
// has least recently produced), so a track costs at most six analyses (roughly 100 to 300 KB each) however many models the user tries.
export const MAX_VARIANTS_PER_TRACK = 6;

export interface VariantRecord {
  /** store key: the track id and the variant, see `variantKey` */
  vid: string;
  /** the track id */
  id: string;
  /** the variant name (`Analysis.variant`) */
  model: string;
  /** when this result was written (ms); the oldest goes first when the bound is hit */
  savedAt: number;
  /** approximate stored size, for the storage figure */
  bytes: number;
}

export const variantKey = (id: string, model: string) => `${id}\u0000${model}`;

export class VariantStore<R extends VariantRecord> {
  private byTrack = new Map<string, Map<string, R>>();

  constructor(private readonly max = MAX_VARIANTS_PER_TRACK) {}

  get(id: string, model: string): R | undefined {
    return this.byTrack.get(id)?.get(model);
  }
  /** every variant of a track, newest first */
  variantsOf(id: string): R[] {
    return [...(this.byTrack.get(id)?.values() ?? [])].sort((a, b) => b.savedAt - a.savedAt);
  }
  has(id: string): boolean {
    return (this.byTrack.get(id)?.size ?? 0) > 0;
  }
  /** number of tracks that have at least one variant */
  get tracks(): number {
    return this.byTrack.size;
  }
  /** total bytes of every variant */
  get bytes(): number {
    let n = 0;
    for (const m of this.byTrack.values()) for (const r of m.values()) n += r.bytes;
    return n;
  }
  /** add or replace a variant; returns the records the bound dropped (delete them from storage too) */
  put(rec: R): R[] {
    let m = this.byTrack.get(rec.id);
    if (!m) this.byTrack.set(rec.id, (m = new Map()));
    m.set(rec.model, rec);
    const dropped: R[] = [];
    while (m.size > this.max) {
      let oldest: R | undefined;
      for (const r of m.values()) if (r !== rec && (!oldest || r.savedAt < oldest.savedAt)) oldest = r;
      if (!oldest) break;
      m.delete(oldest.model);
      dropped.push(oldest);
    }
    return dropped;
  }
  /** forget every variant of a track; returns them (their keys are the storage keys to delete) */
  deleteTrack(id: string): R[] {
    const m = this.byTrack.get(id);
    this.byTrack.delete(id);
    return m ? [...m.values()] : [];
  }
  clear() {
    this.byTrack.clear();
  }
}
