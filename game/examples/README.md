# Procedural warrior

The self-contained ES module is [../client/wow-character.mjs](../client/wow-character.mjs). Its only import is `import * as THREE from 'three'`. It requires a browser with Canvas 2D and WebGL 2; it never loads image files, fonts, models or animation clips. The game already pins Three.js 0.180.0 in `game/package-lock.json`.

Run from the repository root:

```powershell
node game/examples/serve-character.mjs
```

Open <http://127.0.0.1:8092/>. Drag to turn the model, use the wheel to zoom, and toggle running with Space or the button. `CHARACTER_PORT` changes the loopback preview port. The multiplayer client uses the same warrior and gait for the local player and nearby players. It batches body geometry by material and animates each character from its rendered movement.

## Usage

```js
import * as THREE from 'three';
import { createWoWCharacter } from './wow-character.mjs';

const warrior = createWoWCharacter();
scene.add(warrior.mesh);
let isMoving = false;

renderer.shadowMap.enabled = true;
// Configure a shadow-casting light and a receiving ground mesh in your scene.
renderer.setAnimationLoop(time => {
  warrior.updateAnimation(time / 1000, isMoving);
  renderer.render(scene, camera);
});

// When removing a character: warrior.dispose();
```

The factory returns `{ mesh, joints, updateAnimation, dispose }`. `joints` includes the required `torso`, `head`, `leftArm`, `rightArm`, `leftLeg`, `rightLeg`, plus the hips, both shoulder, elbow, knee and ankle pivots, and the sword pivot. Hips parent the torso and legs; torso parents the head and shoulders; shoulders parent their arms. The arms parent elbows and hands. Forward is local **−Z**, up is **+Y**, and the resting soles touch local **Y=0**. The factory's animation never writes the root position, rotation or scale, leaving movement and facing to the game controller.

`updateAnimation(elapsedSeconds, isMoving)` blends between idle and running using elapsed seconds. Each arm reaches a fixed point on the sword grip in both poses. During a run each boot lands on its heel, rolls onto the toe and lifts for the swing. The knee and hip follow the ankle target.

## Resources

The model uses **4,038 triangles, 54 meshes and six 256×256 Canvas textures** for steel, blade steel, gold, leather, cloth and runes. The factory paints the textures once with gradients, brush strokes, chips, stitches and geometric glyphs. All meshes use `MeshStandardMaterial` and cast and receive shadows.

Primitives, extruded plates, materials and maps are shared between character instances. Rigid parts attached to the same joint and using the same material are consolidated into cached buffer geometry. Instances have independent transforms and animation state. Use `warrior.dispose()` instead of disposing shared materials or geometries through a traversal: the factory releases GPU resources after the last character is removed. The cleanup is idempotent. `createHandPaintedTexture(kind, size)` is also exported for independent use; the caller owns and disposes any texture made through that helper directly.

## Verification

```powershell
node game/tests/character-browser.mjs
```

The test renders the actual module in Chrome, verifies the joint hierarchy and geometry budget, planted idle feet, texture variation, shadows, running/idle transitions, unchanged root transforms, shared buffers/materials, and reference-counted cleanup. It also checks a small landscape viewport and asserts that no external assets were requested. Screenshots are written to `.qa-output/game/warrior-*.png`.
