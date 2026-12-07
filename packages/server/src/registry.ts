import { LayeredPack, RenderError, type Pack } from '@mcr/core';

export class PackRegistry {
  private readonly packs = new Map<string, Pack>();

  constructor(base: Pack) {
    this.packs.set(base.id, base);
  }

  /** Registers `pack` layered over `parentId` (which must already be registered). */
  add(pack: Pack, parentId = 'vanilla'): void {
    this.packs.set(pack.id, new LayeredPack(pack.id, [pack, this.get(parentId)]));
  }

  get(id: string): Pack {
    const pack = this.packs.get(id);
    if (!pack) throw new RenderError('PACK_NOT_FOUND', `unknown pack "${id}"`);
    return pack;
  }

  ids(): string[] {
    return [...this.packs.keys()];
  }
}
