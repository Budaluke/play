// A circle that bursts into sparks, like a hit in Note Highway, with the name
// of the note inside. Flat and light, so that drawing it adds almost no delay.
const SPARKS = 45;
const GRAVITY = 900;                   // Pixels per second, per second.
const STILL = matchMedia('(prefers-reduced-motion: reduce)').matches;
const GOLD = '#ffc857';

export class Splash {
  #canvas;
  #g;
  #sparks = [];
  #flash = 0;
  #last = 0;
  #color = GOLD;
  #name = '';
  #detail = '';

  constructor(canvas) {
    this.#canvas = canvas;
    this.#g = canvas.getContext('2d');
  }

  // Comes before the note has a name, so it starts out gold.
  burst() {
    this.#flash = 1;
    this.#color = GOLD;
    if (STILL) return;
    for (let i = 0; i < SPARKS; i++) {
      const angle = Math.random() * Math.PI * 2;
      const speed = 150 + Math.random() * 420;
      const life = 0.5 + Math.random() * 0.5;
      this.#sparks.push({ x: Math.cos(angle), y: Math.sin(angle), out: speed, fall: -160, dropped: 0, far: 0, life });
    }
  }

  // detail: a few words under the name. Without any, the last ones stay.
  name(text, color, detail = this.#detail) {
    this.#name = text;
    this.#detail = detail;
    this.#color = color;
  }

  // seconds: a clock that always runs.
  draw(seconds) {
    const step = Math.min(0.05, seconds - this.#last);
    this.#last = seconds;
    const g = this.#g;
    const { clientWidth: width, clientHeight: height } = this.#canvas;
    const ratio = Math.min(devicePixelRatio, 2);
    if (this.#canvas.width !== Math.round(width * ratio) || this.#canvas.height !== Math.round(height * ratio)) {
      this.#canvas.width = Math.round(width * ratio);
      this.#canvas.height = Math.round(height * ratio);
    }
    g.setTransform(ratio, 0, 0, ratio, 0, 0);
    g.clearRect(0, 0, width, height);
    g.translate(width / 2, height / 2);

    this.#flash = Math.max(0, this.#flash - step * 3);
    const flash = this.#flash;
    const size = Math.min(width, height) * 0.24;
    const ring = size * (1 + flash * 0.35);

    if (flash > 0) {
      const glow = g.createRadialGradient(0, 0, size * 0.6, 0, 0, size * 2.1);
      glow.addColorStop(0, this.#color);
      glow.addColorStop(1, 'transparent');
      g.globalAlpha = flash * 0.55;
      g.fillStyle = glow;
      g.beginPath();
      g.arc(0, 0, size * 2.1, 0, Math.PI * 2);
      g.fill();
    }
    g.globalAlpha = 1;
    g.fillStyle = '#21162a';
    g.strokeStyle = this.#color;
    g.lineWidth = 5 + flash * 7;
    g.beginPath();
    g.arc(0, 0, ring, 0, Math.PI * 2);
    g.fill();
    g.stroke();

    g.fillStyle = this.#color;
    this.#sparks = this.#sparks.filter((s) => s.life > 0);
    for (const s of this.#sparks) {
      s.life -= step;
      s.far += s.out * step;
      s.fall += GRAVITY * step;
      s.dropped += s.fall * step;
      const side = Math.max(0, s.life) * 13;
      g.fillRect(s.x * (size + s.far) - side / 2, s.y * (size + s.far) + s.dropped - side / 2, side, side);
    }

    g.fillStyle = '#f3e8ff';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.font = `800 ${Math.round(size * 0.8)}px system-ui, sans-serif`;
    g.fillText(this.#name || '--', 0, this.#detail ? size * -0.08 : size * 0.05);
    g.fillStyle = '#b9a3c9';
    g.font = `600 ${Math.round(size * 0.18)}px system-ui, sans-serif`;
    g.fillText(this.#detail, 0, size * 0.48);
  }
}
