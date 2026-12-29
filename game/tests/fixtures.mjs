import { defaultWorld } from '../shared/DefaultWorld.js';
import { content } from '../content.mjs';

export const slimeSpawns = [
  { id: 'test-slime-1', type: 'slime', x: -32, z: 0 },
  { id: 'test-slime-2', type: 'slime', x: -24, z: -9 },
  { id: 'test-slime-5', type: 'ancientSlime', x: 6, z: 9 },
];
export const combatMap = { revision: 1, level: { ...defaultWorld, spawns: slimeSpawns } };
export const combatContent = { ...content, spawns: slimeSpawns.map(spawn => ({ ...spawn, zone: 'village' })) };
