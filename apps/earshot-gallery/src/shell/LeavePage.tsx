import "./shell.css";

/** Plain page shown when the visitor has left the gallery. */
export function LeavePage({ onEnter }: { onEnter: () => void }) {
  return (
    <main className="sg-leave">
      <h1>The gallery lights are off. Come back soon.</h1>
      <p>When you walk back in you start at the entrance. The radio stays where you left it; the other exhibits are as they were.</p>
      <button className="sg-text-btn sg-amber" onClick={onEnter}>
        Back to the gallery
      </button>
    </main>
  );
}
