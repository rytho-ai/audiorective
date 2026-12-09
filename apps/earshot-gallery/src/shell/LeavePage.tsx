import "./shell.css";

/** Plain page shown when the visitor has left the gallery. */
export function LeavePage({ onEnter }: { onEnter: () => void }) {
  return (
    <main className="sg-leave">
      <h1>展廳關燈了，等你回來</h1>
      <p>再走進來時你會回到入口；收音機留在你離開時的位置，其他展品照舊。</p>
      <button className="sg-text-btn sg-amber" onClick={onEnter}>
        回到展廳
      </button>
    </main>
  );
}
