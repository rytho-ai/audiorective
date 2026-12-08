import "./shell.css";

/** Plain page shown when the visitor has left the gallery. */
export function LeavePage({ onEnter }: { onEnter: () => void }) {
  return (
    <main className="sg-leave">
      <span className="sg-mono sg-kicker">Exhibit 03 · 已離開展廳</span>
      <h1>
        展廳關燈了，
        <br />
        等你回來
      </h1>
      <p>耳機可以先放下。再走進來時你會回到入口；收音機留在你離開時的位置（放在桌上就還在桌上），其他展品照舊。</p>
      <button className="sg-go sg-amber-btn" onClick={onEnter}>
        回到展廳
      </button>
    </main>
  );
}
