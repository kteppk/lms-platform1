import * as THREE from 'three';

const environments = new WeakMap();

export function setWoodlandEnvironment(scene, camera, enabled) {
  const previous = environments.get(scene);
  if (Boolean(previous) === enabled) return;
  if (previous) {
    previous.sky.removeFromParent();
    previous.sky.geometry.dispose();
    previous.sky.material.dispose();
    scene.fog = previous.fog;
    if (camera && previous.far !== undefined) camera.far = previous.far;
    environments.delete(scene);
  } else {
    const material = new THREE.ShaderMaterial({
      side: THREE.BackSide, depthWrite: false, toneMapped: false,
      uniforms: { skyTint: { value: new THREE.Color() }, skyBlend: { value: 0 } },
      vertexShader: `
        varying vec3 direction;
        void main() {
          direction = position;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: `
        varying vec3 direction;
        uniform vec3 skyTint;
        uniform float skyBlend;
        float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
        float noise(vec2 p) {
          vec2 i = floor(p), f = fract(p);
          f = f * f * (3.0 - 2.0 * f);
          return mix(mix(hash(i), hash(i + vec2(1.,0.)), f.x),
                     mix(hash(i + vec2(0.,1.)), hash(i + 1.), f.x), f.y);
        }
        void main() {
          vec3 d = normalize(direction);
          vec3 color = mix(vec3(.66,.79,.84), vec3(.14,.42,.69), pow(max(d.y, 0.0), .66));
          vec2 uv = d.xz / max(.21, d.y + .32) * vec2(5.5, 4.0);
          float clouds = .61 * noise(uv) + .27 * noise(uv * 2.1) + .12 * noise(uv * 4.3);
          color = mix(color, vec3(.96,.94,.86), smoothstep(.56,.76,clouds) * smoothstep(.03,.35,d.y) * .9);
          float warm = pow(max(dot(d, normalize(vec3(-.55,.56,.38))), 0.), 15.);
          color = mix(color, vec3(1.,.88,.66), warm * .39);
          gl_FragColor = vec4(mix(color, skyTint * (.66 + .34 * max(d.y, 0.0)), skyBlend), 1.0);
        }
      `,
    });
    const sky = new THREE.Mesh(new THREE.SphereGeometry(720, 24, 12), material);
    sky.name = 'Woodland sky';
    sky.frustumCulled = false;
    sky.renderOrder = -1000;
    sky.onBeforeRender = (_renderer, _scene, view) => {
      view.getWorldPosition(sky.position);
      sky.updateMatrixWorld();
    };
    environments.set(scene, { sky, far: camera?.far, fog: scene.fog });
    scene.add(sky);
    scene.fog = new THREE.FogExp2('#a9c3cf', .00165);
    if (camera) camera.far = 1500;
  }
  camera?.updateProjectionMatrix();
}

export function tintWoodlandSky(scene, color, amount) {
  const uniforms = environments.get(scene)?.sky.material.uniforms;
  if (!uniforms) return;
  uniforms.skyTint.value.copy(color).convertLinearToSRGB();
  uniforms.skyBlend.value = amount;
}
