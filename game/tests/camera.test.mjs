import test from 'node:test';
import assert from 'node:assert/strict';
import { CameraRig, cameraDirection } from '../client/camera.mjs';
test('movement follows the camera at every angle without exceeding server speed', () => {
  assert.deepEqual(cameraDirection(0,-1,0), { x:0, z:-1 });
  const east = cameraDirection(0,-1,Math.PI / 2);
  assert.ok(Math.abs(east.x + 1) < 1e-9 && Math.abs(east.z) < 1e-9);
  for (let yaw = -Math.PI; yaw <= Math.PI; yaw += .04) for (const [x,z] of [[1,1],[-1,-1],[1,0],[0,-1]]) {
    const v = cameraDirection(x,z,yaw);
    assert.ok(Math.abs(v.x) <= 1 && Math.abs(v.z) <= 1 && Math.hypot(v.x,v.z) <= 1.000000001);
  }
});
test('camera bounds keep the view above ground and permit full rotation', () => {
  const rig = { view: { yaw: 5 * Math.PI, pitch: -3, distance: 1000 } };
  CameraRig.prototype.normalize.call(rig);
  assert.equal(rig.view.pitch, .3); assert.equal(rig.view.distance, 40);
  assert.ok(Math.abs(Math.abs(rig.view.yaw) - Math.PI) < 1e-9);
});
