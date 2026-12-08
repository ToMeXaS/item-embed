import pngjs from 'pngjs';
import { MemoryPack } from '@mcr/core';

const { PNG } = pngjs;
const enc = new TextEncoder();

function png(): Uint8Array {
  const p = new PNG({ width: 2, height: 2 });
  p.data.fill(255);
  return new Uint8Array(PNG.sync.write(p));
}

export function fixturePack(id = 'vanilla', textureName = 'stick'): MemoryPack {
  const files = new Map<string, Uint8Array>([
    ['assets/minecraft/items/stick.json', enc.encode(JSON.stringify({ model: { type: 'minecraft:model', model: 'minecraft:item/stick' } }))],
    ['assets/minecraft/models/item/generated.json', enc.encode(JSON.stringify({ parent: 'builtin/generated' }))],
    ['assets/minecraft/models/item/stick.json', enc.encode(JSON.stringify({ parent: 'minecraft:item/generated', textures: { layer0: `minecraft:item/${textureName}` } }))],
    [`assets/minecraft/textures/item/${textureName}.png`, png()],
    // armour: a generated item that is worn as iron (has a 3D form)
    ['assets/minecraft/items/iron_chestplate.json', enc.encode(JSON.stringify({ model: { type: 'minecraft:model', model: 'minecraft:item/stick' } }))],
    ['assets/minecraft/equipment/iron.json', enc.encode(JSON.stringify({ layers: { humanoid: [{ texture: 'minecraft:iron' }] } }))],
    ['assets/minecraft/textures/entity/equipment/humanoid/iron.png', png()],
  ]);
  return new MemoryPack(id, files, `${id}-hash`);
}
