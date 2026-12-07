import { LayeredPack, RenderError, type Pack } from '@mcr/core';

interface Entry { pack: Pack; parent?: string }

/**
 * Registered packs and their parents. Layering is resolved on every get(), so replacing a pack at runtime
 * (e.g. after a remote refresh) is immediately visible to packs layered on top of it, and the layered hash —
 * part of every render cache key — changes with it.
 */
export class PackRegistry {
  private readonly entries = new Map<string, Entry>();

  constructor(base: Pack) {
    this.entries.set(base.id, { pack: base });
  }

  /** Registers `pack` layered over `parentId` (which must already be registered). */
  add(pack: Pack, parentId = 'vanilla'): void {
    this.get(parentId);
    this.entries.set(pack.id, { pack, parent: parentId });
  }

  /** Replaces an already-registered pack's content, keeping its parent. */
  replace(pack: Pack): void {
    const entry = this.entries.get(pack.id);
    if (!entry) throw new RenderError('PACK_NOT_FOUND', `unknown pack "${pack.id}"`);
    this.entries.set(pack.id, { ...entry, pack });
  }

  get(id: string): Pack {
    const entry = this.entries.get(id);
    if (!entry) throw new RenderError('PACK_NOT_FOUND', `unknown pack "${id}"`);
    return entry.parent ? new LayeredPack(id, [entry.pack, this.get(entry.parent)]) : entry.pack;
  }

  ids(): string[] {
    return [...this.entries.keys()];
  }
}
