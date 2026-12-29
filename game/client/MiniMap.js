import { brookEnd, brookWidth, brookZ } from '../shared/WoodlandLayout.js';

const colors = [[76,113,66], [100,145,78], [166,132,88], [126,133,130]];

export function makeMapImage(level, ground) {
  const image = document.createElement('canvas');
  const { size, segments, paint } = level.terrain;
  const resolution = image.width = image.height = size > 1024 ? 1024 : 512;
  const ctx = image.getContext('2d', { willReadFrequently: true }), half = size / 2;
  ctx.save();
  ctx.scale(resolution / size, resolution / size);
  ctx.translate(half, half);
  const water = level.objects.filter(({ prefab }) => ['brook', 'realm-water', 'realm-water-round'].includes(prefab));
  // Use the surface height as well as the water footprint, so bank shapes remain visible.
  const maxWater = water.reduce((height, prop) => Math.max(height, prop.position[1]), -Infinity);
  for (const { prefab, position: [x,,z], rotation, scale } of water) {
    ctx.save(); ctx.translate(x, z); ctx.rotate(-rotation[1]); ctx.scale(scale[0], scale[2]);
    ctx.beginPath();
    if (prefab === 'realm-water') ctx.rect(-48, -64, 96, 128);
    else if (prefab === 'realm-water-round') ctx.arc(0, 0, 48, 0, Math.PI * 2);
    else {
      for (const side of [-1, 1]) for (let i = 0; i <= 80; i++) {
        const x = side * (-brookEnd + i * brookEnd / 40);
        ctx.lineTo(x, brookZ(x) + side * (brookWidth(x) + 1.8));
      }
    }
    ctx.fill();
    ctx.restore();
  }
  ctx.restore();
  const pixels = ctx.getImageData(0, 0, resolution, resolution), data = pixels.data, stride = segments + 1;
  const step = size / resolution;
  for (let row = 0; row < resolution; row++) for (let col = 0; col < resolution; col++) {
    const x = (col + .5) * step - half, z = (row + .5) * step - half;
    const i = (row * resolution + col) * 4;
    const height = ground(x, z);
    const surface = paint?.[Math.round((row + .5) * segments / resolution) * stride + Math.round((col + .5) * segments / resolution)] ?? 0;
    const isWater = data[i + 3] !== 0 && height <= maxWater + .15;
    const color = isWater ? [61,122,151] : height > 190 && surface === 3 ? [182,194,193] : colors[surface];
    const shade = isWater ? 1 : Math.max(.69, Math.min(1.19, 1 + (height - ground(x - step, z - step)) * .037));
    for (let channel = 0; channel < 3; channel++) data[i + channel] = color[channel] * shade;
    data[i + 3] = 255;
  }
  ctx.putImageData(pixels, 0, 0);
  const px = v => (v + half) / step;
  for (const { prefab, position: [x,,z], scale, rotation } of level.objects) {
    if (!['bridge', 'abbey', 'realm-hall', 'realm-lighthouse', 'watchtower', 'cottage', 'house'].includes(prefab)) continue;
    ctx.save(); ctx.translate(px(x), px(z)); ctx.rotate(-rotation[1]);
    const width = Math.max(2, (prefab === 'bridge' ? 7 : 10) * scale[0] / step);
    const depth = Math.max(2, (prefab === 'bridge' ? 18 : 10) * scale[2] / step);
    ctx.fillStyle = prefab === 'bridge' ? '#e5c698' : '#f0d7a2';
    ctx.fillRect(-width / 2, -depth / 2, width, depth);
    ctx.restore();
  }
  return image;
}

export function drawMiniMap(canvas, image, size, state, selected, zoom) {
  const ctx = canvas.getContext('2d'), width = canvas.width, height = canvas.height, half = size / 2, p = state.self;
  const span = Math.min(size, [Math.min(size * .66, 120), 420, size][zoom]);
  const centerX = span === size ? 0 : p.x, centerZ = span === size ? 0 : p.z;
  const x = value => width / 2 + (value - centerX) * width / span;
  const z = value => height / 2 + (value - centerZ) * height / span;
  ctx.fillStyle = '#172629'; ctx.fillRect(0, 0, width, height);
  ctx.drawImage(image, x(-half), z(-half), width * size / span, height * size / span);
  const dot = (e, color, radius) => {
    ctx.beginPath(); ctx.arc(x(e.x), z(e.z), radius, 0, Math.PI * 2);
    ctx.strokeStyle = '#161d16'; ctx.lineWidth = 2; ctx.stroke(); ctx.fillStyle = color; ctx.fill();
  };
  for (const m of state.monsters) if (m.hp > 0) dot(m, m.id === selected ? '#ffe4a0' : '#ff8e75', 3.5);
  for (const player of state.players) dot(player, '#96c8ff', 4);
  for (const npc of state.npcs ?? []) dot(npc, '#ffe08b', 4);
  for (const cache of state.recovery?.caches ?? []) dot(cache, '#e6a2ff', 4.5);
  ctx.save();
  ctx.translate(x(p.x), z(p.z));
  ctx.rotate(Math.atan2(p.facing?.x || 0, -(p.facing?.z ?? -1)));
  ctx.beginPath(); ctx.moveTo(0, -11); ctx.lineTo(7, 7); ctx.lineTo(0, 3); ctx.lineTo(-7, 7); ctx.closePath();
  ctx.lineWidth = 3; ctx.strokeStyle = '#122021'; ctx.stroke();
  ctx.fillStyle = '#fff09a'; ctx.fill();
  ctx.restore();
}
