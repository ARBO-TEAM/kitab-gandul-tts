// Shared Motlab canvas helpers and Kitab Kuning palette for Kitab Gandul TTS Studio.
const q = new URLSearchParams(location.search), S = parseFloat(q.get('scale') || '1'), W = 1920, H = 1080;
const cv = document.getElementById('c'); cv.width = W * S; cv.height = H * S;
const ctx = cv.getContext('2d');

const PARCHMENT = '#FBF7EE', INK = '#1E1B16', EMERALD = '#1B5E3A', GOLD = '#7A5414';
const GOLD_LIGHT = '#D4A853', SUBTLE = '#F3ECE0', BORDER = '#D8CDB9';
const CREAM = PARCHMENT;
const FONT = '"Segoe UI", system-ui, -apple-system, sans-serif';
const SERIF = '"Georgia", "Times New Roman", serif';
const ARABIC = '"Amiri", "Traditional Arabic", "Scheherazade New", "Segoe UI", serif';

const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x));
const ease = x => 1 - Math.pow(1 - clamp(x), 3);
const easeInOutCubic = x => { x = clamp(x); return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2; };
const easeOutBack = x => {
  const c1 = 1.70158, c3 = c1 + 1, t = clamp(x) - 1;
  return 1 + c3 * t * t * t + c1 * t * t;
};
const smoothstep = x => { x = clamp(x); return x * x * (3 - 2 * x); };
const prog = (t, a, b) => clamp((t - a) / (b - a));

const _pendingAssets = [];

function loadImg(src) {
  const p = new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      if (img.decode) img.decode().catch(() => {}).then(() => resolve(img));
      else resolve(img);
    };
    img.onerror = () => reject(new Error(`Failed to load image: ${src}`));
    img.src = src;
  });
  _pendingAssets.push(p);
  return p;
}

function roundRectPath(c, x, y, w, h, r) {
  const rad = Math.min(r, w / 2, h / 2);
  c.beginPath();
  c.moveTo(x + rad, y);
  c.arcTo(x + w, y, x + w, y + h, rad);
  c.arcTo(x + w, y + h, x, y + h, rad);
  c.arcTo(x, y + h, x, y, rad);
  c.arcTo(x, y, x + w, y, rad);
  c.closePath();
}

function drawPill(c, text, x, y, bg, fg, font, padX = 22, padY = 12, border = null) {
  c.save();
  c.font = font;
  const metrics = c.measureText(text);
  const fontSize = parseFloat((font.match(/(\d+(?:\.\d+)?)px/) || [0, 24])[1]);
  const w = Math.ceil(metrics.width + padX * 2);
  const h = Math.ceil(fontSize + padY * 2);
  roundRectPath(c, x, y, w, h, h / 2);
  c.fillStyle = bg;
  c.fill();
  if (border) {
    c.strokeStyle = border;
    c.lineWidth = 2;
    c.stroke();
  }
  c.fillStyle = fg;
  c.textAlign = 'left';
  c.textBaseline = 'middle';
  c.fillText(text, x + padX, y + h / 2 + 1);
  c.restore();
  return { w, h };
}

function scene(total, draw, extraPromises = []) {
  window.TOTAL = total;
  window.renderAt = t => {
    ctx.setTransform(S, 0, 0, S, 0, 0);
    ctx.globalAlpha = 1;
    draw(t);
  };
  window.ready = Promise.all([document.fonts.ready, ..._pendingAssets, ...extraPromises])
    .then(() => window.renderAt(parseFloat(q.get('t') || '0')));
}
