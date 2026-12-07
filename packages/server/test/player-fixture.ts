import pngjs from 'pngjs';
import { MemoryPack } from '@mcr/core';

const { PNG } = pngjs;
const enc = new TextEncoder();
export function png(w: number, h: number, rgb: [number, number, number]): Uint8Array {
  const p = new PNG({ width: w, height: h });
  for (let i = 0; i < w * h; i++) p.data.set([...rgb, 255], i * 4);
  return new Uint8Array(PNG.sync.write(p));
}

/** Minimal vanilla-like pack: iron armour, a sword, default skins. */
export function playerPack(): MemoryPack {
  const json = (v: unknown) => enc.encode(JSON.stringify(v));
  const files = new Map<string, Uint8Array>([
    ['assets/minecraft/models/item/generated.json', json({ parent: 'builtin/generated' })],
    ['assets/minecraft/items/iron_helmet.json', json({ model: { type: 'minecraft:model', model: 'minecraft:item/iron_helmet' } })],
    ['assets/minecraft/models/item/iron_helmet.json', json({ parent: 'minecraft:item/generated', textures: { layer0: 'minecraft:item/iron_helmet' } })],
    ['assets/minecraft/textures/item/iron_helmet.png', png(2, 2, [200, 200, 200])],
    ['assets/minecraft/items/stick.json', json({ model: { type: 'minecraft:model', model: 'minecraft:item/stick' } })],
    ['assets/minecraft/models/item/stick.json', json({ parent: 'minecraft:item/generated', textures: { layer0: 'minecraft:item/stick' } })],
    ['assets/minecraft/textures/item/stick.png', png(2, 2, [120, 80, 40])],
    ['assets/minecraft/equipment/iron.json', json({ layers: { humanoid: [{ texture: 'minecraft:iron' }] } })],
    ['assets/minecraft/textures/entity/equipment/humanoid/iron.png', png(64, 32, [220, 220, 220])],
    ['assets/minecraft/textures/entity/player/wide/steve.png', png(64, 64, [1, 1, 1])],
    ['assets/minecraft/textures/entity/player/slim/alex.png', png(64, 64, [2, 2, 2])],
  ]);
  return new MemoryPack('vanilla', files, 'player-hash');
}
