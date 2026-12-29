import * as THREE from '../vendor/three.module.js';
import { paintedMaterial, paintedUV } from '../shared/ObjectTextures.js';
export { paintedMaterial, paintedUV, roofGeometry } from '../shared/ObjectTextures.js';
export { loadWorldTextures, configureWorldTextures } from '../shared/WorldTextures.js';

const materials = new Map();

export function roadSurface(width) {
  let material=materials.get('road');
  if (!material) {
    // The blend uses a second UV set, independent of the repeating dirt map.
    const pixels=new Uint8Array(128*64*4);
    for (let y=0;y<64;y++) for (let x=0;x<128;x++) {
      const edge=Math.min(y,63-y)/63;
      const wobble=.018*Math.sin(x*.43)+.012*Math.sin(x*1.13);
      const t=THREE.MathUtils.clamp((edge-.005+wobble)/.14,0,1);
      const alpha=Math.round(t*t*(3-2*t)*255), offset=(y*128+x)*4;
      pixels[offset]=pixels[offset+1]=pixels[offset+2]=alpha;pixels[offset+3]=255;
    }
    const mask=new THREE.DataTexture(pixels,128,64);mask.channel=1;
    mask.magFilter=mask.minFilter=THREE.LinearFilter;mask.needsUpdate=true;
    material=paintedMaterial('dirt','#e5dac6').clone();
    material.alphaMap=mask;material.transparent=true;material.depthWrite=false;
    materials.set('road',material);
  }
  const geometry=new THREE.PlaneGeometry(width,4.6);
  geometry.setAttribute('uv1',geometry.attributes.uv.clone());
  paintedUV(geometry,'dirt');
  return new THREE.Mesh(geometry,material);
}

