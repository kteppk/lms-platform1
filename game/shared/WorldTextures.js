import * as THREE from 'three';

export const worldTextureDefinitions = {
  grass: { size: 8, color: '#81914e', mirrored: true },
  dirt: { size: 6, color: '#b39361', mirrored: true },
  stone: { size: 4, color: '#94958a' },
  wood: { size: 3, color: '#987046' },
  roof: { size: 4, color: '#496874' },
};

export const terrainTextureNames = ['grass', 'dirt', 'stone'];
export const worldTextureMaps = new Map();
const pending = new Map();

function load(name, base) {
  if (worldTextureMaps.has(name)) return Promise.resolve();
  if (pending.has(name)) return pending.get(name);
  const request = new Promise(resolve => {
    let finished = false;
    const finish = texture => {
      if (finished) { texture?.dispose(); return; }
      finished = true;
      clearTimeout(timeout);
      if (texture) {
        texture.colorSpace = THREE.SRGBColorSpace;
        texture.wrapS = texture.wrapT = worldTextureDefinitions[name].mirrored
          ? THREE.MirroredRepeatWrapping : THREE.RepeatWrapping;
        worldTextureMaps.set(name, texture);
      } else {
        console.warn(`World texture ${name} unavailable; using a solid material.`);
      }
      resolve();
    };
    const timeout = setTimeout(() => finish(null), 8000);
    new THREE.TextureLoader().load(new URL(`${name}-v1.webp`, base).href, finish, undefined, () => finish(null));
  }).finally(() => pending.delete(name));
  pending.set(name, request);
  return request;
}

export function loadWorldTextures(names = Object.keys(worldTextureDefinitions), base = new URL('../assets/textures/', import.meta.url)) {
  return Promise.all(names.map(name => load(name, base)));
}

export function configureWorldTextures(renderer) {
  const anisotropy = Math.min(4, renderer.capabilities.getMaxAnisotropy());
  for (const texture of worldTextureMaps.values()) {
    if (texture.anisotropy === anisotropy) continue;
    texture.anisotropy = anisotropy;
    texture.needsUpdate = true;
  }
}

export function terrainMaterial(palette) {
  const material = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: .94 });
  const maps = terrainTextureNames.map(name => worldTextureMaps.get(name));
  if (!maps.some(Boolean)) return material;

  const [grass, dirt, stone] = maps;
  material.customProgramCacheKey = () => 'world-terrain:' + maps.map(map => Number(Boolean(map))).join('');
  material.onBeforeCompile = shader => {
    const uniform = (name, value) => { shader.uniforms[name] = { value }; };
    uniform('grassPaint', grass);
    uniform('dirtPaint', dirt);
    uniform('stonePaint', stone);
    uniform('groundPalette', palette);
    shader.vertexShader = `
      attribute vec4 surfaceWeights;
      varying vec4 groundWeights;
      varying vec3 groundPoint;
      varying vec3 groundNormal;
    ` + shader.vertexShader.replace('#include <begin_vertex>', `#include <begin_vertex>
      groundWeights = surfaceWeights;
      groundPoint = position;
      groundNormal = normal;`);
    shader.fragmentShader = `
      uniform sampler2D grassPaint;
      uniform sampler2D dirtPaint;
      uniform sampler2D stonePaint;
      uniform vec3 groundPalette[4];
      varying vec4 groundWeights;
      varying vec3 groundPoint;
      varying vec3 groundNormal;

      vec3 rockSurface() {
        ${stone ? `
          vec3 weights = pow(abs(normalize(groundNormal)), vec3(4.0));
          weights /= max(dot(weights, vec3(1.0)), .0001);
          vec3 p = groundPoint / 15.0;
          p += .14 * sin(p.yzx * vec3(8.7, 9.1, 7.6));
          vec3 grain = texture2D(stonePaint, p.zy).rgb * weights.x
                     + texture2D(stonePaint, p.xz).rgb * weights.y
                     + texture2D(stonePaint, p.xy).rgb * weights.z;
          return mix(groundPalette[2], grain, .78);
        ` : 'return groundPalette[2];'}
      }
    ` + shader.fragmentShader.replace('#include <color_fragment>', `
      vec3 grassColor = ${grass ? `texture2D(grassPaint, groundPoint.xz / ${worldTextureDefinitions.grass.size.toFixed(1)}).rgb` : 'groundPalette[0]'};
      vec3 dirtColor = ${dirt ? `texture2D(dirtPaint, groundPoint.xz / ${worldTextureDefinitions.dirt.size.toFixed(1)}).rgb` : 'groundPalette[1]'};
      vec3 groundColor = grassColor * groundWeights.x + dirtColor * groundWeights.y;
      if (groundWeights.z + groundWeights.w > .0001) {
        vec3 rock = rockSurface();
        float grain = dot(rock, vec3(.2126, .7152, .0722));
        vec3 snow = groundPalette[3] * mix(.88, 1.08, grain);
        groundColor += rock * groundWeights.z + snow * groundWeights.w;
      }
      float tone = .98 + .08 * sin(groundPoint.x * .091 + groundPoint.z * .07) * cos(groundPoint.z * .123);
      diffuseColor.rgb *= groundColor * tone;
    `);
  };
  return material;
}
