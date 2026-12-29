// The snacks, drawn around 0,0 at radius r.
type G = CanvasRenderingContext2D;
const ball = (g: G, x: number, y: number, r: number, c: string) => {
  g.beginPath();
  g.arc(x, y, r, 0, 7);
  g.fillStyle = c;
  g.fill();
  g.beginPath();
  g.ellipse(x - r * 0.35, y - r * 0.4, r * 0.28, r * 0.18, -0.6, 0, 7);
  g.fillStyle = "rgb(255 255 255 / .75)";
  g.fill();
};
export function drawSnack(g: G, i: number, r: number) {
  g.save();
  g.lineCap = "round";
  if (i === 0) {
    // strawberry mochi
    ball(g, 0, r * 0.1, r, "#ff9e8a");
    g.beginPath();
    g.ellipse(-r * 0.3, -r * 0.85, r * 0.42, r * 0.2, 0.5, 0, 7);
    g.ellipse(r * 0.3, -r * 0.85, r * 0.42, r * 0.2, -0.5, 0, 7);
    g.fillStyle = "#7fb069";
    g.fill();
  } else if (i === 1) {
    // bell candy
    g.beginPath();
    g.moveTo(-r, r * 0.6);
    g.bezierCurveTo(-r * 0.55, r * 0.3, -r * 0.75, -r, 0, -r);
    g.bezierCurveTo(r * 0.75, -r, r * 0.55, r * 0.3, r, r * 0.6);
    g.closePath();
    g.lineJoin = "round";
    g.lineWidth = r * 0.25;
    g.strokeStyle = g.fillStyle = "#74c3d6";
    g.stroke();
    g.fill();
    ball(g, 0, r * 0.82, r * 0.26, "#40302b");
    g.beginPath();
    g.moveTo(-r * 0.3, -r * 0.5);
    g.quadraticCurveTo(-r * 0.45, -r * 0.1, -r * 0.5, r * 0.15);
    g.lineWidth = r * 0.16;
    g.strokeStyle = "rgb(255 255 255 / .75)";
    g.stroke();
  } else if (i === 2) {
    // dango on a stick
    g.rotate(0.7);
    g.beginPath();
    g.moveTo(0, -r * 1.25);
    g.lineTo(0, r * 1.45);
    g.lineWidth = r * 0.16;
    g.strokeStyle = "#a9825a";
    g.stroke();
    ball(g, 0, -r * 0.78, r * 0.46, "#f6c869");
    ball(g, 0, 0, r * 0.46, "#efae3e");
    ball(g, 0, r * 0.78, r * 0.46, "#d9922c");
  } else if (i === 4) {
    // a wrapped sweet with your sound in it
    g.fillStyle = "#c9bcf0";
    for (const k of [-1, 1]) {
      g.beginPath();
      g.moveTo(k * r * 0.7, 0);
      g.lineTo(k * r * 1.45, -r * 0.6);
      g.quadraticCurveTo(k * r * 1.2, 0, k * r * 1.45, r * 0.6);
      g.closePath();
      g.fill();
    }
    ball(g, 0, 0, r * 0.88, "#b39ee2");
    g.strokeStyle = "#fffaf2";
    g.lineWidth = r * 0.14;
    g.beginPath();
    [0.22, 0.5, 0.34, 0.16].forEach((h, k) => {
      g.moveTo((k - 1.5) * r * 0.3, -h * r * 0.8 + r * 0.12);
      g.lineTo((k - 1.5) * r * 0.3, h * r * 0.8 + r * 0.12);
    });
    g.stroke();
  } else if (i === 5) {
    g.rotate(-0.22);
    g.lineWidth = r * 0.38;
    ["#ff9386", "#ffb466", "#81c9bd", "#84bcd9"].forEach((color, j) => {
      const x = (j - 1.5) * r * 0.49;
      const h = (0.83 - 0.12 * j) * r;
      g.strokeStyle = color;
      g.beginPath();
      g.moveTo(x, -h);
      g.lineTo(x, h);
      g.stroke();
    });
  } else if (i === 6) {
    // an empty plate
    g.strokeStyle = "#b7a596";
    g.lineWidth = 2;
    g.setLineDash([4, 5]);
    g.beginPath();
    g.arc(0, 0, r, 0, 7);
    g.stroke();
    g.setLineDash([]);
    g.lineWidth = 2.6;
    g.beginPath();
    g.moveTo(-r * 0.4, 0);
    g.lineTo(r * 0.4, 0);
    g.moveTo(0, -r * 0.4);
    g.lineTo(0, r * 0.4);
    g.stroke();
  } else {
    // soda bubbles
    ball(g, -r * 0.35, r * 0.25, r * 0.7, "#9ccb7a");
    ball(g, r * 0.62, -r * 0.15, r * 0.42, "#b7dc98");
    ball(g, -r * 0.05, -r * 0.8, r * 0.3, "#c9e8b0");
    ball(g, r * 0.6, r * 0.75, r * 0.24, "#c9e8b0");
  }
  g.restore();
}
