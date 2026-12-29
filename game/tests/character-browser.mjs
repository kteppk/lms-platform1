import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import { createCharacterPreviewServer } from '../examples/serve-character.mjs';

const server = createCharacterPreviewServer();
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const output = new URL('../../.qa-output/game/', import.meta.url);
await fs.mkdir(output, { recursive: true });
let browser;
try {
  browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
  const errors = [], requests = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
  page.on('request', request => requests.push(new URL(request.url()).pathname));
  await page.goto(`http://127.0.0.1:${server.address().port}/`);
  await page.waitForFunction(() => Boolean(window.warriorPreview?.renderer.info.render.calls));
  const stats = await page.evaluate(async () => {
    const THREE = await import('three'), { createWoWCharacter } = await import('/wow-character.mjs');
    const preview = window.warriorPreview, first = preview.character, other = createWoWCharacter();
    first.updateAnimation(0, false); first.mesh.rotation.set(0, 0, 0); first.mesh.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(first.mesh);
    const geometrySet = new Set(), materialSet = new Set();
    let triangles = 0, meshes = 0, shadows = true, finite = true;
    first.mesh.traverse(object => {
      if (!object.isMesh) return;
      meshes++; triangles += (object.geometry.index?.count ?? object.geometry.attributes.position.count) / 3;
      geometrySet.add(object.geometry); materialSet.add(object.material);
      shadows &&= object.castShadow && object.receiveShadow;
      for (const attr of Object.values(object.geometry.attributes)) finite &&= Array.from(attr.array).every(Number.isFinite);
    });
    let sharedBuffers = true, sharedMaterials = true;
    other.mesh.traverse(object => { if (object.isMesh) { sharedBuffers &&= geometrySet.has(object.geometry); sharedMaterials &&= materialSet.has(object.material); } });
    const j = first.joints;
    const hierarchy = j.torso.parent === j.hips && j.head.parent === j.torso && j.leftArm.parent === j.leftShoulder && j.rightArm.parent === j.rightShoulder && j.leftShoulder.parent === j.torso && j.rightShoulder.parent === j.torso && j.leftLeg.parent === j.hips && j.rightLeg.parent === j.hips;
    const maps = [...materialSet].map(m => m.map);
    const paint = [...materialSet].every(m => m.isMeshStandardMaterial && m.map?.isCanvasTexture && m.map.colorSpace === THREE.SRGBColorSpace && m.map.image.width === 256);
    // Quantify actual albedo variation: a solid color is not a painted texture.
    const variations = maps.map(map => {
      const data = map.image.getContext('2d').getImageData(0, 0, 256, 256).data;
      let min = 255, max = 0;
      for (let i = 0; i < data.length; i += 4) { min = Math.min(min, data[i]); max = Math.max(max, data[i]); }
      return max - min;
    });
    const transform = [2, 3, 4]; other.mesh.position.set(...transform); other.mesh.rotation.y = .6;
    for (let i = 0; i <= 90; i++) other.updateAnimation(i / 60, true);
    const running = { left: other.joints.leftLeg.rotation.x, right: other.joints.rightLeg.rotation.x, knee: other.joints.leftKnee.rotation.x, arm: other.joints.leftArm.rotation.x };
    const runningDifference = Math.abs(running.left) + Math.abs(running.arm);
    const grips = [other.mesh.getObjectByName('leftHand'), other.mesh.getObjectByName('rightHand')];
    const feet = [other.joints.leftAnkle, other.joints.rightAnkle];
    const gait = feet.map(() => ({ heelUp: 0, toeUp: 0, clearance: 0, contactFrames: 0 }));
    let gripError = 0, groundPenetration = 0;
    // Sample one complete stride. World-space contact catches a flat boot even
    // when the ankle joint itself is rotating to cancel the knee.
    for (let frame = 0; frame < 72; frame++) {
      other.updateAnimation(1.5 + frame * 2 * Math.PI / (72 * 9), true);
      other.mesh.updateMatrixWorld(true);
      feet.forEach((foot, i) => {
        const heel = foot.localToWorld(new THREE.Vector3(0, -.2, .245)).y - transform[1];
        const toe = foot.localToWorld(new THREE.Vector3(0, -.2, -.485)).y - transform[1];
        const low = Math.min(heel, toe);
        gait[i].heelUp = Math.max(gait[i].heelUp, heel - toe);
        gait[i].toeUp = Math.max(gait[i].toeUp, toe - heel);
        gait[i].clearance = Math.max(gait[i].clearance, low);
        if (Math.abs(low) < .001) gait[i].contactFrames++;
        groundPenetration = Math.max(groundPenetration, -low);
        const grip = other.joints.weapon.localToWorld(new THREE.Vector3(0, i === 0 ? -.745 : -.255, 0));
        gripError = Math.max(gripError, grip.distanceTo(grips[i].getWorldPosition(new THREE.Vector3())));
      });
    }
    const rootUnchanged = other.mesh.position.toArray().every((v, i) => v === transform[i]) && other.mesh.rotation.y === .6;
    for (let i = 133; i < 234; i++) other.updateAnimation(i / 60, false);
    const stopped = Math.abs(other.joints.leftLeg.rotation.x) < 1e-5;
    const restingPose = other.joints.torso.scale.y;
    other.updateAnimation(4, false); const breathing = Math.abs(other.joints.torso.scale.y - restingPose) > 1e-4;
    let prematureDisposals = 0;
    for (const map of new Set(maps)) map.addEventListener('dispose', () => prematureDisposals++);
    other.dispose(); other.dispose();
    const safeDispose = prematureDisposals === 0;
    first.mesh.rotation.y = .3;
    return { triangles, meshes, bounds: { min: box.min.toArray(), max: box.max.toArray() }, shadows, finite, hierarchy, paint, maps: new Set(maps).size, variations, sharedBuffers, sharedMaterials, runningDifference, gripError, groundPenetration, gait, rootUnchanged, stopped, breathing, safeDispose };
  });
  console.log(JSON.stringify(stats));
  assert.ok(stats.triangles < 12000, 'Character stays within a mid-poly budget');
  assert.ok(stats.meshes < 70, 'Rigid parts are consolidated per material and joint');
  assert.ok(Math.abs(stats.bounds.min[1]) < 1e-5, 'Resting sole lies on Y=0');
  assert.ok(stats.bounds.max[1] > 3.5 && stats.bounds.max[0] - stats.bounds.min[0] > 2.8, 'Heroic proportions');
  for (const name of ['shadows', 'finite', 'hierarchy', 'paint', 'sharedBuffers', 'sharedMaterials', 'rootUnchanged', 'stopped', 'breathing', 'safeDispose']) assert.equal(stats[name], true, name);
  assert.equal(stats.maps, 6); assert.ok(stats.variations.every(v => v > 40));
  assert.ok(stats.runningDifference > .3);
  assert.ok(stats.gripError < .001, 'Both hands stay centered on the hilt throughout a stride');
  assert.ok(stats.groundPenetration < .001, 'Boot soles stay above ground throughout a stride');
  for (const foot of stats.gait) {
    assert.ok(foot.heelUp > .35 && foot.toeUp > .15, 'Each boot rolls from heel to toe');
    assert.ok(foot.contactFrames > 25 && foot.clearance > .25, 'Each foot has a planted phase and a lifted swing');
  }
  await page.screenshot({ path: fileURLToPath(new URL('warrior-idle.png', output)) });
  await page.mouse.move(1000, 600); await page.mouse.down(); await page.mouse.move(850, 600); await page.mouse.up();
  await page.screenshot({ path: fileURLToPath(new URL('warrior-three-quarter.png', output)) });
  await page.mouse.move(850, 600); await page.mouse.down(); await page.mouse.move(1000, 600); await page.mouse.up();
  await page.locator('#motion').click();
  await page.waitForTimeout(450);
  await page.screenshot({ path: fileURLToPath(new URL('warrior-run.png', output)) });
  await page.keyboard.press('Space'); assert.equal(await page.locator('#motion').getAttribute('aria-pressed'), 'false');
  // Touch-sized viewport uses the same self-contained asset and renderer.
  await page.setViewportSize({ width: 844, height: 390 });
  await page.screenshot({ path: fileURLToPath(new URL('warrior-mobile.png', output)) });
  const disposed = await page.evaluate(() => {
    const preview = window.warriorPreview, textures = new Set();
    preview.character.mesh.traverse(o => { if (o.material?.map) textures.add(o.material.map); });
    let count = 0; textures.forEach(t => t.addEventListener('dispose', () => count++));
    preview.renderer.setAnimationLoop(null); preview.character.dispose(); preview.character.dispose();
    return count;
  });
  assert.equal(disposed, 6, 'Final owner releases all textures exactly once');
  assert.deepEqual(errors, []);
  assert.deepEqual([...new Set(requests)].sort(), ['/', '/vendor/three.core.js', '/vendor/three.module.js', '/wow-character.mjs']);
  console.log('PASS: self-contained textured warrior, joint hierarchy, planted idle feet, running/idle blend, stable caller transform, shared buffers and materials, safe GPU cleanup, desktop/mobile WebGL and zero external asset requests.');
} finally { await browser?.close(); await new Promise(resolve => server.close(resolve)); }
