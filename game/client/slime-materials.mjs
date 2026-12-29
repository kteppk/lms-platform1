import * as THREE from '../vendor/three.module.js';

const WIDTH = 512, HEIGHT = 256;
const materials = new Map();

const styles = {
  slime: { colors: ['#bbdf66', '#689337', '#263f24'], roughness: .31, draw: drawBubbles },
  mossSlime: { colors: ['#6dac86', '#31796d', '#193e38'], roughness: .76, draw: drawMoss },
  ancientSlime: { colors: ['#aea0c5', '#5b4b78', '#2b263f'], roughness: .62, draw: drawCracks },
  mud_chunk: { colors: ['#b18b5b', '#61442c', '#211b16'], roughness: .94, draw: drawMud },
  night_wisp: { colors: ['#b2f8f2', '#61a7e5', '#2e4280'], roughness: .37, emissive: '#3e98ef', draw: drawBubbles },
};

function drawMud(ctx) {
  const random = seeded(74309);
  for (let i = 0; i < 420; i++) {
    const x = random() * WIDTH, y = random() * HEIGHT;
    const size = 2 + random() * 17;
    acrossSeam(x, size, px => {
      ctx.fillStyle = i % 3 ? '#28190e51' : '#e4b67a3d';
      ctx.beginPath();
      ctx.moveTo(px - size, y + size * .2);
      ctx.lineTo(px - size * .2, y - size * .55);
      ctx.lineTo(px + size, y - size * .18);
      ctx.lineTo(px + size * .3, y + size * .4);
      ctx.closePath();
      ctx.fill();
    });
  }
}

function seeded(seed) {
  return () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 2 ** 32;
}

function canvasContext() {
  const canvas = document.createElement('canvas');
  canvas.width = WIDTH;
  canvas.height = HEIGHT;
  return canvas.getContext('2d');
}

function texture(ctx, name) {
  const map = new THREE.CanvasTexture(ctx.canvas);
  map.name = name;
  map.colorSpace = THREE.SRGBColorSpace;
  map.wrapS = THREE.RepeatWrapping;
  return map;
}

function acrossSeam(x, radius, draw) {
  draw(x);
  if (x - radius < 0) draw(x + WIDTH);
  if (x + radius > WIDTH) draw(x - WIDTH);
}

function ellipse(ctx, x, y, rx, ry, color) {
  ctx.beginPath();
  ctx.ellipse(x, y, rx, ry, 0, 0, Math.PI * 2);
  ctx.fillStyle = color;
  ctx.fill();
}

function drawBubbles(ctx) {
  const random = seeded(93159);
  for (let i = 0; i < 55; i++) {
    const x = (i * 47 + random() * 18) % WIDTH, y = 34 + random() * 166;
    const radius = i < 12 ? 9 + random() * 9 : 1.8 + random() * 5.2;
    acrossSeam(x, radius, px => {
      const gel = ctx.createRadialGradient(px - radius * .3, y - radius * .34, .6,
        px, y, radius);
      gel.addColorStop(0, 'rgba(232,252,177,.8)');
      gel.addColorStop(.56, 'rgba(158,206,76,.16)');
      gel.addColorStop(.87, 'rgba(51,93,36,.36)');
      gel.addColorStop(1, 'rgba(41,77,30,.66)');
      ellipse(ctx, px, y, radius, radius * .74, gel);
      ctx.beginPath();
      ctx.ellipse(px, y, radius * .85, radius * .63, 0, Math.PI * 1.01, Math.PI * 1.64);
      ctx.lineWidth = Math.max(.85, radius * .14);
      ctx.strokeStyle = 'rgba(239,255,193,.68)';
      ctx.stroke();
    });
  }
}

function drawMoss(ctx) {
  const random = seeded(64127);
  const greens = ['#425c31', '#677d33', '#8e9e46', '#a7af58', '#586a3d'];
  for (let patch = 0; patch < 23; patch++) {
    const x = (patch * 121 + random() * 28) % WIDTH;
    const y = 20 + random() * 146;
    const radius = 11 + random() * 15;
    acrossSeam(x, radius * 1.5, px => {
      const edge = ctx.createRadialGradient(px, y, radius * .25, px, y, radius * 1.28);
      edge.addColorStop(0, 'rgba(38,59,35,.96)');
      edge.addColorStop(.61, 'rgba(57,77,38,.9)');
      edge.addColorStop(1, 'rgba(46,73,35,0)');
      ellipse(ctx, px, y, radius * 1.38, radius * .93, edge);
    });
    for (let tuft = 0; tuft < 48; tuft++) {
      const angle = random() * Math.PI * 2, distance = Math.sqrt(random()) * radius;
      const px = (x + Math.cos(angle) * distance + WIDTH) % WIDTH;
      const py = y + Math.sin(angle) * distance * .72;
      const length = 1.4 + random() * 5.5;
      const shade = greens[Math.floor(random() * greens.length)];
      acrossSeam(px, length, nx => {
        ellipse(ctx, nx, py + 1, length * .83, length * .69, '#354a2d');
        ellipse(ctx, nx, py, length * .77, length * .59, shade);
      });
    }
  }
}

function drawCracks(ctx) {
  const glow = canvasContext();
  if (glow) {
    glow.fillStyle = '#000000';
    glow.fillRect(0, 0, WIDTH, HEIGHT);
  }
  const random = seeded(42503), cols = 8, rows = 6, step = WIDTH / cols;
  const nodes = Array.from({ length: rows + 1 }, (_, row) => {
    const line = Array.from({ length: cols }, (_, col) =>
      [col * step + (random() - .5) * 24, row * HEIGHT / rows + (random() - .5) * 16]);
    line.push([line[0][0] + WIDTH, line[0][1]]);
    return line;
  });
  function line(context, a, b, offset) {
    context.beginPath();
    context.moveTo(a[0] + offset, a[1]);
    context.lineTo((a[0] + b[0]) * .5 + offset + (b[1] - a[1]) * .12,
      (a[1] + b[1]) * .5 - (b[0] - a[0]) * .1);
    context.lineTo(b[0] + offset, b[1]);
    context.stroke();
  }
  for (let row = 0; row <= rows; row++) for (let col = 0; col < cols; col++) {
    const a = nodes[row][col];
    const edges = [nodes[row][col + 1]];
    if (row < rows) edges.push(nodes[row + 1][col]);
    for (const b of edges) {
      const bright = row > 0 && row < rows && random() > .24;
      for (const offset of [-WIDTH, 0, WIDTH]) {
        ctx.strokeStyle = '#30293f';
        ctx.lineWidth = 5.1;
        line(ctx, a, b, offset);
        ctx.strokeStyle = bright ? '#d9b7f9' : '#7a6b90';
        ctx.lineWidth = bright ? 1.65 : .95;
        line(ctx, a, b, offset);
        if (!bright || !glow) continue;
        glow.strokeStyle = '#5c3195';
        glow.lineWidth = 4.1;
        line(glow, a, b, offset);
        glow.strokeStyle = '#eee5ff';
        glow.lineWidth = 1.65;
        line(glow, a, b, offset);
      }
    }
  }
  return glow ? texture(glow, 'slime-cracks-glow') : null;
}

export function slimeMaterial(type, fallbackColor) {
  if (materials.has(type)) return materials.get(type);
  const style = Object.hasOwn(styles, type) ? styles[type] : null;
  const ctx = style && canvasContext();
  if (!ctx) {
    const solid = new THREE.MeshStandardMaterial({ color: fallbackColor, roughness: .8 });
    materials.set(type, solid);
    return solid;
  }
  const gradient = ctx.createLinearGradient(0, 0, 0, HEIGHT);
  style.colors.forEach((color, i) => gradient.addColorStop(i * .5, color));
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, WIDTH, HEIGHT);
  const emissiveMap = style.draw(ctx) ?? null;
  const material = new THREE.MeshStandardMaterial({
    map: texture(ctx, 'slime-pattern-' + type),
    roughness: style.roughness,
    emissiveMap,
    emissive: style.emissive ?? (emissiveMap ? '#ac82f0' : '#000000'),
    emissiveIntensity: .72,
  });
  material.name = 'slime-surface-' + type;
  materials.set(type, material);
  return material;
}
