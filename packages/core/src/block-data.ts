import { withNs } from './ids';
import BLOCK_DATA from './block-data.json';

export interface BlockItemData { block: string; state: Record<string, string>; tall: boolean }
const DATA = BLOCK_DATA as unknown as { items: Record<string, BlockItemData>; paintings: Record<string, [number, number]> };

/** The block a vanilla item places (generated from the game by scripts/block-data.mjs). */
export function blockItem(itemId: string): BlockItemData | undefined {
  return DATA.items[withNs(itemId)];
}

/** A painting variant's size in blocks. */
export function paintingSize(variant: string): [number, number] | undefined {
  return DATA.paintings[withNs(variant)];
}
