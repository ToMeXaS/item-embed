import { describe, it, expect } from 'vitest';
import { existsSync } from 'node:fs';
import { hasVanilla, vanillaPack, VANILLA_DIR } from './vanilla';

describe.skipIf(!hasVanilla)('vanilla 1.21.11 assets', () => {
  it('contains item definitions, models and textures', () => {
    const pack = vanillaPack();
    expect(pack.read('assets/minecraft/items/diamond_sword.json')).toBeDefined();
    expect(pack.read('assets/minecraft/models/item/generated.json')).toBeDefined();
    expect(pack.read('assets/minecraft/textures/item/diamond_sword.png')).toBeDefined();
    expect(pack.read('assets/minecraft/textures/misc/enchanted_glint_item.png')).toBeDefined();
  }, 60_000); // first call loads the whole vanilla tree (~8.9k files), which exceeds vitest's 5s default

  it.skipIf(!existsSync(`${VANILLA_DIR}/assets/minecraft/equipment`))('contains equipment assets (re-run `pnpm fetch-vanilla --force` if skipped)', () => {
    const pack = vanillaPack();
    expect(pack.read('assets/minecraft/equipment/iron.json')).toBeDefined();
    expect(pack.read('assets/minecraft/textures/entity/equipment/humanoid/iron.png')).toBeDefined();
  });
});
