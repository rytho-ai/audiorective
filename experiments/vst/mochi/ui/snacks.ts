// The four snacks, drawn around 0,0 at radius r.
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
  } else {
    // soda bubbles
    ball(g, -r * 0.35, r * 0.25, r * 0.7, "#9ccb7a");
    ball(g, r * 0.62, -r * 0.15, r * 0.42, "#b7dc98");
    ball(g, -r * 0.05, -r * 0.8, r * 0.3, "#c9e8b0");
    ball(g, r * 0.6, r * 0.75, r * 0.24, "#c9e8b0");
  }
  g.restore();
}
