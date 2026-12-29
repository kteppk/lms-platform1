import * as THREE from 'three';
import { worldTextureDefinitions as definitions, worldTextureMaps as maps } from './WorldTextures.js';

const materials = new Map();

export function paintedMaterial(name, tint = '#ffffff') {
  const map = maps.get(name) ?? null;
  const key = `${name}:${tint}:${map?.id ?? 'solid'}`;
  if (!materials.has(key)) {
    const color = new THREE.Color(map ? '#ffffff' : definitions[name].color).multiply(new THREE.Color(tint));
    const material = new THREE.MeshStandardMaterial({ map, color, roughness:1, flatShading:true });
    material.name = `painted-${name}`;
    materials.set(key,material);
  }
  return materials.get(key);
}

export function paintedUV(geometry, name) {
  const size = definitions[name].size, uv = geometry.attributes.uv, p = geometry.attributes.position, n = geometry.attributes.normal;
  const { width, height, depth } = geometry.parameters;
  const timber = name === 'wood' && geometry.type === 'BoxGeometry';
  for (let i=0; i<p.count; i++) {
    const x=p.getX(i), y=p.getY(i), z=p.getZ(i);
    if (geometry.type === 'PlaneGeometry') uv.setXY(i,x/size,y/size);
    else if (geometry.type === 'CylinderGeometry') {
      const parameters = geometry.parameters;
      if (Math.abs(n.getY(i)) > .9) uv.setXY(i,x/size,-z/size);
      else uv.setXY(i,uv.getX(i)*2*Math.PI*Math.max(parameters.radiusTop,parameters.radiusBottom)/size,y/size);
    } else {
      const nx=Math.abs(n.getX(i)), ny=Math.abs(n.getY(i)), nz=Math.abs(n.getZ(i));
      if (ny>nx && ny>nz) {
        if (timber && width > depth) uv.setXY(i,-z/size,x/size);
        else uv.setXY(i,x/size,-z/size);
      } else if (nx>nz) {
        if (timber && depth > height) uv.setXY(i,y/size,-z/size);
        else uv.setXY(i,-z/size,y/size);
      } else if (timber && width > height) uv.setXY(i,y/size,x/size);
      else uv.setXY(i,x/size,y/size);
    }
  }
  return geometry;
}

export function roofGeometry(radius, height) {
  // Each slope has its own planar UVs: shingle rows follow the eaves.
  const geometry = new THREE.ConeGeometry(radius,height,4,1,true).toNonIndexed();
  const p=geometry.attributes.position, uv=geometry.attributes.uv;
  for (let i=0; i<p.count; i+=3) {
    const points=[0,1,2].map(j => new THREE.Vector3().fromBufferAttribute(p,i+j));
    const base=points.filter(v => v.y<0), left=base[0], right=base[1];
    const direction=right.clone().sub(left).normalize();
    const slope=Math.hypot(height,radius/Math.SQRT2);
    points.forEach((v,j) => uv.setXY(i+j,v.clone().sub(left).dot(direction)/4,(v.y+height/2)/height*slope/4));
  }
  geometry.type='PaintedRoofGeometry'; geometry.parameters={radius,height};
  return geometry;
}
