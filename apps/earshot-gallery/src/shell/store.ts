import type { CompassItem, ExhibitId, Readout, ViewMode } from "./types";

export interface HudState {
  view: ViewMode;
  playing: boolean;
  present: Record<ExhibitId, boolean>;
  readout: Readout;
  compass: CompassItem[];
}

/** Tiny external store: the gallery writes, the React HUD reads. */
export class HudStore {
  private state: HudState = {
    view: "firstPerson",
    playing: false,
    present: { radio: true, bird: true, fountain: true },
    readout: { engine: "—", you: "—", facing: "—" },
    compass: [],
  };
  private listeners = new Set<() => void>();

  get = (): HudState => this.state;

  subscribe = (cb: () => void): (() => void) => {
    this.listeners.add(cb);
    return () => this.listeners.delete(cb);
  };

  set(patch: Partial<HudState>): void {
    this.state = { ...this.state, ...patch };
    for (const l of this.listeners) l();
  }
}
