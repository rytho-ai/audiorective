import { useValue } from "@audiorective/react";
import { ConsolePanel, ConsoleUnmounted, type ConsoleItem, type ExhibitId } from "../shell";
import { EXHIBIT_IDS } from "../engine";
import { useEngine } from "./context";

const BASE: Record<ExhibitId, Omit<ConsoleItem, "volume" | "muted" | "selected">> = {
  radio: { id: "radio", name: "Spinning Radio", color: "#ff6a3d" },
  bird: { id: "bird", name: "Flying Bird", color: "#5fd4c0" },
  fountain: { id: "fountain", name: "Fountain", color: "#8fa2ff" },
};

/** The console: every number comes from the engine's params and cells, nothing is copied into React state. */
function ConsoleBody() {
  const eng = useEngine();
  const { ui, strips } = eng;
  // fixed three exhibits, so the hook order is constant
  const volume = EXHIBIT_IDS.map((id) => useValue(strips[id].params.volume)); // eslint-disable-line react-hooks/rules-of-hooks
  const muted = EXHIBIT_IDS.map((id) => useValue(strips[id].params.muted)); // eslint-disable-line react-hooks/rules-of-hooks
  const selected = useValue(ui.selected);

  const items: ConsoleItem[] = EXHIBIT_IDS.map((id, i) => ({
    ...BASE[id],
    volume: Math.round(volume[i] * 100),
    muted: muted[i],
    selected: selected === id,
  }));
  return (
    <ConsolePanel
      items={items}
      onVolume={(id, v) => eng.setVolume(id, v / 100)}
      onMute={(id) => eng.setMuted(id, !strips[id].params.muted.value)}
      onPick={(id) => (ui.selected.value = id)}
      onUnmount={() => (ui.consoleOn.value = false)}
    />
  );
}

/** The console slot: mounted or the dashed "unmounted" card. The flag lives in the engine, so an agent can flip it too. */
export function Console() {
  const { ui } = useEngine();
  const on = useValue(ui.consoleOn);
  return on ? <ConsoleBody /> : <ConsoleUnmounted onMount={() => (ui.consoleOn.value = true)} />;
}
