import { LayeredPack, RenderError, type ItemManifest, type Pack } from '@mcr/core';

interface Entry { pack: Pack; parent?: string; manifest?: ItemManifest }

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
  add(pack: Pack, parentId = 'vanilla', manifest?: ItemManifest): void {
    this.get(parentId);
    this.entries.set(pack.id, { pack, parent: parentId, manifest });
  }

  /** Replaces an already-registered pack's content, keeping its parent (and its manifest unless one is given). */
  replace(pack: Pack, manifest?: ItemManifest): void {
    const entry = this.entries.get(pack.id);
    if (!entry) throw new RenderError('PACK_NOT_FOUND', `unknown pack "${pack.id}"`);
    this.entries.set(pack.id, { ...entry, pack, ...(manifest ? { manifest } : {}) });
  }

  /** The id a pack is layered over (undefined for the base pack). */
  parentOf(id: string): string | undefined {
    return this.entries.get(id)?.parent;
  }

  /** The pack's own item manifest (not its parents'). */
  manifest(id: string): ItemManifest | undefined {
    return this.entries.get(id)?.manifest;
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
