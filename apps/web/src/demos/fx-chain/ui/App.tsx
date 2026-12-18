import { Fragment, useState } from "react";
import { useValue } from "@audiorective/react";
import { EngineProvider, INITIAL_BOARD, useEngine } from "../audio/engine";
import type { InsertKey } from "../audio/FxChain";
import { FX, FX_KEYS, type FxKey } from "../audio/fxParams";
import { AddMenu } from "./AddMenu";
import { Pedal } from "./Pedal";
import { PEDALS } from "./pedals";
import { Transport } from "./Transport";
import "./styles.css";

/** The chain's order with the on-board inserts replaced, in sequence, by `shown`; off-board inserts keep their slots. */
function mergeOrder(order: readonly InsertKey[], board: ReadonlySet<FxKey>, shown: InsertKey[]): InsertKey[] {
  let i = 0;
  return order.map((k) => (board.has(k) ? shown[i++]! : k));
}

function Board() {
  const { chain: chainCell, setOrder } = useEngine();
  const chain = useValue(chainCell);
  const [board, setBoard] = useState<ReadonlySet<FxKey>>(() => new Set(INITIAL_BOARD));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // wet / send level of every effect, so the readout and LEDs follow the chain
  const levels = FX_KEYS.map((k) => useValue(FX[k].wet(chain)));
  const isOn = (k: FxKey) => levels[FX_KEYS.indexOf(k)]! > 0;

  const inserts = chain.order.filter((k) => board.has(k));
  const fixed = FX_KEYS.filter((k) => FX[k].kind !== "insert" && board.has(k));
  const onCount = [...inserts, ...fixed].filter(isOn).length;
  const flow = inserts.filter(isOn).map((k) => PEDALS[k].name);

  async function move(k: InsertKey, dir: -1 | 1) {
    const i = inserts.indexOf(k);
    const j = i + dir;
    if (busy || j < 0 || j >= inserts.length) return;
    const shown = [...inserts];
    [shown[i], shown[j]] = [shown[j]!, shown[i]!];
    setBusy(true);
    setError(null);
    try {
      await setOrder(mergeOrder(chain.order, board, shown));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Reorder failed");
    } finally {
      setBusy(false);
    }
  }
  const remove = (k: FxKey) => {
    FX[k].wet(chain).value = 0;
    setBoard((b) => new Set([...b].filter((x) => x !== k)));
  };
  const add = (k: FxKey) => {
    FX[k].wet(chain).value = FX[k].on;
    setBoard((b) => new Set([...b, k]));
  };

  return (
    <>
      <div className="fx-board" role="group" aria-label="Pedalboard, signal flows left to right" aria-busy={busy}>
        {inserts.map((k, i) => (
          <Fragment key={k}>
            <Pedal id={k} chain={chain} onMove={(dir) => void move(k, dir)} onRemove={() => remove(k)} />
            {i < inserts.length - 1 && (
              <span className="fx-arrow" aria-hidden="true">
                →
              </span>
            )}
          </Fragment>
        ))}
        {fixed.length > 0 && (
          <span className="fx-sep" title="Sends run in parallel and rejoin before the compressor, so their position does not matter">
            Sends · master
          </span>
        )}
        {fixed.map((k) => (
          <Pedal key={k} id={k} chain={chain} onRemove={() => remove(k)} />
        ))}
        <AddMenu available={FX_KEYS.filter((k) => !board.has(k))} onAdd={add} />
      </div>
      <div className="demo-readout">
        <output aria-live="polite">{error ?? (busy ? "Reordering" : `${onCount} of ${inserts.length + fixed.length} on`)}</output>
        <output>{`in → ${flow.length ? `${flow.join(" → ")} → ` : ""}out`}</output>
      </div>
    </>
  );
}

export function App() {
  return (
    <EngineProvider>
      <section className="demo-panel demo-panel--lead">
        <div className="demo-panel-header">
          <span>Pedalboard</span>
          <span className="demo-tool">FxChain · @audiorective/effects</span>
        </div>
        <Transport />
        <Board />
      </section>
    </EngineProvider>
  );
}
