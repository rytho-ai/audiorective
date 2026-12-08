import { useValue } from "@audiorective/react";
import { ConsolePanel, ConsoleUnmounted, type ConsoleItem, type ExhibitId } from "../shell";
import { EXHIBIT_IDS, session } from "../engine";
import { useEngine } from "./context";

const BASE: Record<ExhibitId, Omit<ConsoleItem, "volume" | "muted" | "selected">> = {
  radio: { id: "radio", no: "01", name: "旋轉收音機", color: "#ff6a3d", where: "在旋轉台上" },
  bird: { id: "bird", no: "02", name: "飛鳥", color: "#5fd4c0", where: "空中繞圈" },
  fountain: { id: "fountain", no: "03", name: "噴泉", color: "#8fa2ff", where: "固定不動" },
};
const RADIO_NOTE = { turntable: "掛在旋轉台上：台子一轉，聲音就繞著你轉。", table: "放在木桌上：它不動，聲音就留在原地。" };
const NOTES: Record<Exclude<ExhibitId, "radio">, string> = {
  bird: "沿著空中的圈飛，聲音從頭頂掠過。",
  fountain: "固定不動，靠近才聽得清楚。",
};

const dirName = (a: number) => {
  const abs = Math.abs(a);
  if (abs < 15) return "正前方";
  if (abs > 165) return "正後方";
  return (a < 0 ? "左" : "右") + (abs < 90 ? "前" : "後");
};

/** Picked exhibit's distance and direction from the visitor. Its own component, so a 10 Hz readout never re-renders the rows. */
function Readout() {
  const { ui } = useEngine();
  const r = useValue(ui.readout);
  return (
    <div
      className="sg-glass sg-mono"
      data-testid="readout"
      style={{ borderRadius: 14, padding: "10px 14px", marginBottom: 8, fontSize: 12, display: "flex", justifyContent: "space-between" }}
    >
      <span>{r ? BASE[r.id].name : "—"}</span>
      <span>{r ? `${r.distance.toFixed(1)} m · ${dirName(r.angle)} ${Math.abs(r.angle)}°` : "—"}</span>
    </div>
  );
}

/** The console: every number comes from the engine's params and cells, nothing is copied into React state. */
function ConsoleBody() {
  const eng = useEngine();
  const { ui, strips } = eng;
  // fixed three exhibits, so the hook order is constant
  const volume = EXHIBIT_IDS.map((id) => useValue(strips[id].params.volume)); // eslint-disable-line react-hooks/rules-of-hooks
  const muted = EXHIBIT_IDS.map((id) => useValue(strips[id].params.muted)); // eslint-disable-line react-hooks/rules-of-hooks
  const selected = useValue(ui.selected);
  const radioOn = useValue(ui.radioOn);

  const items: ConsoleItem[] = EXHIBIT_IDS.map((id, i) => ({
    ...BASE[id],
    ...(id === "radio" && radioOn === "table" ? { where: "在木桌上" } : {}),
    volume: Math.round(volume[i] * 100),
    muted: muted[i],
    selected: selected === id,
  }));
  return (
    <>
      <Readout />
      <ConsolePanel
        items={items}
        note={selected ? (selected === "radio" ? RADIO_NOTE[radioOn] : NOTES[selected]) : "點一個展品來選它。"}
        onVolume={(id, v) => eng.setVolume(id, v / 100)}
        onMute={(id) => eng.setMuted(id, !strips[id].params.muted.value)}
        onPick={(id) => (ui.selected.value = id)}
        onUnmount={() => (ui.consoleOn.value = false)}
        moveLabel={radioOn === "table" ? "搬回旋轉台 →" : undefined}
        onMoveHint={() =>
          radioOn === "table"
            ? session.binding?.dropRadio("turntable")
            : console.info("[shell] drag the radio onto the table, or press B to carry it back")
        }
      />
    </>
  );
}

/** The console slot: mounted or the dashed "unmounted" card. The flag lives in the engine, so an agent can flip it too. */
export function Console() {
  const { ui } = useEngine();
  const on = useValue(ui.consoleOn);
  return on ? <ConsoleBody /> : <ConsoleUnmounted onMount={() => (ui.consoleOn.value = true)} />;
}
