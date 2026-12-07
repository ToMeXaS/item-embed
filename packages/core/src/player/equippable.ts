import type { Pack } from '../pack';
import type { Components } from '../components';
import { stripNs, withNs } from '../ids';
import { equipmentExists } from './equipment';
import type { ArmorSlot } from './model';

const GAME_SLOT: Record<ArmorSlot, string> = { helmet: 'head', chestplate: 'chest', leggings: 'legs', boots: 'feet' };
const VANILLA = /^minecraft:(leather|chainmail|iron|golden|diamond|netherite|copper)_(helmet|chestplate|leggings|boots)$/;
const CONVENTION = /^([a-z0-9_.-]+):(.+)_(helmet|chestplate|leggings|boots|elytra)$/;

const notWearable = (id: string, slot: ArmorSlot) => ({ warning: `${id} is not wearable as ${slot}` });

/**
 * Which equipment asset an item shows in a slot:
 * 1. explicit `equippable` component (slot must match); 2. vanilla table; 3. `<ns>:<name>_<slot>` →
 * `<ns>:<name>` (or `<ns>:<name>_elytra`) when that equipment asset exists in the pack.
 * An explicit `equippable` without `asset_id` is wearable but invisible: `{}` with no warning.
 */
export function resolveEquipment(pack: Pack, itemId: string, slot: ArmorSlot, components: Components): { assetId?: string; warning?: string } {
  const id = withNs(itemId);
  const eq = components.equippable;
  if (eq) {
    if (stripNs(eq.slot) !== GAME_SLOT[slot]) return { warning: `${id} is equippable in "${eq.slot}", not ${slot}` };
    return eq.asset_id ? { assetId: eq.asset_id } : {};
  }
  const vanilla = VANILLA.exec(id);
  if (vanilla) return vanilla[2] === slot ? { assetId: `minecraft:${vanilla[1] === 'golden' ? 'gold' : vanilla[1]}` } : notWearable(id, slot);
  if (id === 'minecraft:turtle_helmet') return slot === 'helmet' ? { assetId: 'minecraft:turtle_scute' } : notWearable(id, slot);
  if (id === 'minecraft:elytra') return slot === 'chestplate' ? { assetId: 'minecraft:elytra' } : notWearable(id, slot);
  const m = CONVENTION.exec(id);
  if (m) {
    const elytra = m[3] === 'elytra';
    const asset = elytra ? `${m[1]}:${m[2]}_elytra` : `${m[1]}:${m[2]}`;
    if ((elytra ? 'chestplate' : m[3]) === slot && equipmentExists(pack, asset)) return { assetId: asset };
  }
  return notWearable(id, slot);
}
