import * as THREE from 'three';

const maps = new Map();
const size = 256;

function seededRandom(seed) {
  return () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 2 ** 32;
}

function bark(ctx, random) {
  ctx.fillStyle = '#b7b7b7';
  ctx.fillRect(0, 0, size, size);
  for (let i = 0; i < 64; i++) {
    const x = random() * size, y = random() * size - 36;
    const width = 1.2 + random() * 7, length = 32 + random() * 160, offset = (random() - .5) * 17;
    const ridge = shift => {
      ctx.beginPath();
      ctx.moveTo(x + shift, y);
      ctx.bezierCurveTo(x + offset + shift, y + length * .28, x - offset + shift, y + length * .79, x + shift, y + length);
    };
    ridge(0);
    ctx.lineWidth = width;
    ctx.strokeStyle = 'rgba(248,248,248,.32)';
    ctx.stroke();
    ridge(width * .54);
    ctx.lineWidth = width * .53;
    ctx.strokeStyle = 'rgba(28,28,28,.48)';
    ctx.stroke();
  }
  for (let i = 0; i < 280; i++) {
    ctx.fillStyle = i % 3 ? 'rgba(35,35,35,.16)' : 'rgba(255,255,255,.27)';
    ctx.fillRect(random() * size, random() * size, .55 + random() * 1.5, 2 + random() * 11);
  }
}

function canopy(ctx, random, needles) {
  ctx.fillStyle = '#9b9b9b';
  ctx.fillRect(0, 0, size, size);
  for (let i = 0; i < 185; i++) {
    const x = random() * size, y = random() * size, radius = 6 + random() * 21;
    const shade = Math.round(100 + random() * 95);
    ctx.fillStyle = `rgb(${shade} ${shade} ${shade})`;
    ctx.beginPath();
    ctx.ellipse(x, y, radius, radius * .67, random() * Math.PI, 0, 2 * Math.PI);
    ctx.fill();
  }
  for (let i = 0; i < (needles ? 430 : 710); i++) {
    const x = random() * size, y = random() * size, length = 4 + random() * 12;
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(needles ? (random() - .5) * 2.4 : random() * Math.PI * 2);
    if (needles) {
      ctx.strokeStyle = i % 4 ? 'rgba(236,236,236,.48)' : 'rgba(45,45,45,.45)';
      ctx.lineWidth = .94;
      ctx.beginPath();
      for (const side of [-1, 1]) for (let j = 0; j < 4; j++) {
        ctx.moveTo(0, j * length * .16);
        ctx.lineTo(side * length * (.36 - j * .065), (j + 1.5) * length * .16);
      }
      ctx.stroke();
    } else {
      const width = length * .32;
      ctx.fillStyle = i % 4 ? 'rgba(232,232,232,.56)' : 'rgba(54,54,54,.4)';
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.quadraticCurveTo(-width, length * .44, 0, length);
      ctx.quadraticCurveTo(width, length * .61, 0, 0);
      ctx.fill();
      ctx.strokeStyle = 'rgba(245,245,245,.22)';
      ctx.lineWidth = .65;
      ctx.beginPath();
      ctx.moveTo(0, 2);
      ctx.lineTo(0, length * .75);
      ctx.stroke();
    }
    ctx.restore();
  }
}

function forestMap(layer) {
  if (maps.has(layer)) return maps.get(layer);
  if (typeof document === 'undefined') return null;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  const random = seededRandom(layer === 'bark' ? 19327 : 50683);
  if (layer === 'bark') bark(ctx, random);
  else canopy(ctx, random, layer === 'needles');
  const map = new THREE.CanvasTexture(canvas);
  map.name = 'forest-' + layer;
  map.colorSpace = THREE.SRGBColorSpace;
  map.wrapS = map.wrapT = THREE.MirroredRepeatWrapping;
  maps.set(layer, map);
  return map;
}

export function forestMaterial(layer, color = '#ffffff', vertexColors = false) {
  const material = new THREE.MeshStandardMaterial({
    color, vertexColors, roughness: .96, flatShading: true,
    side: vertexColors ? THREE.DoubleSide : THREE.FrontSide,
    map: forestMap(layer),
  });
  material.name = 'forest-' + layer;
  return material;
}

export function forestUV(geometry, layer, scale) {
  const uv = geometry.getAttribute('uv');
  const { radius, radiusTop, radiusBottom, height } = geometry.parameters;
  const perimeter = Math.PI * 2 * (radius ?? Math.max(radiusTop, radiusBottom)) * scale.x;
  const length = (height ?? radius * 2) * scale.y;
  const tileWidth = layer === 'bark' ? 2.5 : 3.5;
  const tileHeight = layer === 'bark' ? 3.2 : 3;
  // An even number of mirrored repeats keeps the cylindrical seam continuous.
  const across = Math.max(2, 2 * Math.round(perimeter / (tileWidth * 2)));
  const along = Math.max(1, length / tileHeight);
  for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * across, uv.getY(i) * along);
  return geometry;
}
