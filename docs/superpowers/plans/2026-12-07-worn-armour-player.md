# Worn Armour & Player View Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Render a skinned Minecraft player wearing armour (vanilla or custom packs such as Nexo) and holding items, via `GET /api/player/mesh` and `/embed/?view=player`.

**Architecture:** `@mcr/core` gains a `player/` module that builds the humanoid (skin boxes), armour layers from 1.21.4+ `equipment/*.json` assets (dye tint, trims, elytra) and held items (reusing `renderItem` + Minecraft's hand transform chain) into a `PlayerMesh` of bone-tagged parts. `@mcr/server` resolves skins (default / Mojang username or UUID / allowlisted URL) and serves the mesh with the existing cache/ETag machinery. `@mcr/viewer` builds bone groups from the parts and attaches held items.

**Tech Stack:** unchanged — TypeScript, Vitest, Fastify, lru-cache, pngjs, fflate, three.js, Vite, Playwright.

**Spec:** `docs/superpowers/specs/2026-12-07-worn-armour-player-design.md`

## Global Constraints

- Target Minecraft 1.21.11 assets; equipment assets at `assets/<ns>/equipment/<id>.json`, textures at `assets/<ns>/textures/entity/equipment/<layer type>/<path>.png`.
- Coordinates: player parts are in pixels, Y up, feet at y = 0, player faces +Z, its right side is −X. Minecraft model space (pixels, Y down, origin at the neck) maps to ours as `(x, 24 − y, −z)`.
- Skin layers: base boxes uninflated; hat inflate **0.5**; jacket/sleeves/pants inflate **0.25**. Armour inflate: helmet/chestplate/boots **1.0**, leggings **0.5**; elytra wings **1.0**.
- Skin images must be **64×64 or 64×32 PNG, ≤ 1 MB**.
- Skin URL hosts: allowlist, default `textures.minecraft.net`, extended by env `SKIN_HOSTS` (comma-separated); HTTPS only; redirects to non-allowlisted hosts refused.
- Mojang: ≤ **4** concurrent requests, **5 s** timeouts; profile cache **10 min**, unknown names **1 min**.
- `<slot>_components` ≤ **8192** chars (existing `parseComponents`).
- Warning codes added: `NOT_EQUIPPABLE`, `SKIN_FALLBACK`. Server error code added: `BAD_SKIN` (400).
- Player mesh `Cache-Control`: username/UUID skin → `public, max-age=300`; otherwise item rules (`public, max-age=86400`, or `public, no-cache` for URL-backed packs).
- Slots: `helmet`, `chestplate`, `leggings`, `boots`, `mainhand` (right arm), `offhand` (left arm).

## Spec deviations (decided while planning)

- Hat overlay inflates by 0.5 (Minecraft's value), not 0.25 as the spec's table implied for all overlays.
- Held items keep their own `ItemMesh` atlas (they are full item meshes, reusing the item viewer path); skin, armour and trim textures share the player atlas.
- A chestplate-slot item renders both its `humanoid` and `wings` layers if its equipment asset has them (this is how Minecraft handles chest equipment; elytra simply has only `wings`).

## File Structure

```
scripts/fetch-vanilla.ts                 keep assets/minecraft/equipment/**
packages/core/src/
  ids.ts                                 assetPath kind += 'equipment'
  types.ts                               WarningCode += NOT_EQUIPPABLE, SKIN_FALLBACK
  components.ts                          Components.equippable
  node.ts                                RENDER_PATH += equipment
  render.ts                              export toMeshQuads(); renderItem uses it
  wire.ts                                PlayerMeshJson & friends, Vec3 re-export
  player/box.ts                          Minecraft box UV unwrap → Quads
  player/skin.ts                         normalizeSkin, SKIN_TEXTURE
  player/model.ts                        bones, pivots, skin parts, armour boxes, elytra wings
  player/equipment.ts                    equipment asset → layers (dye tint)
  player/equippable.ts                   item + slot → equipment asset id
  player/trims.ts                        trim layer with palette swap
  player/mat4.ts                         column-major 4×4 helpers
  player/held.ts                         held-item hand transform
  player/render.ts                       renderPlayer → PlayerMesh
  player/index.ts                        re-exports
packages/server/src/
  skins.ts                               SkinResolver, BadSkinError
  wire.ts                                toPlayerWire
  app.ts                                 GET /api/player/mesh
  main.ts                                SkinResolver wiring
packages/viewer/
  src/scene/item-object.ts               quadsToGeometry origin param
  src/scene/player-object.ts             buildPlayerObject
  src/scene/view.ts                      showPlayer, player camera
  src/embed/params.ts                    view/skin/model/slots params, playerMeshUrl
  src/embed/protocol.ts                  SetMessage fields
  src/embed/main.ts                      view=player branch
  api/index.html, src/api/main.ts        Player playground + docs
e2e/embed.spec.ts                        player screenshots
README.md                                player docs
```

---

### Task 1: Equipment assets load; `equippable` component; new warning codes

**Files:**
- Modify: `scripts/fetch-vanilla.ts` (the `KEEP` regex)
- Modify: `packages/core/src/node.ts` (`RENDER_PATH`)
- Modify: `packages/core/src/ids.ts` (`assetPath` kind)
- Modify: `packages/core/src/types.ts` (`WarningCode`)
- Modify: `packages/core/src/components.ts` (`Components.equippable`, normalize case)
- Test: `packages/core/test/pack.test.ts`, `packages/core/test/components.test.ts`, `packages/core/test/vanilla.test.ts`

**Interfaces:**
- Produces: `assetPath(id, 'equipment', '.json')`; `Components.equippable?: { slot: string; asset_id?: string }`; `WarningCode` includes `'NOT_EQUIPPABLE' | 'SKIN_FALLBACK'`; zips keep `assets/<ns>/equipment/**`.

- [ ] **Step 1: Failing tests**

Append to `packages/core/test/pack.test.ts` inside the `describe('loadPackFromZip (untrusted zips)'` block (after the first `it`):
```ts
  it('keeps equipment assets', () => {
    const pack = loadPackFromZip('z', zip({ 'assets/nexo/equipment/forest.json': '{"layers":{}}' }));
    expect(pack.list('')).toEqual(['assets/nexo/equipment/forest.json']);
  });
```

Append to `packages/core/test/components.test.ts` inside `describe('parseComponents'`:
```ts
  it('parses equippable with namespaced asset_id', () => {
    expect(parseComponents('{equippable:{slot:chest,asset_id:"nexo:forest"}}')).toEqual({
      equippable: { slot: 'chest', asset_id: 'nexo:forest' },
    });
    expect(parseComponents('{"minecraft:equippable":{"slot":"head"}}')).toEqual({ equippable: { slot: 'head' } });
  });

  it('rejects equippable without a slot', () => {
    expect(() => parseComponents('{equippable:{asset_id:x}}')).toThrow(RenderError);
  });
```

Append to `packages/core/test/vanilla.test.ts` inside the `describe.skipIf(!hasVanilla)` block:
```ts
  it.skipIf(!existsSync(`${VANILLA_DIR}/assets/minecraft/equipment`))('contains equipment assets (re-run `pnpm fetch-vanilla --force` if skipped)', () => {
    const pack = vanillaPack();
    expect(pack.read('assets/minecraft/equipment/iron.json')).toBeDefined();
    expect(pack.read('assets/minecraft/textures/entity/equipment/humanoid/iron.png')).toBeDefined();
  });
```
and add at the top of that file: `import { existsSync } from 'node:fs';` and change the helper import to `import { hasVanilla, vanillaPack, VANILLA_DIR } from './vanilla';`.

- [ ] **Step 2: Run — expect failures**

Run: `pnpm --filter @mcr/core test`
Expected: FAIL — zip drops `equipment`; `equippable` is dropped by normalization; vanilla equipment test skipped.

- [ ] **Step 3: Implement**

`scripts/fetch-vanilla.ts` — replace the `KEEP` line:
```ts
const KEEP = /^assets\/minecraft\/(items|models|textures|equipment)\/.+[^/]$/;
```

`packages/core/src/node.ts` — replace `RENDER_PATH`:
```ts
const RENDER_PATH = /^(pack\.mcmeta|assets\/[a-z0-9_.-]+\/(items|models|textures|equipment)\/.+)$/;
```

`packages/core/src/ids.ts` — change the `assetPath` signature:
```ts
export function assetPath(id: string, kind: 'items' | 'models' | 'textures' | 'equipment', ext: string): string {
```

`packages/core/src/types.ts` — replace the `WarningCode` line:
```ts
export type WarningCode =
  | 'UNSUPPORTED_SPECIAL' | 'MISSING_MODEL' | 'MISSING_TEXTURE' | 'UNSUPPORTED_PROPERTY' | 'INVALID_GEOMETRY'
  | 'NOT_EQUIPPABLE' | 'SKIN_FALLBACK';
```

`packages/core/src/components.ts` — add to `interface Components`:
```ts
  /** Where the item is worn and which equipment asset it shows (1.21.4+ `equippable`). */
  equippable?: { slot: string; asset_id?: string };
```
and add a case in `normalizeComponents`'s switch (before `default`):
```ts
      case 'equippable': {
        if (!isObject(v)) bad('equippable: expected an object');
        const e = v as Obj;
        out.equippable = { slot: stripNs(str(e.slot, 'equippable.slot')) };
        if (e.asset_id !== undefined) out.equippable.asset_id = withNs(str(e.asset_id, 'equippable.asset_id'));
        break;
      }
```

- [ ] **Step 4: Refresh vanilla assets and run tests**

Run: `pnpm fetch-vanilla --force`
Expected: `extracted N files` with N larger than before.

Run: `pnpm --filter @mcr/core test && pnpm --filter @mcr/core typecheck`
Expected: PASS, including the vanilla equipment test (not skipped).

- [ ] **Step 5: Commit**

```bash
git add scripts/fetch-vanilla.ts packages/core
git commit -m "feat(core): load equipment assets; equippable component; player warning codes"
```

---

### Task 2: Box unwrap, skin normalization, player model

**Files:**
- Create: `packages/core/src/player/box.ts`, `packages/core/src/player/skin.ts`, `packages/core/src/player/model.ts`
- Test: `packages/core/test/player-model.test.ts`

**Interfaces:**
- Consumes: `makeQuad`, `Quad`, `WHITE` (`../geometry`); `FACE_NAMES`, `FaceName`, `Vec3` (`../types`); `RGBAImage` (`../textures`).
- Produces:
  - `interface BoxSpec { from: Vec3; size: Vec3; uv: [number, number]; inflate?: number; mirror?: boolean }`
  - `interface TextureRef { id: string; width: number; height: number }`
  - `boxQuads(box: BoxSpec, tex: TextureRef, tint?: number): Quad[]` (6 quads, order of `FACE_NAMES`)
  - `SKIN_TEXTURE = 'mcr:skin'`; `normalizeSkin(image: RGBAImage): { image: RGBAImage; legacy: boolean }` (throws `Error` for other sizes)
  - `type Bone = 'head'|'body'|'arm_r'|'arm_l'|'leg_r'|'leg_l'|'wing_r'|'wing_l'`
  - `bonePivots(slim: boolean): Record<Bone, Vec3>`
  - `interface PartSpec { name: string; bone: Bone; box: BoxSpec }`; `skinParts(slim: boolean, legacy: boolean): PartSpec[]`
  - `interface PieceGeometry { bone: Bone; quads(tex: TextureRef, tint: number, extraInflate?: number): Quad[] }`
  - `armorPieces(slot: 'helmet'|'chestplate'|'leggings'|'boots'): PieceGeometry[]`; `wingPieces(): PieceGeometry[]`

- [ ] **Step 1: Failing tests**

`packages/core/test/player-model.test.ts`:
```ts
import { describe, it, expect } from 'vitest';
import { boxQuads } from '../src/player/box';
import { normalizeSkin } from '../src/player/skin';
import { armorPieces, bonePivots, skinParts, wingPieces } from '../src/player/model';
import type { Quad } from '../src/geometry';

const tex = { id: 't', width: 64, height: 64 };
const face = (quads: Quad[], n: [number, number, number]) => quads.find((q) => q.normal.every((v, i) => v === n[i]))!;
const uvRect = (q: Quad) => [q.uvs[0][0] * 64, q.uvs[0][1] * 64, q.uvs[2][0] * 64, q.uvs[2][1] * 64];

describe('boxQuads (Minecraft box unwrap)', () => {
  const head = boxQuads({ from: [-4, 24, -4], size: [8, 8, 8], uv: [0, 0] }, tex);

  it('maps the six skin regions onto the right faces (front = +Z)', () => {
    expect(uvRect(face(head, [0, 0, 1]))).toEqual([8, 8, 16, 16]); // face
    expect(uvRect(face(head, [0, 0, -1]))).toEqual([24, 8, 32, 16]); // back of head
    expect(uvRect(face(head, [-1, 0, 0]))).toEqual([0, 8, 8, 16]); // model's right side
    expect(uvRect(face(head, [1, 0, 0]))).toEqual([16, 8, 24, 16]); // model's left side
    expect(uvRect(face(head, [0, 1, 0]))).toEqual([8, 0, 16, 8]); // top
    expect(uvRect(face(head, [0, -1, 0]))).toEqual([16, 0, 24, 8]); // bottom
  });

  it('places the box at its pixel coordinates and inflates without moving UVs', () => {
    const front = face(head, [0, 0, 1]);
    expect(front.positions[0]).toEqual([-4, 32, 4]); // TL of the face
    const hat = boxQuads({ from: [-4, 24, -4], size: [8, 8, 8], uv: [32, 0], inflate: 0.5 }, tex);
    expect(face(hat, [0, 0, 1]).positions[0]).toEqual([-4.5, 32.5, 4.5]);
    expect(uvRect(face(hat, [0, 0, 1]))).toEqual([40, 8, 48, 16]);
  });

  it('mirror swaps the side regions and flips U on every face', () => {
    const arm = boxQuads({ from: [4, 12, -2], size: [4, 12, 4], uv: [40, 16], mirror: true }, tex);
    expect(uvRect(face(arm, [-1, 0, 0]))).toEqual([52, 20, 48, 32]); // was the left-side region, flipped
    expect(uvRect(face(arm, [0, 0, 1]))).toEqual([48, 20, 44, 32]);
  });
});

describe('normalizeSkin', () => {
  const blank = (w: number, h: number) => ({ width: w, height: h, data: new Uint8Array(w * h * 4) });

  it('makes base regions opaque, keeps overlay transparency, detects legacy skins', () => {
    const { image, legacy } = normalizeSkin(blank(64, 64));
    expect(legacy).toBe(false);
    const alpha = (x: number, y: number) => image.data[(y * 64 + x) * 4 + 3];
    expect(alpha(8, 8)).toBe(255); // head front
    expect(alpha(40, 8)).toBe(0); // hat stays transparent
    expect(alpha(20, 52)).toBe(255); // left leg base (16..48, 48..64)
    expect(alpha(4, 52)).toBe(0); // left pants overlay
    expect(normalizeSkin(blank(64, 32)).legacy).toBe(true);
  });

  it('rejects other sizes', () => {
    expect(() => normalizeSkin(blank(32, 32))).toThrow(/64×64 or 64×32/);
  });
});

describe('player model', () => {
  it('classic skin: 12 parts (6 base + 6 overlays), arms 4 wide', () => {
    const parts = skinParts(false, false);
    expect(parts).toHaveLength(12);
    const armR = parts.find((p) => p.name === 'arm_r')!;
    expect(armR.box.from).toEqual([-8, 12, -2]);
    expect(armR.box.size).toEqual([4, 12, 4]);
    expect(parts.find((p) => p.name === 'hat')!.box.inflate).toBe(0.5);
    expect(parts.find((p) => p.name === 'jacket')!.box.inflate).toBe(0.25);
  });

  it('slim skin: arms 3 wide and half a pixel lower', () => {
    const armL = skinParts(true, false).find((p) => p.name === 'arm_l')!;
    expect(armL.box.from).toEqual([4, 11.5, -2]);
    expect(armL.box.size).toEqual([3, 12, 4]);
    expect(bonePivots(true).arm_r).toEqual([-5, 21.5, 0]);
  });

  it('legacy 64×32 skin: 7 parts, left limbs mirror the right UVs', () => {
    const parts = skinParts(false, true);
    expect(parts.map((p) => p.name)).toEqual(['head', 'hat', 'body', 'arm_r', 'arm_l', 'leg_r', 'leg_l']);
    const legL = parts.find((p) => p.name === 'leg_l')!;
    expect(legL.box.uv).toEqual([0, 16]);
    expect(legL.box.mirror).toBe(true);
  });

  it('armour pieces: chestplate covers body + both arms at inflate 1, leggings at 0.5', () => {
    const t = { id: 'a', width: 64, height: 32 };
    const chest = armorPieces('chestplate');
    expect(chest.map((p) => p.bone)).toEqual(['body', 'arm_r', 'arm_l']);
    const body = chest[0].quads(t, 0xffffff);
    expect(face(body, [0, 0, 1]).positions[0]).toEqual([-5, 25, 3]);
    const legs = armorPieces('leggings');
    expect(legs.map((p) => p.bone)).toEqual(['body', 'leg_r', 'leg_l']);
    expect(face(legs[0].quads(t, 0xffffff), [0, 0, 1]).positions[0]).toEqual([-4.5, 24.5, 2.5]);
    expect(armorPieces('helmet').map((p) => p.bone)).toEqual(['head']);
    expect(armorPieces('boots').map((p) => p.bone)).toEqual(['leg_r', 'leg_l']);
  });

  it('extraInflate grows armour boxes further (trim layers)', () => {
    const t = { id: 'a', width: 64, height: 32 };
    const q = armorPieces('helmet')[0].quads(t, 0xffffff, 0.01);
    expect(face(q, [0, 0, 1]).positions[0][2]).toBeCloseTo(5.01);
  });

  it('elytra wings sit behind the back and mirror each other', () => {
    const t = { id: 'w', width: 64, height: 32 };
    const [left, right] = wingPieces();
    expect([left.bone, right.bone]).toEqual(['wing_l', 'wing_r']);
    const l = left.quads(t, 0xffffff).flatMap((q) => q.positions);
    const r = right.quads(t, 0xffffff).flatMap((q) => q.positions);
    expect(Math.max(...l.map((p) => p[2]))).toBeLessThan(0);
    expect(Math.max(...r.map((p) => p[2]))).toBeLessThan(0);
    const sortKey = (ps: number[][]) => ps.map((p) => `${p[1].toFixed(3)},${p[2].toFixed(3)}`).sort();
    expect(sortKey(l)).toEqual(sortKey(r)); // same heights/depths
    expect(Math.min(...l.map((p) => p[0]))).toBeCloseTo(-Math.max(...r.map((p) => p[0])), 3); // mirrored in X
  });
});
```

- [ ] **Step 2: Run — expect failure**

Run: `pnpm --filter @mcr/core test -- player-model`
Expected: FAIL — `Cannot find module '../src/player/box'`.

- [ ] **Step 3: Implement**

`packages/core/src/player/box.ts`:
```ts
import { makeQuad, WHITE, type Quad } from '../geometry';
import { FACE_NAMES, type FaceName, type Vec3 } from '../types';

/** A Minecraft model box in our space (pixels, Y up, model faces +Z, its right side is −X). */
export interface BoxSpec { from: Vec3; size: Vec3; uv: [number, number]; inflate?: number; mirror?: boolean }
export interface TextureRef { id: string; width: number; height: number }

type Rect = [number, number, number, number];

/**
 * Minecraft's box UV unwrap for texture offset (u, v) and size (w, h, d):
 *   top (u+d, v) w×d · bottom (u+d+w, v) w×d
 *   right side (u, v+d) d×h · front (u+d, v+d) w×h · left side (u+d+w, v+d) d×h · back (u+2d+w, v+d) w×h
 * With our face-corner order (TL, TR, BR, BL seen from outside) every region maps unflipped.
 * Inflation grows the box but never moves UVs; mirror swaps the side regions and flips U.
 */
export function boxQuads(box: BoxSpec, tex: TextureRef, tint: number = WHITE): Quad[] {
  const [w, h, d] = box.size;
  const [u, v] = box.uv;
  const g = box.inflate ?? 0;
  const from: Vec3 = [box.from[0] - g, box.from[1] - g, box.from[2] - g];
  const to: Vec3 = [box.from[0] + w + g, box.from[1] + h + g, box.from[2] + d + g];
  const rects: Record<FaceName, Rect> = {
    up: [u + d, v, u + d + w, v + d],
    down: [u + d + w, v, u + d + 2 * w, v + d],
    west: [u, v + d, u + d, v + d + h],
    south: [u + d, v + d, u + d + w, v + d + h],
    east: [u + d + w, v + d, u + 2 * d + w, v + d + h],
    north: [u + 2 * d + w, v + d, u + 2 * d + 2 * w, v + d + h],
  };
  if (box.mirror) {
    [rects.west, rects.east] = [rects.east, rects.west];
    for (const f of FACE_NAMES) {
      const [a, b, c, e] = rects[f];
      rects[f] = [c, b, a, e];
    }
  }
  return FACE_NAMES.map((f) => {
    const [a, b, c, e] = rects[f];
    return makeQuad(f, from, to, [a / tex.width, b / tex.height, c / tex.width, e / tex.height], tex.id, tint, true);
  });
}
```

`packages/core/src/player/skin.ts`:
```ts
import type { RGBAImage } from '../textures';

/** Atlas key for the player's skin (not a pack texture). */
export const SKIN_TEXTURE = 'mcr:skin';

type Region = [number, number, number, number]; // x1, y1, x2, y2 (exclusive)
const OPAQUE_64: Region[] = [[0, 0, 32, 16], [0, 16, 64, 32], [16, 48, 48, 64]];
const OPAQUE_LEGACY: Region[] = [[0, 0, 32, 16], [0, 16, 64, 32]];

/**
 * Validates a skin and forces its base (non-overlay) regions opaque, as Minecraft does, so stray transparent
 * pixels in the base layer never show holes. Overlay regions keep their transparency.
 */
export function normalizeSkin(image: RGBAImage): { image: RGBAImage; legacy: boolean } {
  if (image.width !== 64 || (image.height !== 64 && image.height !== 32)) {
    throw new Error(`skin must be 64×64 or 64×32, got ${image.width}×${image.height}`);
  }
  const legacy = image.height === 32;
  const data = new Uint8Array(image.data);
  for (const [x1, y1, x2, y2] of legacy ? OPAQUE_LEGACY : OPAQUE_64) {
    for (let y = y1; y < y2; y++) for (let x = x1; x < x2; x++) data[(y * 64 + x) * 4 + 3] = 255;
  }
  return { image: { width: 64, height: image.height, data }, legacy };
}
```

`packages/core/src/player/model.ts`:
```ts
import { boxQuads, type BoxSpec, type TextureRef } from './box';
import type { Quad } from '../geometry';
import type { Vec3 } from '../types';

export type Bone = 'head' | 'body' | 'arm_r' | 'arm_l' | 'leg_r' | 'leg_l' | 'wing_r' | 'wing_l';
export type ArmorSlot = 'helmet' | 'chestplate' | 'leggings' | 'boots';

/** Pivots (joint positions) per bone; parts are absolute, pivots are kept for future poses. */
export function bonePivots(slim: boolean): Record<Bone, Vec3> {
  const armY = slim ? 21.5 : 22;
  return {
    head: [0, 24, 0], body: [0, 24, 0],
    arm_r: [-5, armY, 0], arm_l: [5, armY, 0],
    leg_r: [-1.9, 12, 0], leg_l: [1.9, 12, 0],
    wing_r: [-5, 24, -2], wing_l: [5, 24, -2],
  };
}

export interface PartSpec { name: string; bone: Bone; box: BoxSpec }

const HEAD: Pick<BoxSpec, 'from' | 'size'> = { from: [-4, 24, -4], size: [8, 8, 8] };
const BODY: Pick<BoxSpec, 'from' | 'size'> = { from: [-4, 12, -2], size: [8, 12, 4] };
const LEG_R: Pick<BoxSpec, 'from' | 'size'> = { from: [-3.9, 0, -2], size: [4, 12, 4] };
const LEG_L: Pick<BoxSpec, 'from' | 'size'> = { from: [-0.1, 0, -2], size: [4, 12, 4] };
const ARM_R_CLASSIC: Pick<BoxSpec, 'from' | 'size'> = { from: [-8, 12, -2], size: [4, 12, 4] };
const ARM_L_CLASSIC: Pick<BoxSpec, 'from' | 'size'> = { from: [4, 12, -2], size: [4, 12, 4] };
const ARM_R_SLIM: Pick<BoxSpec, 'from' | 'size'> = { from: [-7, 11.5, -2], size: [3, 12, 4] };
const ARM_L_SLIM: Pick<BoxSpec, 'from' | 'size'> = { from: [4, 11.5, -2], size: [3, 12, 4] };

/** Skin layers. Legacy 64×32 skins have no overlays except the hat and reuse the right limbs mirrored. */
export function skinParts(slim: boolean, legacy: boolean): PartSpec[] {
  if (legacy) {
    return [
      { name: 'head', bone: 'head', box: { ...HEAD, uv: [0, 0] } },
      { name: 'hat', bone: 'head', box: { ...HEAD, uv: [32, 0], inflate: 0.5 } },
      { name: 'body', bone: 'body', box: { ...BODY, uv: [16, 16] } },
      { name: 'arm_r', bone: 'arm_r', box: { ...ARM_R_CLASSIC, uv: [40, 16] } },
      { name: 'arm_l', bone: 'arm_l', box: { ...ARM_L_CLASSIC, uv: [40, 16], mirror: true } },
      { name: 'leg_r', bone: 'leg_r', box: { ...LEG_R, uv: [0, 16] } },
      { name: 'leg_l', bone: 'leg_l', box: { ...LEG_L, uv: [0, 16], mirror: true } },
    ];
  }
  const armR = slim ? ARM_R_SLIM : ARM_R_CLASSIC;
  const armL = slim ? ARM_L_SLIM : ARM_L_CLASSIC;
  return [
    { name: 'head', bone: 'head', box: { ...HEAD, uv: [0, 0] } },
    { name: 'hat', bone: 'head', box: { ...HEAD, uv: [32, 0], inflate: 0.5 } },
    { name: 'body', bone: 'body', box: { ...BODY, uv: [16, 16] } },
    { name: 'jacket', bone: 'body', box: { ...BODY, uv: [16, 32], inflate: 0.25 } },
    { name: 'arm_r', bone: 'arm_r', box: { ...armR, uv: [40, 16] } },
    { name: 'sleeve_r', bone: 'arm_r', box: { ...armR, uv: [40, 32], inflate: 0.25 } },
    { name: 'arm_l', bone: 'arm_l', box: { ...armL, uv: [32, 48] } },
    { name: 'sleeve_l', bone: 'arm_l', box: { ...armL, uv: [48, 48], inflate: 0.25 } },
    { name: 'leg_r', bone: 'leg_r', box: { ...LEG_R, uv: [0, 16] } },
    { name: 'pants_r', bone: 'leg_r', box: { ...LEG_R, uv: [0, 32], inflate: 0.25 } },
    { name: 'leg_l', bone: 'leg_l', box: { ...LEG_L, uv: [16, 48] } },
    { name: 'pants_l', bone: 'leg_l', box: { ...LEG_L, uv: [0, 48], inflate: 0.25 } },
  ];
}

export interface PieceGeometry { bone: Bone; quads(tex: TextureRef, tint: number, extraInflate?: number): Quad[] }

function boxPiece(bone: Bone, box: BoxSpec): PieceGeometry {
  return { bone, quads: (tex, tint, extra = 0) => boxQuads({ ...box, inflate: (box.inflate ?? 0) + extra }, tex, tint) };
}

/** Armour uses the classic (4-wide) humanoid model on a 64×32 equipment texture, whatever the skin's arms. */
export function armorPieces(slot: ArmorSlot): PieceGeometry[] {
  const inflate = slot === 'leggings' ? 0.5 : 1;
  const head = boxPiece('head', { ...HEAD, uv: [0, 0], inflate });
  const body = boxPiece('body', { ...BODY, uv: [16, 16], inflate });
  const armR = boxPiece('arm_r', { ...ARM_R_CLASSIC, uv: [40, 16], inflate });
  const armL = boxPiece('arm_l', { ...ARM_L_CLASSIC, uv: [40, 16], inflate, mirror: true });
  const legR = boxPiece('leg_r', { ...LEG_R, uv: [0, 16], inflate });
  const legL = boxPiece('leg_l', { ...LEG_L, uv: [0, 16], inflate, mirror: true });
  switch (slot) {
    case 'helmet': return [head];
    case 'chestplate': return [body, armR, armL];
    case 'leggings': return [body, legR, legL];
    case 'boots': return [legR, legL];
  }
}

const deg = (d: number) => (d * Math.PI) / 180;

/** Rotates p around pivot: X first, then Y, then Z (Minecraft's ZYX pose, converted to our axes). */
function rotateAround(p: Vec3, pivot: Vec3, rx: number, ry: number, rz: number): Vec3 {
  let [x, y, z] = [p[0] - pivot[0], p[1] - pivot[1], p[2] - pivot[2]];
  [y, z] = [y * Math.cos(rx) - z * Math.sin(rx), y * Math.sin(rx) + z * Math.cos(rx)];
  [x, z] = [x * Math.cos(ry) + z * Math.sin(ry), -x * Math.sin(ry) + z * Math.cos(ry)];
  [x, y] = [x * Math.cos(rz) - y * Math.sin(rz), x * Math.sin(rz) + y * Math.cos(rz)];
  return [x + pivot[0], y + pivot[1], z + pivot[2]];
}

/**
 * Elytra wings (vanilla ElytraModel, standing pose): 10×20×2 boxes at UV (22,0), inflate 1, pivots at the
 * shoulders 2 px behind the body (the wings layer's 0.125-block offset). Minecraft's x=15°, z=∓15° become
 * x=15°, z=±15° in our axes.
 */
export function wingPieces(): PieceGeometry[] {
  const wing = (bone: 'wing_l' | 'wing_r', pivot: Vec3, rz: number, mirror: boolean): PieceGeometry => ({
    bone,
    quads: (tex, tint, extra = 0) =>
      boxQuads({ from: [-5, 4, -4], size: [10, 20, 2], uv: [22, 0], inflate: 1 + extra, mirror }, tex, tint).map((q) => ({
        ...q,
        positions: q.positions.map((p) => rotateAround(p, pivot, deg(15), 0, deg(rz))) as Quad['positions'],
        normal: rotateAround(q.normal, [0, 0, 0], deg(15), 0, deg(rz)),
      })),
  });
  return [wing('wing_l', [5, 24, -2], 15, false), wing('wing_r', [-5, 24, -2], -15, true)];
}
```

- [ ] **Step 4: Run tests**

Run: `pnpm --filter @mcr/core test -- player-model && pnpm --filter @mcr/core typecheck`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add packages/core/src/player packages/core/test/player-model.test.ts
git commit -m "feat(core): player model — box unwrap, skin normalization, armour and elytra geometry"
```

---

### Task 3: Equipment layers, equippable rules, trims

**Files:**
- Create: `packages/core/src/player/equipment.ts`, `packages/core/src/player/equippable.ts`, `packages/core/src/player/trims.ts`
- Test: `packages/core/test/player-equipment.test.ts`

**Interfaces:**
- Consumes: `readJson`, `Pack`; `assetPath`, `withNs`, `stripNs`; `parseColor`; `loadTexture`, `RGBAImage`; `WHITE`; `Components`; `Warning`; `ArmorSlot` (`./model`).
- Produces:
  - `type LayerType = 'humanoid' | 'humanoid_leggings' | 'wings'`
  - `SLOT_LAYER_TYPES: Record<ArmorSlot, LayerType[]>` = helmet `['humanoid']`, chestplate `['humanoid','wings']`, leggings `['humanoid_leggings']`, boots `['humanoid']`
  - `equipmentExists(pack, assetId): boolean`
  - `interface EquipmentLayer { texture: string; tint: number }`; `equipmentLayers(pack, assetId, type, dyedColor?): EquipmentLayer[]` (texture = full texture id `ns:entity/equipment/<type>/<path>`)
  - `resolveEquipment(pack, itemId, slot, components): { assetId?: string; warning?: string }`
  - `recolor(image, key, palette): RGBAImage`; `trimLayer(pack, trim, type, armorAssetId, warnings): { id: string; image: RGBAImage } | undefined`

- [ ] **Step 1: Failing tests**

`packages/core/test/player-equipment.test.ts`:
```ts
import { describe, it, expect } from 'vitest';
import { equipmentExists, equipmentLayers } from '../src/player/equipment';
import { resolveEquipment } from '../src/player/equippable';
import { recolor, trimLayer } from '../src/player/trims';
import { fixturePack, makePng } from './helpers';
import type { Warning } from '../src/types';

const A = 'assets/';
const solid = (r: number, g: number, b: number) => makePng(2, 1, () => [r, g, b, 255]);
const pack = fixturePack({
  [`${A}minecraft/equipment/leather.json`]: {
    layers: { humanoid: [{ texture: 'minecraft:leather', dyeable: { color_when_undyed: -6265536 } }, { texture: 'minecraft:leather_overlay' }] },
  },
  [`${A}minecraft/equipment/iron.json`]: { layers: { humanoid: [{ texture: 'minecraft:iron' }], humanoid_leggings: [{ texture: 'minecraft:iron' }] } },
  [`${A}minecraft/equipment/odd.json`]: { layers: { humanoid: [{ texture: 'minecraft:odd', dyeable: {} }] } },
  [`${A}nexo/equipment/forest.json`]: { layers: { humanoid: [{ texture: 'nexo:abc' }], humanoid_leggings: [{ texture: 'nexo:abc' }] } },
  [`${A}nexo/equipment/forest_elytra.json`]: { layers: { wings: [{ texture: 'nexo:wing' }] } },
  // trims: key palette (2 colours) → gold / gold_darker palettes
  [`${A}minecraft/textures/trims/color_palettes/trim_palette.png`]: makePng(2, 1, (x) => (x === 0 ? [10, 10, 10, 255] : [20, 20, 20, 255])),
  [`${A}minecraft/textures/trims/color_palettes/gold.png`]: makePng(2, 1, (x) => (x === 0 ? [200, 150, 0, 255] : [255, 200, 0, 255])),
  [`${A}minecraft/textures/trims/color_palettes/gold_darker.png`]: makePng(2, 1, (x) => (x === 0 ? [100, 70, 0, 255] : [120, 90, 0, 255])),
  [`${A}minecraft/textures/trims/entity/humanoid/sentry.png`]: makePng(2, 1, (x) => (x === 0 ? [10, 10, 10, 255] : [0, 0, 0, 0])),
});

describe('equipmentLayers', () => {
  it('resolves layer textures under entity/equipment/<type>/ and applies dye tints', () => {
    expect(equipmentLayers(pack, 'minecraft:leather', 'humanoid')).toEqual([
      { texture: 'minecraft:entity/equipment/humanoid/leather', tint: 0xa06540 },
      { texture: 'minecraft:entity/equipment/humanoid/leather_overlay', tint: 0xffffff },
    ]);
    expect(equipmentLayers(pack, 'minecraft:leather', 'humanoid', 0xff0000)[0].tint).toBe(0xff0000);
    expect(equipmentLayers(pack, 'minecraft:iron', 'humanoid_leggings')).toEqual([
      { texture: 'minecraft:entity/equipment/humanoid_leggings/iron', tint: 0xffffff },
    ]);
  });

  it('skips a dyeable layer with no dye and no undyed colour; empty for missing types/assets', () => {
    expect(equipmentLayers(pack, 'minecraft:odd', 'humanoid')).toEqual([]);
    expect(equipmentLayers(pack, 'minecraft:iron', 'wings')).toEqual([]);
    expect(equipmentLayers(pack, 'minecraft:nope', 'humanoid')).toEqual([]);
    expect(equipmentExists(pack, 'nexo:forest')).toBe(true);
    expect(equipmentExists(pack, 'nexo:nope')).toBe(false);
  });
});

describe('resolveEquipment', () => {
  it('uses the vanilla table (golden → gold, turtle helmet, elytra)', () => {
    expect(resolveEquipment(pack, 'iron_chestplate', 'chestplate', {})).toEqual({ assetId: 'minecraft:iron' });
    expect(resolveEquipment(pack, 'golden_boots', 'boots', {})).toEqual({ assetId: 'minecraft:gold' });
    expect(resolveEquipment(pack, 'turtle_helmet', 'helmet', {})).toEqual({ assetId: 'minecraft:turtle_scute' });
    expect(resolveEquipment(pack, 'elytra', 'chestplate', {})).toEqual({ assetId: 'minecraft:elytra' });
  });

  it('uses the naming convention when the equipment asset exists', () => {
    expect(resolveEquipment(pack, 'nexo:forest_chestplate', 'chestplate', {})).toEqual({ assetId: 'nexo:forest' });
    expect(resolveEquipment(pack, 'nexo:forest_elytra', 'chestplate', {})).toEqual({ assetId: 'nexo:forest_elytra' });
    expect(resolveEquipment(pack, 'nexo:stone_helmet', 'helmet', {}).assetId).toBeUndefined();
  });

  it('explicit equippable wins; wrong slot or no match warns', () => {
    expect(resolveEquipment(pack, 'nexo:hat', 'helmet', { equippable: { slot: 'head', asset_id: 'nexo:forest' } })).toEqual({ assetId: 'nexo:forest' });
    expect(resolveEquipment(pack, 'nexo:hat', 'helmet', { equippable: { slot: 'head' } })).toEqual({});
    expect(resolveEquipment(pack, 'nexo:hat', 'boots', { equippable: { slot: 'head', asset_id: 'nexo:forest' } }).warning).toMatch(/head/);
    expect(resolveEquipment(pack, 'iron_chestplate', 'helmet', {}).warning).toMatch(/not wearable as helmet/);
    expect(resolveEquipment(pack, 'diamond_sword', 'helmet', {}).warning).toMatch(/not wearable as helmet/);
  });
});

describe('trims', () => {
  it('recolor swaps key-palette colours and leaves others alone', () => {
    const img = { width: 3, height: 1, data: new Uint8Array([10, 10, 10, 255, 20, 20, 20, 128, 7, 7, 7, 255]) };
    const key = { width: 2, height: 1, data: new Uint8Array([10, 10, 10, 255, 20, 20, 20, 255]) };
    const pal = { width: 2, height: 1, data: new Uint8Array([1, 2, 3, 255, 4, 5, 6, 255]) };
    expect([...recolor(img, key, pal).data]).toEqual([1, 2, 3, 255, 4, 5, 6, 128, 7, 7, 7, 255]);
  });

  it('trimLayer uses the material palette, and the _darker one on matching armour', () => {
    const warnings: Warning[] = [];
    const t = { material: 'minecraft:gold', pattern: 'minecraft:sentry' };
    const onIron = trimLayer(pack, t, 'humanoid', 'minecraft:iron', warnings)!;
    expect([...onIron.image.data.slice(0, 4)]).toEqual([200, 150, 0, 255]);
    const onGold = trimLayer(pack, t, 'humanoid', 'minecraft:gold', warnings)!;
    expect([...onGold.image.data.slice(0, 4)]).toEqual([100, 70, 0, 255]);
    expect(onGold.id).not.toBe(onIron.id);
    expect(warnings).toEqual([]);
  });

  it('missing pattern or palette warns and returns undefined', () => {
    const warnings: Warning[] = [];
    expect(trimLayer(pack, { material: 'minecraft:gold', pattern: 'minecraft:nope' }, 'humanoid', undefined, warnings)).toBeUndefined();
    expect(trimLayer(pack, { material: 'minecraft:nope', pattern: 'minecraft:sentry' }, 'humanoid', undefined, warnings)).toBeUndefined();
    expect(warnings.map((w) => w.code)).toEqual(['MISSING_TEXTURE', 'MISSING_TEXTURE']);
  });
});
```

- [ ] **Step 2: Run — expect failure**

Run: `pnpm --filter @mcr/core test -- player-equipment`
Expected: FAIL — modules not found.

- [ ] **Step 3: Implement**

`packages/core/src/player/equipment.ts`:
```ts
import { readJson, type Pack } from '../pack';
import { assetPath, withNs } from '../ids';
import { parseColor } from '../colors';
import { WHITE } from '../geometry';
import type { ArmorSlot } from './model';

export type LayerType = 'humanoid' | 'humanoid_leggings' | 'wings';

/** Layer types Minecraft draws for an item worn in each slot (chest draws both armour and wings layers). */
export const SLOT_LAYER_TYPES: Record<ArmorSlot, LayerType[]> = {
  helmet: ['humanoid'],
  chestplate: ['humanoid', 'wings'],
  leggings: ['humanoid_leggings'],
  boots: ['humanoid'],
};

export interface EquipmentLayer { texture: string; tint: number }

interface RawLayer { texture?: unknown; dyeable?: { color_when_undyed?: unknown } }

export function equipmentExists(pack: Pack, assetId: string): boolean {
  return pack.read(assetPath(assetId, 'equipment', '.json')) !== undefined;
}

/**
 * Layers of one type from `assets/<ns>/equipment/<id>.json`. Dyeable layers take the item's dye, else
 * `color_when_undyed`; a dyeable layer with neither is not drawn (as in vanilla).
 */
export function equipmentLayers(pack: Pack, assetId: string, type: LayerType, dyedColor?: number): EquipmentLayer[] {
  const raw = readJson(pack, assetPath(assetId, 'equipment', '.json')) as { layers?: Record<string, unknown> } | undefined;
  const list = raw?.layers?.[type];
  if (!Array.isArray(list)) return [];
  const out: EquipmentLayer[] = [];
  for (const layer of list as RawLayer[]) {
    if (typeof layer?.texture !== 'string') continue;
    const full = withNs(layer.texture);
    const colon = full.indexOf(':');
    const texture = `${full.slice(0, colon)}:entity/equipment/${type}/${full.slice(colon + 1)}`;
    if (layer.dyeable) {
      const tint = dyedColor ?? parseColor(layer.dyeable.color_when_undyed);
      if (tint === undefined) continue;
      out.push({ texture, tint });
    } else {
      out.push({ texture, tint: WHITE });
    }
  }
  return out;
}
```

`packages/core/src/player/equippable.ts`:
```ts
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
```

`packages/core/src/player/trims.ts`:
```ts
import type { Pack } from '../pack';
import type { Warning } from '../types';
import { assetPath } from '../ids';
import { loadTexture, type RGBAImage } from '../textures';

const split = (id: string) => {
  const colon = id.indexOf(':');
  return [id.slice(0, colon), id.slice(colon + 1)] as const;
};

/** Replaces each key-palette colour with the same-index colour of `palette`; alpha is kept. */
export function recolor(image: RGBAImage, key: RGBAImage, palette: RGBAImage): RGBAImage {
  const map = new Map<number, number>();
  const n = Math.min(key.width * key.height, palette.width * palette.height);
  for (let i = 0; i < n; i++) {
    const k = (key.data[i * 4] << 16) | (key.data[i * 4 + 1] << 8) | key.data[i * 4 + 2];
    map.set(k, i);
  }
  const data = new Uint8Array(image.data);
  for (let p = 0; p < data.length; p += 4) {
    if (data[p + 3] === 0) continue;
    const i = map.get((data[p] << 16) | (data[p + 1] << 8) | data[p + 2]);
    if (i === undefined) continue;
    data[p] = palette.data[i * 4];
    data[p + 1] = palette.data[i * 4 + 1];
    data[p + 2] = palette.data[i * 4 + 2];
  }
  return { width: image.width, height: image.height, data };
}

/**
 * Armour trim overlay: `trims/entity/<type>/<pattern>.png` recoloured from `trim_palette` to the material's
 * palette — the `_darker` palette when the material matches the armour's own equipment asset (vanilla rule).
 */
export function trimLayer(
  pack: Pack,
  trim: { material: string; pattern: string },
  type: 'humanoid' | 'humanoid_leggings',
  armorAssetId: string | undefined,
  warnings: Warning[],
): { id: string; image: RGBAImage } | undefined {
  const [pns, ppath] = split(trim.pattern);
  const patternId = `${pns}:trims/entity/${type}/${ppath}`;
  const pattern = loadTexture(pack, patternId);
  if (pattern.missing) {
    warnings.push({ code: 'MISSING_TEXTURE', message: `missing trim pattern ${patternId}` });
    return undefined;
  }
  const [mns, mpath] = split(trim.material);
  let paletteId = `${mns}:trims/color_palettes/${mpath}`;
  if (armorAssetId && split(armorAssetId)[1] === mpath) {
    const darker = `${paletteId}_darker`;
    if (pack.read(assetPath(darker, 'textures', '.png'))) paletteId = darker;
  }
  const palette = loadTexture(pack, paletteId);
  const key = loadTexture(pack, 'minecraft:trims/color_palettes/trim_palette');
  if (palette.missing || key.missing) {
    warnings.push({ code: 'MISSING_TEXTURE', message: `missing trim palette ${palette.missing ? paletteId : 'minecraft:trims/color_palettes/trim_palette'}` });
    return undefined;
  }
  return { id: `mcr:trim/${type}/${trim.pattern}/${paletteId}`, image: recolor(pattern.image, key.image, palette.image) };
}
```

- [ ] **Step 4: Run tests**

Run: `pnpm --filter @mcr/core test -- player-equipment && pnpm --filter @mcr/core typecheck`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add packages/core/src/player packages/core/test/player-equipment.test.ts
git commit -m "feat(core): equipment layers, equippable rules and armour trims"
```

---

### Task 4: Held-item hand transform

**Files:**
- Create: `packages/core/src/player/mat4.ts`, `packages/core/src/player/held.ts`
- Test: `packages/core/test/player-held.test.ts`

**Interfaces:**
- Consumes: `Transform` (`../types`).
- Produces:
  - `type Mat4 = number[]` (column-major, 16); `identity()`, `multiply(a,b)`, `compose(...ms)`, `translation(x,y,z)`, `scaling(x,y,z)`, `rotationX/Y/Z(rad)`, `transformPoint(m, v)`
  - `heldItemMatrix(left: boolean, t: Transform | undefined, slim: boolean): Mat4` — maps the viewer's item-object space (centred block units: `p/16 − 0.5`) to player space in **block units** (feet at y = 0)
  - `handTransform(display, left): Transform | undefined` — left falls back to `thirdperson_righthand`

- [ ] **Step 1: Failing tests**

`packages/core/test/player-held.test.ts`:
```ts
import { describe, it, expect } from 'vitest';
import { compose, rotationX, rotationY, rotationZ, transformPoint, translation } from '../src/player/mat4';
import { handTransform, heldItemMatrix } from '../src/player/held';

const close = (a: number[], b: number[]) => a.forEach((v, i) => expect(v).toBeCloseTo(b[i], 5));

describe('mat4', () => {
  it('rotations follow the right-hand rule and compose right-to-left', () => {
    close(transformPoint(rotationX(Math.PI / 2), [0, 1, 0]), [0, 0, 1]);
    close(transformPoint(rotationY(Math.PI / 2), [0, 0, 1]), [1, 0, 0]);
    close(transformPoint(rotationZ(Math.PI / 2), [1, 0, 0]), [0, 1, 0]);
    close(transformPoint(compose(translation(1, 0, 0), rotationZ(Math.PI / 2)), [1, 0, 0]), [1, 1, 0]);
  });
});

describe('heldItemMatrix', () => {
  it('with no item transform, the item centre lands in front of the hand (right = −X)', () => {
    close(transformPoint(heldItemMatrix(false, undefined, false), [0, 0, 0]), [-0.375, 0.75, 0.125]);
    close(transformPoint(heldItemMatrix(true, undefined, false), [0, 0, 0]), [0.375, 0.75, 0.125]);
  });

  it('slim arms move the hand half a pixel inwards and down', () => {
    close(transformPoint(heldItemMatrix(false, undefined, true), [0, 0, 0]), [-5.5 / 16, 0.75 - 0.5 / 16, 0.125]);
  });

  it('applies the display translation in pixels, mirrored in X for the left hand', () => {
    const t = { translation: [16, 0, 0] as [number, number, number], rotation: [0, 0, 0] as [number, number, number], scale: [1, 1, 1] as [number, number, number] };
    const r = transformPoint(heldItemMatrix(false, t, false), [0, 0, 0]);
    const l = transformPoint(heldItemMatrix(true, t, false), [0, 0, 0]);
    // after the hand's 180°/−90° turn, item +X points outwards: −X for the right hand, +X (mirrored) for the left
    close(r, [-0.375 - 1, 0.75, 0.125]);
    close(l, [0.375 + 1, 0.75, 0.125]);
  });
});

describe('handTransform', () => {
  it('left hand falls back to the right-hand transform', () => {
    const right = { translation: [0, 1, 0] as [number, number, number], rotation: [0, 0, 0] as [number, number, number], scale: [1, 1, 1] as [number, number, number] };
    expect(handTransform({ thirdperson_righthand: right }, true)).toBe(right);
    expect(handTransform({ thirdperson_righthand: right }, false)).toBe(right);
    expect(handTransform({}, true)).toBeUndefined();
  });
});
```

- [ ] **Step 2: Run — expect failure**

Run: `pnpm --filter @mcr/core test -- player-held`
Expected: FAIL — modules not found.

- [ ] **Step 3: Implement**

`packages/core/src/player/mat4.ts`:
```ts
import type { Vec3 } from '../types';

/** 4×4 matrix, column-major (same layout as three.js `Matrix4.fromArray`). */
export type Mat4 = number[];

export const identity = (): Mat4 => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
export const translation = (x: number, y: number, z: number): Mat4 => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, x, y, z, 1];
export const scaling = (x: number, y: number, z: number): Mat4 => [x, 0, 0, 0, 0, y, 0, 0, 0, 0, z, 0, 0, 0, 0, 1];

export function rotationX(r: number): Mat4 {
  const c = Math.cos(r), s = Math.sin(r);
  return [1, 0, 0, 0, 0, c, s, 0, 0, -s, c, 0, 0, 0, 0, 1];
}
export function rotationY(r: number): Mat4 {
  const c = Math.cos(r), s = Math.sin(r);
  return [c, 0, -s, 0, 0, 1, 0, 0, s, 0, c, 0, 0, 0, 0, 1];
}
export function rotationZ(r: number): Mat4 {
  const c = Math.cos(r), s = Math.sin(r);
  return [c, s, 0, 0, -s, c, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
}

export function multiply(a: Mat4, b: Mat4): Mat4 {
  const o = new Array<number>(16).fill(0);
  for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) for (let k = 0; k < 4; k++) o[c * 4 + r] += a[k * 4 + r] * b[c * 4 + k];
  return o;
}

/** compose(A, B, C) = A·B·C — the right-most is applied to a point first. */
export const compose = (...ms: Mat4[]): Mat4 => ms.reduce(multiply, identity());

export function transformPoint(m: Mat4, [x, y, z]: Vec3 | number[]): Vec3 {
  return [m[0] * x + m[4] * y + m[8] * z + m[12], m[1] * x + m[5] * y + m[9] * z + m[13], m[2] * x + m[6] * y + m[10] * z + m[14]];
}
```

`packages/core/src/player/held.ts`:
```ts
import type { DisplayContext, Transform } from '../types';
import { compose, rotationX, rotationY, rotationZ, scaling, translation, type Mat4 } from './mat4';

const deg = (d: number) => (d * Math.PI) / 180;

export function handTransform(display: Partial<Record<DisplayContext, Transform>>, left: boolean): Transform | undefined {
  return left ? display.thirdperson_lefthand ?? display.thirdperson_righthand : display.thirdperson_righthand;
}

/**
 * Minecraft's held-item chain (in its model space: block units, Y down, origin at the neck), mapped to ours:
 *   to ours: translate(0, 1.5, 0) · scale(1, −1, −1)
 *   arm:     translate(arm pivot) — PlayerModel.translateToHand (slim shifts the pivot 0.5 px inwards)
 *   hand:    rotX(−90°) · rotY(180°) · translate(±1/16, 2/16, −10/16) — ItemInHandLayer (+1 right, −1 left)
 *   item:    translate(t/16, X mirrored for left) · rotX · rotY · rotZ (Y/Z mirrored for left) · scale
 * The item's own −0.5 centring is already in the viewer's item-object space.
 */
export function heldItemMatrix(left: boolean, t: Transform | undefined, slim: boolean): Mat4 {
  const side = left ? -1 : 1;
  const pivotX = (slim ? 4.5 : 5) * (left ? 1 : -1);
  const pivotY = slim ? 2.5 : 2;
  const tr = t ?? { translation: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1] };
  return compose(
    translation(0, 1.5, 0),
    scaling(1, -1, -1),
    translation(pivotX / 16, pivotY / 16, 0),
    rotationX(deg(-90)),
    rotationY(deg(180)),
    translation(side / 16, 2 / 16, -10 / 16),
    translation((tr.translation[0] * side) / 16, tr.translation[1] / 16, tr.translation[2] / 16),
    rotationX(deg(tr.rotation[0])),
    rotationY(deg(tr.rotation[1] * side)),
    rotationZ(deg(tr.rotation[2] * side)),
    scaling(tr.scale[0], tr.scale[1], tr.scale[2]),
  );
}
```

- [ ] **Step 4: Run tests**

Run: `pnpm --filter @mcr/core test -- player-held && pnpm --filter @mcr/core typecheck`
Expected: PASS. If the display-translation test fails only in sign, re-derive by hand from the chain in the doc comment (do not change the chain to match a guess) and report the derivation.

- [ ] **Step 5: Commit**

```bash
git add packages/core/src/player packages/core/test/player-held.test.ts
git commit -m "feat(core): held-item hand transform (Minecraft ItemInHandLayer chain)"
```

---

### Task 5: `renderPlayer`, wire types, vanilla armour sweep

**Files:**
- Modify: `packages/core/src/render.ts` (extract + export `toMeshQuads`)
- Create: `packages/core/src/player/render.ts`, `packages/core/src/player/index.ts`
- Modify: `packages/core/src/index.ts`, `packages/core/src/wire.ts`
- Test: `packages/core/test/player-render.test.ts`

**Interfaces:**
- Consumes: everything from Tasks 1–4; `renderItem`, `ItemMesh`, `buildAtlas`, `loadTexture`, `RenderError`, `ITEM_ID_RE`.
- Produces:
  - `toMeshQuads(quads: Quad[], atlas: Atlas): MeshQuad[]` (from `render.ts`)
  - `PLAYER_SLOTS`, `type PlayerSlot`, `interface SlotItem { item: string; components: Components }`
  - `interface PlayerOptions { skin: { image: RGBAImage; slim: boolean }; slots: Partial<Record<PlayerSlot, SlotItem>> }`
  - `interface PlayerPart { name: string; bone: Bone; pivot: Vec3; quads: MeshQuad[]; glint: boolean }`
  - `interface HeldItem { slot: 'mainhand' | 'offhand'; bone: 'arm_r' | 'arm_l'; matrix: number[]; mesh: ItemMesh }`
  - `interface PlayerMesh { parts: PlayerPart[]; held: HeldItem[]; atlas: { png; width; height }; glintTexture?: Uint8Array; slim: boolean; warnings: Warning[] }`
  - `renderPlayer(pack, options): PlayerMesh` — throws `RenderError('UNKNOWN_ITEM', '<slot>: …')`
  - wire: `PlayerPartJson`, `HeldItemJson`, `PlayerMeshJson { parts; held; atlas: { png: string; width; height }; glintTexture?: string; slim: boolean; warnings; skin: { source: 'default'|'mojang'|'url'; model: 'classic'|'slim' } }`; `Vec3` re-exported

- [ ] **Step 1: Failing tests**

`packages/core/test/player-render.test.ts`:
```ts
import { describe, it, expect } from 'vitest';
import { existsSync } from 'node:fs';
import { renderPlayer } from '../src/player/render';
import { decodePng } from '../src/textures';
import { RenderError } from '../src/errors';
import { fixturePack, makePng } from './helpers';
import { hasVanilla, vanillaPack, VANILLA_DIR } from './vanilla';

const A = 'assets/';
const skin = { image: decodePng(makePng(64, 64, () => [200, 150, 120, 255])), slim: false };
const gen = (tex: string) => ({ parent: 'minecraft:item/generated', textures: { layer0: tex } });
const item = (model: string) => ({ model: { type: 'minecraft:model', model } });

const pack = fixturePack({
  [`${A}minecraft/models/item/generated.json`]: { parent: 'builtin/generated' },
  [`${A}minecraft/items/iron_chestplate.json`]: item('minecraft:item/iron_chestplate'),
  [`${A}minecraft/models/item/iron_chestplate.json`]: gen('minecraft:item/iron_chestplate'),
  [`${A}minecraft/items/diamond_sword.json`]: item('minecraft:item/diamond_sword'),
  [`${A}minecraft/models/item/diamond_sword.json`]: { ...gen('minecraft:item/diamond_sword'), display: { thirdperson_righthand: { rotation: [0, -90, 55], translation: [0, 4, 0.5], scale: [0.85, 0.85, 0.85] } } },
  [`${A}minecraft/textures/item/diamond_sword.png`]: makePng(2, 2, () => [0, 200, 200, 255]),
  [`${A}minecraft/textures/item/iron_chestplate.png`]: makePng(2, 2, () => [200, 200, 200, 255]),
  [`${A}minecraft/equipment/iron.json`]: { layers: { humanoid: [{ texture: 'minecraft:iron' }], humanoid_leggings: [{ texture: 'minecraft:iron' }] } },
  [`${A}minecraft/textures/entity/equipment/humanoid/iron.png`]: makePng(64, 32, () => [220, 220, 220, 255]),
  // Nexo-shaped: item def + equipment asset with UUID-named textures
  [`${A}nexo/items/forest_chestplate.json`]: item('nexo:1beb'),
  [`${A}nexo/items/forest_elytra.json`]: item('nexo:1beb'),
  [`${A}nexo/models/1beb.json`]: gen('nexo:item/forest'),
  [`${A}nexo/textures/item/forest.png`]: makePng(2, 2, () => [0, 120, 0, 255]),
  [`${A}nexo/equipment/forest.json`]: { layers: { humanoid: [{ texture: 'nexo:e676' }], humanoid_leggings: [{ texture: 'nexo:e676' }] } },
  [`${A}nexo/equipment/forest_elytra.json`]: { layers: { wings: [{ texture: 'nexo:wing' }] } },
  [`${A}nexo/textures/entity/equipment/humanoid/e676.png`]: makePng(64, 32, () => [40, 160, 40, 255]),
  [`${A}nexo/textures/entity/equipment/wings/wing.png`]: makePng(64, 32, () => [40, 100, 40, 255]),
  [`${A}minecraft/textures/misc/enchanted_glint_item.png`]: makePng(4, 4, () => [128, 0, 255, 255]),
});

describe('renderPlayer', () => {
  it('renders 12 skin parts with absolute quads and bone pivots', () => {
    const mesh = renderPlayer(pack, { skin, slots: {} });
    expect(mesh.parts).toHaveLength(12);
    expect(mesh.parts.every((p) => p.quads.length === 6)).toBe(true);
    expect(mesh.parts.find((p) => p.name === 'arm_r')!.pivot).toEqual([-5, 22, 0]);
    expect(mesh.slim).toBe(false);
    expect(mesh.warnings).toEqual([]);
    expect(decodePng(mesh.atlas.png).width).toBe(mesh.atlas.width);
  });

  it('wears vanilla and Nexo armour (equipment asset resolved by convention)', () => {
    const mesh = renderPlayer(pack, { skin, slots: { chestplate: { item: 'nexo:forest_chestplate', components: {} } } });
    expect(mesh.parts.filter((p) => p.name.startsWith('chestplate:humanoid:0:')).map((p) => p.bone)).toEqual(['body', 'arm_r', 'arm_l']);
    expect(mesh.warnings).toEqual([]);
    const iron = renderPlayer(pack, { skin, slots: { chestplate: { item: 'iron_chestplate', components: { enchantments: { 'minecraft:protection': 1 } } } } });
    expect(iron.parts.filter((p) => p.name.startsWith('chestplate:')).every((p) => p.glint)).toBe(true);
  });

  it('renders elytra as two wings', () => {
    const mesh = renderPlayer(pack, { skin, slots: { chestplate: { item: 'nexo:forest_elytra', components: {} } } });
    expect(mesh.parts.filter((p) => p.name.startsWith('chestplate:wings:')).map((p) => p.bone)).toEqual(['wing_l', 'wing_r']);
  });

  it('warns NOT_EQUIPPABLE for items that cannot be worn in the slot', () => {
    const mesh = renderPlayer(pack, { skin, slots: { helmet: { item: 'diamond_sword', components: {} } } });
    expect(mesh.parts.some((p) => p.name.startsWith('helmet:'))).toBe(false);
    expect(mesh.warnings.map((w) => w.code)).toEqual(['NOT_EQUIPPABLE']);
  });

  it('throws UNKNOWN_ITEM naming the slot', () => {
    expect(() => renderPlayer(pack, { skin, slots: { boots: { item: 'nope_boots', components: {} } } })).toThrow(/boots:/);
    expect(() => renderPlayer(pack, { skin, slots: { mainhand: { item: 'nope', components: {} } } })).toThrow(RenderError);
  });

  it('puts held items on the right (main) and left (off) arm with hand matrices', () => {
    const mesh = renderPlayer(pack, { skin, slots: { mainhand: { item: 'diamond_sword', components: {} }, offhand: { item: 'diamond_sword', components: {} } } });
    expect(mesh.held.map((h) => [h.slot, h.bone])).toEqual([['mainhand', 'arm_r'], ['offhand', 'arm_l']]);
    expect(mesh.held[0].matrix).toHaveLength(16);
    expect(mesh.held[0].mesh.item).toBe('minecraft:diamond_sword');
    expect(mesh.held[0].matrix).not.toEqual(mesh.held[1].matrix);
  });

  it('slim skins get 3-wide arms; legacy skins are never slim', () => {
    expect(renderPlayer(pack, { skin: { ...skin, slim: true }, slots: {} }).slim).toBe(true);
    const legacy = { image: decodePng(makePng(64, 32, () => [1, 2, 3, 255])), slim: true };
    const mesh = renderPlayer(pack, { skin: legacy, slots: {} });
    expect(mesh.slim).toBe(false);
    expect(mesh.parts).toHaveLength(7);
  });
});

const hasEquipment = hasVanilla && existsSync(`${VANILLA_DIR}/assets/minecraft/equipment`);

describe.skipIf(!hasEquipment)('renderPlayer vanilla armour sweep', () => {
  it('every vanilla helmet/chestplate/leggings/boots + turtle helmet + elytra is worn without warnings', () => {
    const v = vanillaPack();
    const steve = decodePng(v.read('assets/minecraft/textures/entity/player/wide/steve.png')!);
    const ids = v
      .list('assets/minecraft/items/')
      .map((p) => p.slice('assets/minecraft/items/'.length, -'.json'.length))
      .filter((id) => /_(helmet|chestplate|leggings|boots)$/.test(id) || id === 'elytra');
    expect(ids.length).toBeGreaterThanOrEqual(30);
    for (const id of ids) {
      const slot = id === 'elytra' ? 'chestplate' : (/_(helmet|chestplate|leggings|boots)$/.exec(id)![1] as 'helmet');
      const mesh = renderPlayer(v, { skin: { image: steve, slim: false }, slots: { [slot]: { item: id, components: {} } } });
      expect(mesh.warnings, id).toEqual([]);
      expect(mesh.parts.some((p) => p.name.startsWith(`${slot}:`)), id).toBe(true);
    }
  });
});
```

- [ ] **Step 2: Run — expect failure**

Run: `pnpm --filter @mcr/core test -- player-render`
Expected: FAIL — module not found.

- [ ] **Step 3: Extract `toMeshQuads` in `render.ts`**

In `packages/core/src/render.ts`, add the import `import { buildAtlas, type Atlas } from './atlas';` (replacing the existing `buildAtlas` import), add this function above `renderItem`:
```ts
/** Maps quads' texture-space UVs into the atlas. */
export function toMeshQuads(quads: Quad[], atlas: Atlas): MeshQuad[] {
  return quads.map((q) => {
    const r = atlas.rects.get(q.texture)!;
    return {
      positions: q.positions.flat(),
      uvs: q.uvs.flatMap(([u, v]) => [r.u0 + u * (r.u1 - r.u0), r.v0 + v * (r.v1 - r.v0)]),
      normal: q.normal,
      tint: q.tint,
      shade: q.shade,
    };
  });
}
```
and in `renderItem` replace the `const meshQuads: MeshQuad[] = quads.map((q) => { … });` block with:
```ts
  const meshQuads = toMeshQuads(quads, atlas);
```

- [ ] **Step 4: Implement `renderPlayer`**

`packages/core/src/player/render.ts`:
```ts
import type { Pack } from '../pack';
import type { Components } from '../components';
import type { MeshQuad, Vec3, Warning } from '../types';
import { RenderError } from '../errors';
import { assetPath, ITEM_ID_RE, withNs } from '../ids';
import { loadTexture, type RGBAImage } from '../textures';
import { buildAtlas } from '../atlas';
import { WHITE, type Quad } from '../geometry';
import { renderItem, toMeshQuads, type ItemMesh } from '../render';
import { boxQuads } from './box';
import { normalizeSkin, SKIN_TEXTURE } from './skin';
import { armorPieces, bonePivots, skinParts, wingPieces, type ArmorSlot, type Bone, type PieceGeometry } from './model';
import { equipmentExists, equipmentLayers, SLOT_LAYER_TYPES } from './equipment';
import { resolveEquipment } from './equippable';
import { trimLayer } from './trims';
import { handTransform, heldItemMatrix } from './held';

export const PLAYER_SLOTS = ['helmet', 'chestplate', 'leggings', 'boots', 'mainhand', 'offhand'] as const;
export type PlayerSlot = (typeof PLAYER_SLOTS)[number];
export interface SlotItem { item: string; components: Components }
export interface PlayerOptions { skin: { image: RGBAImage; slim: boolean }; slots: Partial<Record<PlayerSlot, SlotItem>> }
export interface PlayerPart { name: string; bone: Bone; pivot: Vec3; quads: MeshQuad[]; glint: boolean }
export interface HeldItem { slot: 'mainhand' | 'offhand'; bone: 'arm_r' | 'arm_l'; matrix: number[]; mesh: ItemMesh }
export interface PlayerMesh {
  parts: PlayerPart[];
  held: HeldItem[];
  atlas: { png: Uint8Array; width: number; height: number };
  glintTexture?: Uint8Array;
  slim: boolean;
  warnings: Warning[];
}

const ARMOR_SLOTS: ArmorSlot[] = ['boots', 'leggings', 'chestplate', 'helmet'];
/** Trims sit a hair outside the armour layer so they never z-fight with it. */
const TRIM_INFLATE = 0.01;

const hasGlint = (c: Components) => c.enchantment_glint_override ?? Object.keys(c.enchantments ?? {}).length > 0;

function requireItem(pack: Pack, slot: PlayerSlot, item: string): void {
  const id = withNs(item);
  if (!ITEM_ID_RE.test(id) || id.includes('..') || !pack.read(assetPath(id, 'items', '.json'))) {
    throw new RenderError('UNKNOWN_ITEM', `${slot}: no item definition for ${id}`);
  }
}

export function renderPlayer(pack: Pack, options: PlayerOptions): PlayerMesh {
  const warnings: Warning[] = [];
  const images = new Map<string, RGBAImage>();
  const pending: { name: string; bone: Bone; quads: Quad[]; glint: boolean }[] = [];

  const { image: skinImage, legacy } = normalizeSkin(options.skin.image);
  const slim = options.skin.slim && !legacy;
  images.set(SKIN_TEXTURE, skinImage);
  const skinRef = { id: SKIN_TEXTURE, width: 64, height: skinImage.height };
  for (const part of skinParts(slim, legacy)) {
    pending.push({ name: part.name, bone: part.bone, quads: boxQuads(part.box, skinRef), glint: false });
  }

  const texture = (id: string): RGBAImage => {
    let img = images.get(id);
    if (!img) {
      const loaded = loadTexture(pack, id);
      if (loaded.missing) warnings.push({ code: 'MISSING_TEXTURE', message: `missing texture ${id}` });
      img = loaded.image;
      images.set(id, img);
    }
    return img;
  };

  for (const slot of ARMOR_SLOTS) {
    const entry = options.slots[slot];
    if (!entry) continue;
    requireItem(pack, slot, entry.item);
    const { assetId, warning } = resolveEquipment(pack, entry.item, slot, entry.components);
    if (warning) warnings.push({ code: 'NOT_EQUIPPABLE', message: `${slot}: ${warning}` });
    if (!assetId) continue;
    if (!equipmentExists(pack, assetId)) {
      warnings.push({ code: 'NOT_EQUIPPABLE', message: `${slot}: equipment asset ${assetId} not found` });
      continue;
    }
    const glint = hasGlint(entry.components);
    for (const type of SLOT_LAYER_TYPES[slot]) {
      const pieces: PieceGeometry[] = type === 'wings' ? wingPieces() : armorPieces(slot);
      equipmentLayers(pack, assetId, type, entry.components.dyed_color).forEach((layer, i) => {
        const img = texture(layer.texture);
        const ref = { id: layer.texture, width: img.width, height: img.height };
        for (const piece of pieces) {
          pending.push({ name: `${slot}:${type}:${i}:${piece.bone}`, bone: piece.bone, quads: piece.quads(ref, layer.tint), glint });
        }
      });
      if (entry.components.trim && type !== 'wings') {
        const trim = trimLayer(pack, entry.components.trim, type, assetId, warnings);
        if (trim) {
          images.set(trim.id, trim.image);
          const ref = { id: trim.id, width: trim.image.width, height: trim.image.height };
          for (const piece of pieces) {
            pending.push({ name: `${slot}:trim:${piece.bone}`, bone: piece.bone, quads: piece.quads(ref, WHITE, TRIM_INFLATE), glint });
          }
        }
      }
    }
  }

  const held: HeldItem[] = [];
  for (const slot of ['mainhand', 'offhand'] as const) {
    const entry = options.slots[slot];
    if (!entry) continue;
    const left = slot === 'offhand';
    let mesh: ItemMesh;
    try {
      mesh = renderItem(pack, entry.item, { components: entry.components, display: left ? 'thirdperson_lefthand' : 'thirdperson_righthand' });
    } catch (e) {
      if (e instanceof RenderError) throw new RenderError(e.code, `${slot}: ${e.message}`);
      throw e;
    }
    warnings.push(...mesh.warnings.map((w) => ({ ...w, message: `${slot}: ${w.message}` })));
    held.push({ slot, bone: left ? 'arm_l' : 'arm_r', matrix: heldItemMatrix(left, handTransform(mesh.display, left), slim), mesh });
  }

  const atlas = buildAtlas(images);
  const pivots = bonePivots(slim);
  return {
    parts: pending.map((p) => ({ name: p.name, bone: p.bone, pivot: pivots[p.bone], quads: toMeshQuads(p.quads, atlas), glint: p.glint })),
    held,
    atlas: { png: atlas.png, width: atlas.width, height: atlas.height },
    glintTexture: pack.read(assetPath('minecraft:misc/enchanted_glint_item', 'textures', '.png')),
    slim,
    warnings,
  };
}
```

`packages/core/src/player/index.ts`:
```ts
export * from './box';
export * from './skin';
export * from './model';
export * from './equipment';
export * from './equippable';
export * from './trims';
export * from './mat4';
export * from './held';
export * from './render';
```

Append to `packages/core/src/index.ts`:
```ts
export * from './player';
```

`packages/core/src/wire.ts` — change the first two lines to include `Vec3`, and append the player types:
```ts
import type { DisplayContext, ErrorCode, MeshQuad, Transform, Vec3, Warning } from './types';

export type { DisplayContext, ErrorCode, MeshQuad, Transform, Vec3, Warning } from './types';
```
```ts
export type PlayerBone = 'head' | 'body' | 'arm_r' | 'arm_l' | 'leg_r' | 'leg_l' | 'wing_r' | 'wing_l';
export interface PlayerPartJson { name: string; bone: PlayerBone; pivot: Vec3; quads: MeshQuad[]; glint: boolean }
export interface HeldItemJson { slot: 'mainhand' | 'offhand'; bone: 'arm_r' | 'arm_l'; matrix: number[]; mesh: ItemMeshJson }

/** JSON body of GET /api/player/mesh. Part quads are in pixels (feet at y = 0); held matrices in block units. */
export interface PlayerMeshJson {
  parts: PlayerPartJson[];
  held: HeldItemJson[];
  atlas: { png: string; width: number; height: number };
  glintTexture?: string;
  slim: boolean;
  warnings: Warning[];
  skin: { source: 'default' | 'mojang' | 'url'; model: 'classic' | 'slim' };
}
```

- [ ] **Step 5: Run tests**

Run: `pnpm --filter @mcr/core test && pnpm --filter @mcr/core typecheck`
Expected: PASS, including the vanilla armour sweep. If a vanilla piece warns, open its `equipment/*.json` and fix the rule or loader — not the test.

- [ ] **Step 6: Commit**

```bash
git add packages/core
git commit -m "feat(core): renderPlayer — skin, armour layers, trims, elytra, held items; player wire types"
```

---

### Task 6: Skin resolution

**Files:**
- Create: `packages/server/src/skins.ts`
- Test: `packages/server/test/skins.test.ts`

**Interfaces:**
- Consumes: `decodePng`, `RGBAImage` from `@mcr/core`; `LRUCache`.
- Produces:
  - `class BadSkinError extends Error`
  - `interface SkinResult { image: RGBAImage; slim: boolean; source: 'default'|'mojang'|'url'; sha1: string; volatile: boolean; warning?: string }`
  - `interface SkinResolverOptions { defaults: { classic: Uint8Array; slim: Uint8Array }; allowedHosts?: string[]; fetch?: typeof fetch; timeoutMs?: number; maxBytes?: number }`
  - `class SkinResolver { resolve(skin: string | undefined, model: 'auto'|'classic'|'slim'): Promise<SkinResult> }` (throws `BadSkinError` for malformed input / disallowed URL)
  - `DEFAULT_SKIN_HOSTS = ['textures.minecraft.net']`

- [ ] **Step 1: Failing tests**

`packages/server/test/skins.test.ts`:
```ts
import { describe, it, expect } from 'vitest';
import pngjs from 'pngjs';
import { BadSkinError, SkinResolver } from '../src/skins';

const { PNG } = pngjs;
const png = (w: number, h: number, rgb: [number, number, number]) => {
  const p = new PNG({ width: w, height: h });
  for (let i = 0; i < w * h; i++) p.data.set([...rgb, 255], i * 4);
  return new Uint8Array(PNG.sync.write(p));
};
const STEVE = png(64, 64, [1, 1, 1]);
const ALEX = png(64, 64, [2, 2, 2]);
const NOTCH_SKIN = png(64, 64, [9, 9, 9]);
const UUID = '069a79f444e94726a5befca90e38aaf5';
const SKIN_URL = 'https://textures.minecraft.net/texture/abc';
const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString('base64');

type Route = (url: string) => Response | Promise<Response>;
function fakeFetch(routes: Record<string, Route>) {
  const calls: string[] = [];
  const f = (async (input: string | URL) => {
    const url = String(input);
    calls.push(url);
    const route = routes[url];
    return route ? route(url) : new Response('not found', { status: 404 });
  }) as unknown as typeof fetch;
  return { f, calls };
}

const mojang = (slim: boolean): Record<string, Route> => ({
  'https://api.mojang.com/users/profiles/minecraft/Notch': () => Response.json({ id: UUID, name: 'Notch' }),
  [`https://sessionserver.mojang.com/session/minecraft/profile/${UUID}`]: () =>
    Response.json({ properties: [{ name: 'textures', value: b64({ textures: { SKIN: { url: 'http://textures.minecraft.net/texture/abc', ...(slim ? { metadata: { model: 'slim' } } : {}) } } }) }] }),
  [SKIN_URL]: () => new Response(NOTCH_SKIN),
});

const resolver = (routes: Record<string, Route>, extra: Partial<ConstructorParameters<typeof SkinResolver>[0]> = {}) => {
  const { f, calls } = fakeFetch(routes);
  return { r: new SkinResolver({ defaults: { classic: STEVE, slim: ALEX }, fetch: f, ...extra }), calls };
};
const pixel = (img: { data: Uint8Array }) => img.data[0];

describe('SkinResolver', () => {
  it('no skin → default Steve (classic) or Alex (slim)', async () => {
    const { r } = resolver({});
    const steve = await r.resolve(undefined, 'auto');
    expect([steve.source, steve.slim, pixel(steve.image), steve.volatile]).toEqual(['default', false, 1, false]);
    expect(pixel((await r.resolve('', 'slim')).image)).toBe(2);
  });

  it('username → Mojang profile → skin (https), slim from metadata, cached', async () => {
    const { r, calls } = resolver(mojang(true));
    const s = await r.resolve('Notch', 'auto');
    expect([s.source, s.slim, pixel(s.image), s.volatile, s.warning]).toEqual(['mojang', true, 9, true, undefined]);
    expect(s.sha1).toMatch(/^[0-9a-f]{40}$/);
    expect(calls).toContain(SKIN_URL); // http upgraded to https
    const n = calls.length;
    await r.resolve('notch', 'classic');
    expect(calls.length).toBe(n); // profile + image cached (case-insensitive)
    expect((await r.resolve('Notch', 'classic')).slim).toBe(false); // explicit model wins
  });

  it('UUID (dashed) goes straight to the session server', async () => {
    const { r, calls } = resolver(mojang(false));
    const s = await r.resolve('069a79f4-44e9-4726-a5be-fca90e38aaf5', 'auto');
    expect(s.source).toBe('mojang');
    expect(calls.some((c) => c.includes('api.mojang.com'))).toBe(false);
  });

  it('unknown name → default + SKIN_FALLBACK warning, negatively cached', async () => {
    const { r, calls } = resolver({ 'https://api.mojang.com/users/profiles/minecraft/Nobody': () => new Response(null, { status: 204 }) });
    const s = await r.resolve('Nobody', 'auto');
    expect([s.source, s.volatile]).toEqual(['default', true]);
    expect(s.warning).toMatch(/Nobody/);
    await r.resolve('Nobody', 'auto');
    expect(calls).toHaveLength(1);
  });

  it('Mojang errors (429) fall back and are not cached', async () => {
    const { r, calls } = resolver({ 'https://api.mojang.com/users/profiles/minecraft/Notch': () => new Response('slow down', { status: 429 }) });
    expect((await r.resolve('Notch', 'auto')).warning).toMatch(/429/);
    await r.resolve('Notch', 'auto');
    expect(calls).toHaveLength(2);
  });

  it('skin URLs: allowlisted https only; others are BadSkinError', async () => {
    const { r } = resolver({ [SKIN_URL]: () => new Response(NOTCH_SKIN) });
    const s = await r.resolve(SKIN_URL, 'auto');
    expect([s.source, s.slim, pixel(s.image)]).toEqual(['url', false, 9]);
    await expect(r.resolve('http://textures.minecraft.net/texture/abc', 'auto')).rejects.toThrow(BadSkinError);
    await expect(r.resolve('https://evil.example/skin.png', 'auto')).rejects.toThrow(BadSkinError);
    await expect(r.resolve('not a name!', 'auto')).rejects.toThrow(BadSkinError);
  });

  it('extra hosts via allowedHosts; redirects to other hosts are refused (fallback + warning)', async () => {
    const { r } = resolver(
      {
        'https://skins.example/a.png': () => new Response(NOTCH_SKIN),
        'https://skins.example/r.png': () => new Response(null, { status: 302, headers: { location: 'http://169.254.169.254/latest' } }),
      },
      { allowedHosts: ['skins.example'] },
    );
    expect((await r.resolve('https://skins.example/a.png', 'auto')).source).toBe('url');
    const redirected = await r.resolve('https://skins.example/r.png', 'auto');
    expect(redirected.source).toBe('default');
    expect(redirected.warning).toMatch(/not allowed/);
  });

  it('wrong image size or oversize download → default + warning', async () => {
    const { r } = resolver({ [SKIN_URL]: () => new Response(png(32, 32, [5, 5, 5])) });
    expect((await r.resolve(SKIN_URL, 'auto')).warning).toMatch(/64×64 or 64×32/);
    const { r: small } = resolver({ [SKIN_URL]: () => new Response(NOTCH_SKIN) }, { maxBytes: 10 });
    expect((await small.resolve(SKIN_URL, 'auto')).warning).toMatch(/larger than 10 bytes/);
  });
});
```

- [ ] **Step 2: Run — expect failure**

Run: `pnpm --filter @mcr/server test -- skins`
Expected: FAIL — module not found.

- [ ] **Step 3: Implement**

`packages/server/src/skins.ts`:
```ts
import { createHash } from 'node:crypto';
import { LRUCache } from 'lru-cache';
import { decodePng, type RGBAImage } from '@mcr/core';

export class BadSkinError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'BadSkinError';
  }
}

export interface SkinResult {
  image: RGBAImage;
  slim: boolean;
  source: 'default' | 'mojang' | 'url';
  sha1: string;
  /** Username/UUID lookups can change when the player changes skin. */
  volatile: boolean;
  warning?: string;
}

export interface SkinResolverOptions {
  defaults: { classic: Uint8Array; slim: Uint8Array };
  allowedHosts?: string[];
  fetch?: typeof fetch;
  timeoutMs?: number;
  maxBytes?: number;
}

export const DEFAULT_SKIN_HOSTS = ['textures.minecraft.net'];
const MOJANG_HOSTS = ['api.mojang.com', 'sessionserver.mojang.com'];
const PROFILE_URL = 'https://api.mojang.com/users/profiles/minecraft/';
const SESSION_URL = 'https://sessionserver.mojang.com/session/minecraft/profile/';
const USERNAME = /^[A-Za-z0-9_]{1,16}$/;
const UUID = /^[0-9a-f]{8}-?[0-9a-f]{4}-?[0-9a-f]{4}-?[0-9a-f]{4}-?[0-9a-f]{12}$/i;
const PROFILE_TTL = 10 * 60_000;
const MISSING_TTL = 60_000;
const MAX_REDIRECTS = 3;

interface Loaded { image: RGBAImage; sha1: string }
type Profile = { url?: string; slim: boolean } | 'missing';

class Semaphore {
  private active = 0;
  private readonly queue: (() => void)[] = [];
  constructor(private readonly limit: number) {}
  async run<T>(fn: () => Promise<T>): Promise<T> {
    if (this.active >= this.limit) await new Promise<void>((r) => this.queue.push(r));
    this.active++;
    try {
      return await fn();
    } finally {
      this.active--;
      this.queue.shift()?.();
    }
  }
}

function loadSkin(bytes: Uint8Array): Loaded {
  const image = decodePng(bytes);
  if (image.width !== 64 || (image.height !== 64 && image.height !== 32)) {
    throw new Error(`skin must be 64×64 or 64×32, got ${image.width}×${image.height}`);
  }
  return { image, sha1: createHash('sha1').update(bytes).digest('hex') };
}

export class SkinResolver {
  private readonly skinHosts: Set<string>;
  private readonly fetchImpl: typeof fetch;
  private readonly timeoutMs: number;
  private readonly maxBytes: number;
  private readonly defaults: { classic: Loaded; slim: Loaded };
  private readonly profiles = new LRUCache<string, Profile>({ max: 5000, ttl: PROFILE_TTL });
  private readonly images = new LRUCache<string, Loaded>({ max: 500 });
  private readonly mojang = new Semaphore(4);

  constructor(opts: SkinResolverOptions) {
    this.skinHosts = new Set([...DEFAULT_SKIN_HOSTS, ...(opts.allowedHosts ?? [])]);
    this.fetchImpl = opts.fetch ?? fetch;
    this.timeoutMs = opts.timeoutMs ?? 5_000;
    this.maxBytes = opts.maxBytes ?? 1024 * 1024;
    this.defaults = { classic: loadSkin(opts.defaults.classic), slim: loadSkin(opts.defaults.slim) };
  }

  async resolve(skin: string | undefined, model: 'auto' | 'classic' | 'slim'): Promise<SkinResult> {
    const s = skin?.trim() ?? '';
    if (!s) return this.fallback(model === 'slim', false);
    if (/^[a-z]+:\/\//i.test(s)) {
      this.checkSkinUrl(s);
      try {
        return { ...(await this.image(s)), slim: model === 'slim', source: 'url', volatile: false };
      } catch (e) {
        return this.fallback(model === 'slim', false, `skin ${s}: ${(e as Error).message}`);
      }
    }
    if (!USERNAME.test(s) && !UUID.test(s)) throw new BadSkinError(`"${s}" is not a Minecraft username, UUID or skin URL`);
    try {
      const profile = await this.profile(s);
      if (profile === 'missing') return this.fallback(model === 'slim', true, `no Minecraft profile "${s}"`);
      const slim = model === 'auto' ? profile.slim : model === 'slim';
      if (!profile.url) return this.fallback(slim, true);
      return { ...(await this.image(profile.url)), slim, source: 'mojang', volatile: true };
    } catch (e) {
      return this.fallback(model === 'slim', true, `skin lookup for ${s} failed: ${(e as Error).message}`);
    }
  }

  private fallback(slim: boolean, volatile: boolean, warning?: string): SkinResult {
    const d = slim ? this.defaults.slim : this.defaults.classic;
    return { image: d.image, sha1: d.sha1, slim, source: 'default', volatile, warning };
  }

  private checkSkinUrl(url: string): void {
    let parsed: URL;
    try {
      parsed = new URL(url);
    } catch {
      throw new BadSkinError(`invalid skin URL ${url}`);
    }
    if (parsed.protocol !== 'https:') throw new BadSkinError(`skin URL must be https: ${url}`);
    if (!this.skinHosts.has(parsed.hostname)) throw new BadSkinError(`skin host ${parsed.hostname} is not allowed`);
  }

  /** GET with manual redirects; every hop must stay on an allowed host. */
  private async get(url: string, hosts: Set<string>): Promise<Response> {
    let current = url;
    for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
      const res = await this.fetchImpl(current, { redirect: 'manual', signal: AbortSignal.timeout(this.timeoutMs) });
      const location = res.headers.get('location');
      if (res.status >= 300 && res.status < 400 && location) {
        const next = new URL(location, current);
        if (next.protocol !== 'https:' || !hosts.has(next.hostname)) throw new Error(`redirect to ${next.host} is not allowed`);
        current = next.toString();
        continue;
      }
      return res;
    }
    throw new Error('too many redirects');
  }

  private async image(url: string): Promise<Loaded> {
    const cached = this.images.get(url);
    if (cached) return cached;
    const res = await this.get(url, this.skinHosts);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const declared = Number(res.headers.get('content-length'));
    if (declared > this.maxBytes) throw new Error(`skin is larger than ${this.maxBytes} bytes`);
    const bytes = new Uint8Array(await res.arrayBuffer());
    if (bytes.byteLength > this.maxBytes) throw new Error(`skin is larger than ${this.maxBytes} bytes`);
    const loaded = loadSkin(bytes);
    this.images.set(url, loaded);
    return loaded;
  }

  private async mojangJson(url: string): Promise<unknown | undefined> {
    return this.mojang.run(async () => {
      const res = await this.get(url, new Set([...MOJANG_HOSTS, ...this.skinHosts]));
      if (res.status === 204 || res.status === 404) return undefined;
      if (!res.ok) throw new Error(`Mojang API HTTP ${res.status}`);
      return res.json();
    });
  }

  private async profile(nameOrUuid: string): Promise<Profile> {
    const key = nameOrUuid.toLowerCase();
    const cached = this.profiles.get(key);
    if (cached) return cached;
    let uuid = UUID.test(nameOrUuid) ? nameOrUuid.replace(/-/g, '').toLowerCase() : undefined;
    if (!uuid) {
      const byName = (await this.mojangJson(PROFILE_URL + encodeURIComponent(nameOrUuid))) as { id?: string } | undefined;
      if (!byName?.id) {
        this.profiles.set(key, 'missing', { ttl: MISSING_TTL });
        return 'missing';
      }
      uuid = byName.id;
    }
    const session = (await this.mojangJson(SESSION_URL + uuid)) as { properties?: { name: string; value: string }[] } | undefined;
    const textures = session?.properties?.find((p) => p.name === 'textures');
    if (!textures) {
      this.profiles.set(key, 'missing', { ttl: MISSING_TTL });
      return 'missing';
    }
    const decoded = JSON.parse(Buffer.from(textures.value, 'base64').toString('utf8')) as {
      textures?: { SKIN?: { url?: string; metadata?: { model?: string } } };
    };
    const skin = decoded.textures?.SKIN;
    const profile: Profile = { url: skin?.url?.replace(/^http:\/\//, 'https://'), slim: skin?.metadata?.model === 'slim' };
    this.profiles.set(key, profile);
    return profile;
  }
}
```

- [ ] **Step 4: Run tests**

Run: `pnpm --filter @mcr/server test -- skins && pnpm --filter @mcr/server typecheck`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add packages/server/src/skins.ts packages/server/test/skins.test.ts
git commit -m "feat(server): skin resolution — default, Mojang username/UUID, allowlisted URLs"
```

---

### Task 7: `GET /api/player/mesh`

**Files:**
- Modify: `packages/server/src/wire.ts` (add `toPlayerWire`)
- Modify: `packages/server/src/app.ts` (route, options, error mapping)
- Modify: `packages/server/src/main.ts` (SkinResolver wiring)
- Create: `packages/server/test/player-fixture.ts`
- Test: `packages/server/test/player.test.ts`

**Interfaces:**
- Consumes: `renderPlayer`, `PLAYER_SLOTS`, `PlayerSlot`, `SlotItem`, `PlayerMesh`, `parseComponents`, `canonicalKey`, `RenderError` (`@mcr/core`); `PlayerMeshJson` (`@mcr/core/wire`); `SkinResolver`, `BadSkinError`, `SkinResult` (Task 6).
- Produces: `AppOptions.skins?: SkinResolver`; `toPlayerWire(mesh: PlayerMesh, skin: SkinResult): PlayerMeshJson`; route `GET /api/player/mesh` (503 `{ code: 'UNAVAILABLE' }` when `skins` is not configured).

- [ ] **Step 1: Failing tests**

`packages/server/test/player-fixture.ts`:
```ts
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
```

`packages/server/test/player.test.ts`:
```ts
import { describe, it, expect } from 'vitest';
import { buildApp } from '../src/app';
import { PackRegistry } from '../src/registry';
import { SkinResolver } from '../src/skins';
import type { ApiError, PlayerMeshJson } from '@mcr/core/wire';
import { playerPack, png } from './player-fixture';

const UUID = '069a79f444e94726a5befca90e38aaf5';
const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString('base64');
const fakeFetch = (async (input: string | URL) => {
  const url = String(input);
  if (url.endsWith('/minecraft/Notch')) return Response.json({ id: UUID });
  if (url.endsWith(`/profile/${UUID}`)) return Response.json({ properties: [{ name: 'textures', value: b64({ textures: { SKIN: { url: 'https://textures.minecraft.net/texture/n' } } }) }] });
  if (url === 'https://textures.minecraft.net/texture/n') return new Response(png(64, 64, [9, 9, 9]));
  return new Response(null, { status: 404 });
}) as unknown as typeof fetch;

function app(withSkins = true) {
  const pack = playerPack();
  const registry = new PackRegistry(pack);
  const skins = new SkinResolver({
    defaults: { classic: pack.read('assets/minecraft/textures/entity/player/wide/steve.png')!, slim: pack.read('assets/minecraft/textures/entity/player/slim/alex.png')! },
    fetch: fakeFetch,
  });
  return buildApp({ registry, skins: withSkins ? skins : undefined });
}

describe('GET /api/player/mesh', () => {
  it('renders the default skin with armour and a held item', async () => {
    const res = await app().inject('/api/player/mesh?helmet=iron_helmet&mainhand=stick');
    expect(res.statusCode).toBe(200);
    expect(res.headers['cache-control']).toBe('public, max-age=86400');
    const body = res.json<PlayerMeshJson>();
    expect(body.skin).toEqual({ source: 'default', model: 'classic' });
    expect(body.parts.some((p) => p.name.startsWith('helmet:humanoid'))).toBe(true);
    expect(body.held.map((h) => h.slot)).toEqual(['mainhand']);
    expect(Buffer.from(body.atlas.png, 'base64').subarray(1, 4).toString()).toBe('PNG');
    expect(Buffer.from(body.held[0].mesh.atlas.png, 'base64').subarray(1, 4).toString()).toBe('PNG');
  });

  it('username skins are short-cached and change the ETag', async () => {
    const a = app();
    const plain = await a.inject('/api/player/mesh');
    const notch = await a.inject('/api/player/mesh?skin=Notch');
    expect(notch.statusCode).toBe(200);
    expect(notch.headers['cache-control']).toBe('public, max-age=300');
    expect(notch.json<PlayerMeshJson>().skin.source).toBe('mojang');
    expect(notch.headers.etag).not.toBe(plain.headers.etag);
    const again = await a.inject({ url: '/api/player/mesh?skin=Notch', headers: { 'if-none-match': notch.headers.etag as string } });
    expect(again.statusCode).toBe(304);
  });

  it('unknown username falls back with a SKIN_FALLBACK warning', async () => {
    const body = (await app().inject('/api/player/mesh?skin=Nobody')).json<PlayerMeshJson>();
    expect(body.skin.source).toBe('default');
    expect(body.warnings.map((w) => w.code)).toContain('SKIN_FALLBACK');
  });

  it('maps errors: BAD_SKIN, UNKNOWN_ITEM and BAD_COMPONENTS name the problem', async () => {
    const a = app();
    const bad = await a.inject('/api/player/mesh?skin=https://evil.example/s.png');
    expect([bad.statusCode, bad.json<ApiError>().code]).toEqual([400, 'BAD_SKIN']);
    const unknown = await a.inject('/api/player/mesh?boots=nope_boots');
    expect([unknown.statusCode, unknown.json<ApiError>().code]).toEqual([404, 'UNKNOWN_ITEM']);
    expect(unknown.json<ApiError>().message).toMatch(/^boots:/);
    const comps = await a.inject('/api/player/mesh?helmet=iron_helmet&helmet_components=%7Bbroken');
    expect([comps.statusCode, comps.json<ApiError>().code]).toEqual([400, 'BAD_COMPONENTS']);
    expect(comps.json<ApiError>().message).toMatch(/^helmet:/);
  });

  it('a non-wearable item renders without it and warns NOT_EQUIPPABLE', async () => {
    const body = (await app().inject('/api/player/mesh?helmet=stick')).json<PlayerMeshJson>();
    expect(body.warnings.map((w) => w.code)).toEqual(['NOT_EQUIPPABLE']);
  });

  it('503 when skin resolution is not configured', async () => {
    expect((await app(false).inject('/api/player/mesh')).statusCode).toBe(503);
  });
});
```

- [ ] **Step 2: Run — expect failure**

Run: `pnpm --filter @mcr/server test -- player`
Expected: FAIL — `skins` not an `AppOptions` field / route 404.

- [ ] **Step 3: Implement**

`packages/server/src/wire.ts` — add:
```ts
import type { PlayerMesh } from '@mcr/core';
import type { PlayerMeshJson } from '@mcr/core/wire';
import type { SkinResult } from './skins';

const b64 = (bytes: Uint8Array) => Buffer.from(bytes).toString('base64');

export function toPlayerWire(mesh: PlayerMesh, skin: SkinResult): PlayerMeshJson {
  return {
    parts: mesh.parts,
    held: mesh.held.map((h) => ({ ...h, mesh: toWire(h.mesh) })),
    atlas: { ...mesh.atlas, png: b64(mesh.atlas.png) },
    glintTexture: mesh.glintTexture ? b64(mesh.glintTexture) : undefined,
    slim: mesh.slim,
    warnings: mesh.warnings,
    skin: { source: skin.source, model: mesh.slim ? 'slim' : 'classic' },
  };
}
```
(merge the imports with the file's existing ones; keep `toWire` unchanged.)

`packages/server/src/app.ts`:
- Add to the `@mcr/core` import list: `PLAYER_SLOTS, renderPlayer, type PlayerSlot, type SlotItem`.
- Add imports: `import { BadSkinError, type SkinResolver } from './skins';` and change `import { toWire } from './wire';` to `import { toPlayerWire, toWire } from './wire';`.
- Add to `AppOptions`: `skins?: SkinResolver;` and destructure `skins` in `buildApp`'s parameters.
- In `setErrorHandler`, before the `RenderError` branch:
```ts
    if (err instanceof BadSkinError) return reply.status(400).send({ code: 'BAD_SKIN', message: err.message });
```
- Add the route after `/api/item/:id/mesh`:
```ts
  app.get('/api/player/mesh', async (req, reply) => {
    if (!skins) return reply.status(503).send({ code: 'UNAVAILABLE', message: 'player rendering is not configured' });
    const q = req.query as Record<string, unknown>;
    const pack = registry.get(first(q.pack) ?? 'vanilla');
    const modelParam = first(q.model);
    const model = modelParam === 'classic' || modelParam === 'slim' ? modelParam : 'auto';
    const slots: Partial<Record<PlayerSlot, SlotItem>> = {};
    for (const slot of PLAYER_SLOTS) {
      const item = first(q[slot])?.trim();
      if (!item) continue;
      try {
        slots[slot] = { item, components: parseComponents(first(q[`${slot}_components`])) };
      } catch (e) {
        if (e instanceof RenderError) throw new RenderError(e.code, `${slot}: ${e.message}`);
        throw e;
      }
    }
    const skin = await skins.resolve(first(q.skin), model);
    const key = canonicalKey({ kind: 'player', pack: pack.id, hash: pack.hash, skin: skin.sha1, slim: skin.slim, warning: skin.warning ?? null, slots });

    let entry = cache.get(key);
    if (!entry) {
      const mesh = renderPlayer(pack, { skin: { image: skin.image, slim: skin.slim }, slots });
      if (skin.warning) mesh.warnings.unshift({ code: 'SKIN_FALLBACK', message: skin.warning });
      entry = { body: JSON.stringify(toPlayerWire(mesh, skin)), etag: `"${createHash('sha1').update(key).digest('hex').slice(0, 16)}"` };
      cache.set(key, entry);
    }
    const cacheControl = skin.volatile ? 'public, max-age=300' : sources.has(pack.id) ? 'public, no-cache' : 'public, max-age=86400';
    reply.header('etag', entry.etag).header('cache-control', cacheControl);
    if (req.headers['if-none-match'] === entry.etag) return reply.status(304).send();
    return reply.type('application/json').send(entry.body);
  });
```

`packages/server/src/main.ts` — after the registry/packs loop and before `buildApp`, add:
```ts
const vanilla = registry.get('vanilla');
const skins = new SkinResolver({
  defaults: {
    classic: vanilla.read('assets/minecraft/textures/entity/player/wide/steve.png')!,
    slim: vanilla.read('assets/minecraft/textures/entity/player/slim/alex.png')!,
  },
  allowedHosts: (process.env.SKIN_HOSTS ?? '').split(',').map((h) => h.trim()).filter(Boolean),
});
```
add `import { SkinResolver } from './skins';`, and pass `skins` to `buildApp({ registry, sources, skins, viewerDir: … })`.

- [ ] **Step 4: Run tests**

Run: `pnpm --filter @mcr/server test && pnpm --filter @mcr/server typecheck`
Expected: PASS (all server suites).

- [ ] **Step 5: Live check**

Run (background): `PORT=3126 pnpm start`; then
`curl -s "http://127.0.0.1:3126/api/player/mesh?helmet=diamond_helmet&chestplate=elytra&mainhand=diamond_sword" | head -c 200`
Expected: JSON starting `{"parts":[{"name":"head",…`. Stop the server (only the process you started).

- [ ] **Step 6: Commit**

```bash
git add packages/server
git commit -m "feat(server): GET /api/player/mesh with skin resolution and caching"
```

---

### Task 8: Viewer — player object and `ItemView.showPlayer`

**Files:**
- Modify: `packages/viewer/src/scene/item-object.ts` (`quadsToGeometry` origin)
- Create: `packages/viewer/src/scene/player-object.ts`
- Modify: `packages/viewer/src/scene/view.ts` (`showPlayer`, per-mode camera)
- Test: `packages/viewer/test/player-object.test.ts`

**Interfaces:**
- Consumes: `PlayerMeshJson`, `MeshQuad`, `Vec3` (`@mcr/core/wire`, type-only); `buildItemObject`, `addGlints`, `buildItemLights`.
- Produces:
  - `quadsToGeometry(quads, origin: [number, number, number] = [8, 8, 8])` — positions `(p − origin)/16`
  - `buildPlayerObject(mesh: PlayerMeshJson, atlas: THREE.Texture, heldAtlases: THREE.Texture[]): THREE.Group` — root named `player`, positioned with feet at y = −1; children: bone groups `bone:<bone>` at `pivot/16`, each containing `part:<name>` groups (one mesh each, `userData.glint`); held wrappers `held:<slot>` with `matrixAutoUpdate = false` and `matrix` from `held.matrix`, `userData.glint` from the item mesh
  - `ItemView.showPlayer(mesh: PlayerMeshJson, glint: GlintMode): Promise<void>`; `resetView()` frames the player when one is shown

- [ ] **Step 1: Failing tests**

`packages/viewer/test/player-object.test.ts`:
```ts
import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import { buildPlayerObject } from '../src/scene/player-object';
import { quadsToGeometry } from '../src/scene/item-object';
import type { MeshQuad, PlayerMeshJson } from '@mcr/core/wire';

const quad = (z: number): MeshQuad => ({ positions: [0, 32, z, 8, 32, z, 8, 24, z, 0, 24, z], uvs: [0, 0, 1, 0, 1, 1, 0, 1], normal: [0, 0, 1], tint: 0xffffff, shade: true });
const itemMesh = { item: 'minecraft:stick', quads: [quad(8)], atlas: { png: '', width: 1, height: 1 }, glint: true, display: {}, guiLight: 'front', resolvedModels: [], warnings: [] } as PlayerMeshJson['held'][number]['mesh'];

const mesh: PlayerMeshJson = {
  parts: [
    { name: 'head', bone: 'head', pivot: [0, 24, 0], quads: [quad(4)], glint: false },
    { name: 'helmet:humanoid:0:head', bone: 'head', pivot: [0, 24, 0], quads: [quad(5)], glint: true },
    { name: 'arm_r', bone: 'arm_r', pivot: [-5, 22, 0], quads: [quad(2)], glint: false },
  ],
  held: [{ slot: 'mainhand', bone: 'arm_r', matrix: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, -0.375, 0.75, 0.125, 1], mesh: itemMesh }],
  atlas: { png: '', width: 1, height: 1 },
  slim: false,
  warnings: [],
  skin: { source: 'default', model: 'classic' },
};

describe('quadsToGeometry origin', () => {
  it('defaults to item centring and accepts a pivot origin', () => {
    expect(Array.from(quadsToGeometry([quad(8)]).getAttribute('position').array.slice(0, 3))).toEqual([-0.5, 1.5, 0]);
    expect(Array.from(quadsToGeometry([quad(4)], [0, 24, 0]).getAttribute('position').array.slice(0, 3))).toEqual([0, 0.5, 0.25]);
  });
});

describe('buildPlayerObject', () => {
  const root = buildPlayerObject(mesh, new THREE.Texture(), [new THREE.Texture()]);

  it('groups parts under bone groups placed at their pivots', () => {
    expect(root.name).toBe('player');
    expect(root.position.y).toBe(-1);
    const head = root.getObjectByName('bone:head')!;
    expect(head.position.toArray()).toEqual([0, 1.5, 0]);
    expect(head.children.map((c) => c.name)).toEqual(['part:head', 'part:helmet:humanoid:0:head']);
    expect(root.getObjectByName('part:helmet:humanoid:0:head')!.userData.glint).toBe(true);
    expect(root.getObjectByName('bone:arm_r')!.position.toArray()).toEqual([-5 / 16, 22 / 16, 0]);
  });

  it('attaches held items with their matrix', () => {
    const held = root.getObjectByName('held:mainhand')!;
    expect(held.matrixAutoUpdate).toBe(false);
    expect(held.matrix.elements.slice(12, 15)).toEqual([-0.375, 0.75, 0.125]);
    expect(held.userData.glint).toBe(true);
    expect(held.children).toHaveLength(1); // the item object
  });
});
```

- [ ] **Step 2: Run — expect failure**

Run: `pnpm --filter @mcr/viewer test -- player-object`
Expected: FAIL — module not found / origin not supported.

- [ ] **Step 3: Implement**

`packages/viewer/src/scene/item-object.ts` — change `quadsToGeometry`'s signature and position line:
```ts
/** `origin` (pixels) becomes the geometry's 0,0,0; the default centres a 16-px item. Units: blocks. */
export function quadsToGeometry(quads: MeshQuad[], origin: [number, number, number] = [8, 8, 8]): THREE.BufferGeometry {
```
```ts
      positions.set([(q.positions[v * 3] - origin[0]) / 16, (q.positions[v * 3 + 1] - origin[1]) / 16, (q.positions[v * 3 + 2] - origin[2]) / 16], o);
```

`packages/viewer/src/scene/player-object.ts`:
```ts
import * as THREE from 'three';
import type { PlayerMeshJson } from '@mcr/core/wire';
import { buildItemObject, quadsToGeometry } from './item-object';

/**
 * Player parts are absolute (pixels, feet at 0). Each bone becomes a group at its pivot so future poses can
 * rotate it; held items keep their full player-space matrix (block units) on the root.
 */
export function buildPlayerObject(mesh: PlayerMeshJson, atlas: THREE.Texture, heldAtlases: THREE.Texture[]): THREE.Group {
  const root = new THREE.Group();
  root.name = 'player';
  root.position.y = -1; // centre the 2-block-tall player on the origin
  const bones = new Map<string, THREE.Group>();
  for (const part of mesh.parts) {
    let bone = bones.get(part.bone);
    if (!bone) {
      bone = new THREE.Group();
      bone.name = `bone:${part.bone}`;
      bone.position.set(part.pivot[0] / 16, part.pivot[1] / 16, part.pivot[2] / 16);
      bones.set(part.bone, bone);
      root.add(bone);
    }
    const group = new THREE.Group();
    group.name = `part:${part.name}`;
    group.userData.glint = part.glint;
    const material = new THREE.MeshLambertMaterial({ map: atlas, vertexColors: true, alphaTest: 0.1 });
    group.add(new THREE.Mesh(quadsToGeometry(part.quads, part.pivot), material));
    bone.add(group);
  }
  mesh.held.forEach((held, i) => {
    const wrapper = new THREE.Group();
    wrapper.name = `held:${held.slot}`;
    wrapper.matrixAutoUpdate = false;
    wrapper.matrix.fromArray(held.matrix);
    wrapper.userData.glint = held.mesh.glint;
    wrapper.add(buildItemObject(held.mesh, heldAtlases[i]));
    root.add(wrapper);
  });
  return root;
}
```

`packages/viewer/src/scene/view.ts`:
- Add imports: `import type { PlayerMeshJson } from '@mcr/core/wire';` (merge with the existing wire import) and `import { buildPlayerObject } from './player-object';`.
- Add a field: `private mode: 'item' | 'player' = 'item';`
- In `show()`, right after `this.displayRoot.add(item);`, add:
```ts
    if (this.mode === 'player') {
      this.mode = 'item';
      this.resetView();
    }
```
- Add the method:
```ts
  async showPlayer(mesh: PlayerMeshJson, glint: GlintMode): Promise<void> {
    const atlas = await loadTexture(mesh.atlas.png);
    const heldAtlases = await Promise.all(mesh.held.map((h) => loadTexture(h.mesh.atlas.png)));
    const player = buildPlayerObject(mesh, atlas, heldAtlases);
    let glints: { update(seconds: number): void }[] = [];
    if (glint !== 'off' && mesh.glintTexture) {
      const glintTexture = await loadTexture(mesh.glintTexture);
      player.traverse((obj) => {
        if (!obj.name.startsWith('part:') && !obj.name.startsWith('held:')) return;
        if (glint === 'auto' && !obj.userData.glint) return;
        const isHeld = obj.name.startsWith('held:');
        const index = isHeld ? mesh.held.findIndex((h) => `held:${h.slot}` === obj.name) : -1;
        glints = glints.concat(addGlints(isHeld ? obj.children[0] : obj, glintTexture, isHeld ? heldAtlases[index] : atlas));
      });
    }
    this.clearItem();
    this.glints = glints;
    const enteringPlayer = this.mode !== 'player';
    this.mode = 'player';
    if (this.guiLight !== 'side') {
      this.guiLight = 'side';
      this.setOptions({});
    }
    applyDisplay(this.displayRoot, undefined);
    this.displayRoot.add(player);
    if (enteringPlayer) this.resetView();
  }
```
- Replace `resetView()`:
```ts
  resetView(): void {
    if (this.mode === 'player') this.camera.position.set(2.6, 0.5, 4.2);
    else this.camera.position.set(0, 0, 3.2);
    this.controls.target.set(0, 0, 0);
    this.controls.update();
  }
```

- [ ] **Step 4: Run tests**

Run: `pnpm --filter @mcr/viewer test && pnpm --filter @mcr/viewer typecheck`
Expected: PASS (existing item-object tests still pass — default origin is unchanged behaviour).

- [ ] **Step 5: Commit**

```bash
git add packages/viewer
git commit -m "feat(viewer): player object (bones, parts, held items) and ItemView.showPlayer"
```

---

### Task 9: Embed `view=player`, playground Player view, docs page

**Files:**
- Modify: `packages/viewer/src/embed/params.ts`, `packages/viewer/src/embed/protocol.ts`, `packages/viewer/src/embed/main.ts`
- Modify: `packages/viewer/api/index.html`, `packages/viewer/src/api/main.ts`
- Modify: `packages/viewer/vite.config.ts` (proxy `/api/player`)
- Test: `packages/viewer/test/params.test.ts`

**Interfaces:**
- Consumes: `ItemView.showPlayer` (Task 8); `PlayerMeshJson`.
- Produces: `EmbedParams.view: 'item' | 'player'`, `.skin: string`, `.model: 'auto'|'classic'|'slim'`, `.slots: Record<PlayerSlot, { item: string; components: string }>` (empty strings when unset); `PLAYER_SLOTS` (viewer copy: `['helmet','chestplate','leggings','boots','mainhand','offhand']`); `playerMeshUrl(p): string`.

- [ ] **Step 1: Failing tests** — in `packages/viewer/test/params.test.ts`, first update the existing `'applies defaults'` expectation (it uses `toEqual` on the whole object) by adding these fields to the expected object:
```ts
      view: 'item', skin: '', model: 'auto',
      slots: {
        helmet: { item: '', components: '' }, chestplate: { item: '', components: '' }, leggings: { item: '', components: '' },
        boots: { item: '', components: '' }, mainhand: { item: '', components: '' }, offhand: { item: '', components: '' },
      },
```
Then append:
```ts
import { playerMeshUrl } from '../src/embed/params';

describe('player params', () => {
  it('parses view=player with skin, model, slots and slot components', () => {
    const p = parseEmbedParams('?view=player&skin=Notch&model=slim&helmet=nexo:forest_helmet&chestplate=elytra&chestplate_components=%7Btrim%3A1%7D&mainhand=diamond_sword');
    expect(p.view).toBe('player');
    expect(p.skin).toBe('Notch');
    expect(p.model).toBe('slim');
    expect(p.slots.helmet).toEqual({ item: 'nexo:forest_helmet', components: '' });
    expect(p.slots.chestplate).toEqual({ item: 'elytra', components: '{trim:1}' });
    expect(p.slots.boots).toEqual({ item: '', components: '' });
  });

  it('defaults: item view, auto model; invalid values fall back', () => {
    const p = parseEmbedParams('?view=nope&model=giant');
    expect([p.view, p.model, p.skin]).toEqual(['item', 'auto', '']);
  });

  it('playerMeshUrl includes only set fields', () => {
    const p = parseEmbedParams('?view=player&pack=nexo&skin=Notch&helmet=nexo:forest_helmet&helmet_components=%7B%7D');
    expect(playerMeshUrl(p)).toBe('/api/player/mesh?pack=nexo&model=auto&skin=Notch&helmet=nexo%3Aforest_helmet&helmet_components=%7B%7D');
  });

  it('mcr:set updates player fields', () => {
    const p = applySet(parseEmbedParams('?view=player'), { type: 'mcr:set', boots: 'iron_boots', skin: 'jeb_' });
    expect(p.slots.boots.item).toBe('iron_boots');
    expect(p.skin).toBe('jeb_');
  });
});
```

- [ ] **Step 2: Run — expect failure**

Run: `pnpm --filter @mcr/viewer test -- params`
Expected: FAIL — `playerMeshUrl` not exported; `view` undefined.

- [ ] **Step 3: Implement params/protocol**

`packages/viewer/src/embed/params.ts`:
- Add near the top:
```ts
export const PLAYER_SLOTS = ['helmet', 'chestplate', 'leggings', 'boots', 'mainhand', 'offhand'] as const;
export type PlayerSlot = (typeof PLAYER_SLOTS)[number];
```
- Add to `EmbedParams`:
```ts
  view: 'item' | 'player';
  skin: string;
  model: 'auto' | 'classic' | 'slim';
  slots: Record<PlayerSlot, { item: string; components: string }>;
```
- Extend `SetMessage` with:
```ts
  view?: string; skin?: string; model?: string;
  helmet?: string; chestplate?: string; leggings?: string; boots?: string; mainhand?: string; offhand?: string;
  helmet_components?: string; chestplate_components?: string; leggings_components?: string;
  boots_components?: string; mainhand_components?: string; offhand_components?: string;
```
- In `fromRecord`'s returned object add:
```ts
    view: oneOf(get('view'), ['item', 'player'] as const, base?.view ?? 'item'),
    skin: get('skin') ?? base?.skin ?? '',
    model: oneOf(get('model'), ['auto', 'classic', 'slim'] as const, base?.model ?? 'auto'),
    slots: Object.fromEntries(
      PLAYER_SLOTS.map((s) => [s, {
        item: get(s) ?? base?.slots[s].item ?? '',
        components: get(`${s}_components`) ?? base?.slots[s].components ?? '',
      }]),
    ) as EmbedParams['slots'],
```
- Add:
```ts
export function playerMeshUrl(p: EmbedParams): string {
  const q = new URLSearchParams({ pack: p.pack, model: p.model });
  if (p.skin) q.set('skin', p.skin);
  for (const s of PLAYER_SLOTS) {
    if (!p.slots[s].item) continue;
    q.set(s, p.slots[s].item);
    if (p.slots[s].components) q.set(`${s}_components`, p.slots[s].components);
  }
  return `/api/player/mesh?${q}`;
}
```

- [ ] **Step 4: Implement the embed branch**

`packages/viewer/src/embed/main.ts`:
- Import `PlayerMeshJson` (type) and `playerMeshUrl`, `PLAYER_SLOTS`.
- Replace the body of `load()` between `errorBox.style.display = 'none';` and the `catch` with:
```ts
  if (p.view === 'item' && !p.item) return showError('UNKNOWN_ITEM', 'missing ?item= parameter');
  try {
    const res = await fetch(p.view === 'player' ? playerMeshUrl(p) : meshUrl(p));
    if (stale()) return;
    if (!res.ok) {
      const err = (await res.json().catch(() => ({ code: 'INTERNAL', message: res.statusText }))) as ApiError;
      if (stale()) return;
      return showError(err.code, err.message);
    }
    if (p.view === 'player') {
      const mesh = (await res.json()) as PlayerMeshJson;
      if (stale()) return;
      await view.showPlayer(mesh, p.glint);
      if (stale()) return;
      post({ type: 'mcr:loaded', item: 'player', resolvedModels: mesh.held.flatMap((h) => h.mesh.resolvedModels), warnings: mesh.warnings });
      return;
    }
    const mesh = (await res.json()) as ItemMeshJson;
    if (stale()) return;
    await view.show(mesh, p.display, p.glint);
    if (stale()) return;
    post({ type: 'mcr:loaded', item: mesh.item, resolvedModels: mesh.resolvedModels, warnings: mesh.warnings });
```
- In the `mcr:set` handler, replace the `reload` computation with:
```ts
      const keys = ['item', 'components', 'pack', 'display', 'glint', 'use', 'view', 'skin', 'model'] as const;
      const reload = keys.some((k) => next[k] !== params[k]) || JSON.stringify(next.slots) !== JSON.stringify(params.slots);
```
- In `setupUi()`, hide the display picker in player view: `displaySelect.hidden = params.view === 'player';`

`packages/viewer/vite.config.ts` — add `'/api/player': 'http://127.0.0.1:3000'` to the proxy map.

- [ ] **Step 5: Playground + docs**

`packages/viewer/api/index.html`:
- In `<form id="controls">`, before the Pack label, add:
```html
          <label>View <select name="view" id="view"><option value="item">Item</option><option value="player">Player</option></select></label>
```
- Wrap the existing Item / Components / Display / Use-free item fields in `<div id="item-fields" class="fields">…</div>` and add after it:
```html
          <div id="player-fields" class="fields" hidden>
            <label>Skin <input name="skin" placeholder="username, UUID or https://textures.minecraft.net/…" /></label>
            <label>Model <select name="model"><option>auto</option><option>classic</option><option>slim</option></select></label>
            <label>Helmet <input name="helmet" list="items" autocomplete="off" /></label>
            <label>Chestplate / elytra <input name="chestplate" list="items" autocomplete="off" /></label>
            <label>Leggings <input name="leggings" list="items" autocomplete="off" /></label>
            <label>Boots <input name="boots" list="items" autocomplete="off" /></label>
            <label>Main hand <input name="mainhand" list="items" autocomplete="off" /></label>
            <label>Off hand <input name="offhand" list="items" autocomplete="off" /></label>
            <details>
              <summary>Per-slot components</summary>
              <label>Helmet <input name="helmet_components" placeholder="{trim:{material:gold,pattern:sentry}}" /></label>
              <label>Chestplate <input name="chestplate_components" /></label>
              <label>Leggings <input name="leggings_components" /></label>
              <label>Boots <input name="boots_components" placeholder="{dyed_color:16711680}" /></label>
              <label>Main hand <input name="mainhand_components" placeholder="{enchantments:{sharpness:5}}" /></label>
              <label>Off hand <input name="offhand_components" /></label>
            </details>
          </div>
```
- Add a docs section after `#parameters`:
```html
    <section id="player">
      <h2>Player view</h2>
      <p><code>/embed/?view=player</code> shows a player wearing armour and holding items. Same messages as the item view; <code>mcr:set</code> accepts these fields too.</p>
      <table>
        <thead><tr><th>Param</th><th>Values</th><th>Default</th></tr></thead>
        <tbody>
          <tr><td><code>skin</code></td><td>Minecraft username, UUID, or a skin URL on an allowed host (<code>textures.minecraft.net</code> by default)</td><td>Steve / Alex</td></tr>
          <tr><td><code>model</code></td><td><code>auto</code> (from the profile), <code>classic</code>, <code>slim</code></td><td><code>auto</code></td></tr>
          <tr><td><code>helmet</code>, <code>chestplate</code>, <code>leggings</code>, <code>boots</code></td><td>Item ids; <code>elytra</code> goes in <code>chestplate</code>. Custom packs: <code>&lt;ns&gt;:&lt;name&gt;_chestplate</code> wears equipment <code>&lt;ns&gt;:&lt;name&gt;</code>; or pass <code>equippable</code> in the slot's components</td><td>none</td></tr>
          <tr><td><code>mainhand</code>, <code>offhand</code></td><td>Item ids</td><td>none</td></tr>
          <tr><td><code>&lt;slot&gt;_components</code></td><td>SNBT or JSON per slot: trims, <code>dyed_color</code>, <code>enchantments</code>, <code>equippable</code></td><td>none</td></tr>
        </tbody>
      </table>
      <p>Raw mesh: <code>GET /api/player/mesh</code> with the same params. Warnings: <code>NOT_EQUIPPABLE</code>, <code>SKIN_FALLBACK</code>, <code>MISSING_TEXTURE</code>. Errors: <code>BAD_SKIN</code> (disallowed skin URL), <code>UNKNOWN_ITEM</code>/<code>BAD_COMPONENTS</code> (message names the slot).</p>
    </section>
```

`packages/viewer/src/api/main.ts`:
- After the existing element lookups add:
```ts
const viewSelect = document.getElementById('view') as HTMLSelectElement;
const itemFields = document.getElementById('item-fields') as HTMLDivElement;
const playerFields = document.getElementById('player-fields') as HTMLDivElement;
const PLAYER_KEYS = ['skin', 'model', 'helmet', 'chestplate', 'leggings', 'boots', 'mainhand', 'offhand',
  'helmet_components', 'chestplate_components', 'leggings_components', 'boots_components', 'mainhand_components', 'offhand_components'];

function syncViewFields(): void {
  const player = viewSelect.value === 'player';
  itemFields.hidden = player;
  playerFields.hidden = !player;
}
viewSelect.addEventListener('change', syncViewFields);
```
- In `embedUrl()`, after the pack handling, replace the item-field loop with:
```ts
  if (data.get('view') === 'player') {
    q.set('view', 'player');
    for (const key of PLAYER_KEYS) {
      const value = String(data.get(key) ?? '').trim();
      if (value && !(key === 'model' && value === 'auto')) q.set(key, value);
    }
    for (const key of ['bg', 'glint', 'auto_rotate']) {
      const value = String(data.get(key) ?? '').trim();
      if (value) q.set(key, value);
    }
  } else {
    for (const key of ['item', 'components', 'display', 'bg', 'glint', 'auto_rotate']) {
      const value = String(data.get(key) ?? '').trim();
      if (value) q.set(key, value);
    }
  }
```
- At the start of `init()`, call `syncViewFields();`.

`packages/viewer/src/api/style.css` — add:
```css
.fields { display: grid; gap: 10px; }
.fields[hidden] { display: none; }
details summary { cursor: pointer; font-size: 13px; color: var(--muted); }
details label { margin-top: 8px; }
```

- [ ] **Step 6: Run tests + build**

Run: `pnpm --filter @mcr/viewer test && pnpm --filter @mcr/viewer typecheck && pnpm build`
Expected: PASS; build succeeds.

- [ ] **Step 7: Commit**

```bash
git add packages/viewer
git commit -m "feat(viewer): view=player embed, Player playground view, player docs"
```

---

### Task 10: End-to-end player screenshots and README

**Files:**
- Modify: `e2e/embed.spec.ts`
- Modify: `README.md`

**Interfaces:**
- Consumes: the running server (`pnpm build && pnpm start` via Playwright `webServer`) and `/embed/?view=player`.

- [ ] **Step 1: Add the e2e tests** — append to `e2e/embed.spec.ts`:
```ts
async function playerShot(page: import('@playwright/test').Page, baseURL: string | undefined, query: string) {
  await page.setContent(`
    <script>window.msgs = []; addEventListener('message', (e) => msgs.push(e.data));</script>
    <iframe id="f" width="320" height="320" src="${baseURL}/embed/?view=player&auto_rotate=0&${query}"></iframe>
  `);
  await page.waitForFunction(() => (window as any).msgs.some((m: any) => m.type === 'mcr:loaded' || m.type === 'mcr:error'), null, { timeout: 30_000 });
  const loaded = await page.evaluate(() => (window as any).msgs.find((m: any) => m.type === 'mcr:loaded' || m.type === 'mcr:error'));
  await page.evaluate(() => (document.getElementById('f') as HTMLIFrameElement).contentWindow!.postMessage({ type: 'mcr:screenshot', id: 'p', size: 256 }, '*'));
  await page.waitForFunction(() => (window as any).msgs.some((m: any) => m.type === 'mcr:screenshot'));
  const stats = await page.evaluate(async () => {
    const { dataUrl } = (window as any).msgs.find((m: any) => m.type === 'mcr:screenshot');
    const img = new Image();
    img.src = dataUrl;
    await img.decode();
    const c = document.createElement('canvas');
    c.width = img.width;
    c.height = img.height;
    const ctx = c.getContext('2d')!;
    ctx.drawImage(img, 0, 0);
    const d = ctx.getImageData(0, 0, img.width, img.height).data;
    let opaque = 0, cyan = 0, magenta = 0;
    for (let i = 0; i < d.length; i += 4) {
      if (d[i + 3] === 0) continue;
      opaque++;
      if (d[i + 2] > d[i] + 40 && d[i + 1] > d[i] + 40) cyan++;
      if (d[i] > 200 && d[i + 2] > 200 && d[i + 1] < 60) magenta++;
    }
    return { opaque, cyan, magenta, dataUrl };
  });
  return { loaded, ...stats };
}

test('player view renders default skin in diamond armour holding a sword', async ({ page, baseURL }) => {
  const r = await playerShot(page, baseURL, 'helmet=diamond_helmet&chestplate=diamond_chestplate&leggings=diamond_leggings&boots=diamond_boots&mainhand=diamond_sword');
  expect(r.loaded.type).toBe('mcr:loaded');
  expect(r.loaded.warnings).toEqual([]);
  expect(r.opaque).toBeGreaterThan(3000);
  expect(r.cyan).toBeGreaterThan(500);
  expect(r.magenta).toBeLessThan(10);
});

test('player view wears a URL-backed Nexo armour set when the nexo pack is registered', async ({ page, baseURL, request }) => {
  const { packs } = await (await request.get(`${baseURL}/api/packs`)).json();
  test.skip(!packs.includes('nexo'), 'nexo pack not registered/reachable');
  const r = await playerShot(page, baseURL, 'pack=nexo&helmet=nexo:forest_helmet&chestplate=nexo:forest_chestplate&leggings=nexo:forest_leggings&boots=nexo:forest_boots&mainhand=nexo:forest_sword');
  expect(r.loaded.warnings).toEqual([]);
  expect(r.opaque).toBeGreaterThan(3000);
  expect(r.magenta).toBeLessThan(10);
});
```

- [ ] **Step 2: Run e2e**

Run: `pnpm e2e`
Expected: all tests pass (the Nexo test may be skipped if `127.0.0.1:8082` is unreachable). Save one screenshot of each player test for the controller to look at: temporarily write `r.dataUrl` to `test-results/player-*.png` while debugging, then remove that code before committing.

- [ ] **Step 3: README** — add after the "Resource packs" section of `README.md`:
````markdown
## Player view (worn armour)

```html
<iframe src="https://YOUR-HOST/embed/?view=player&skin=Notch&helmet=diamond_helmet&chestplate=elytra&mainhand=diamond_sword" width="320" height="320" style="border:0"></iframe>
```

- `skin`: username, UUID or a skin URL on an allowed host (`textures.minecraft.net`; add hosts with `SKIN_HOSTS=host1,host2`). Falls back to Steve/Alex with a `SKIN_FALLBACK` warning.
- Slots: `helmet`, `chestplate` (incl. elytra), `leggings`, `boots`, `mainhand`, `offhand`; per-slot `<slot>_components` (trims, dye, enchantments, `equippable`).
- Custom packs: `<ns>:<name>_<slot>` wears equipment asset `<ns>:<name>` (Nexo's convention), or pass `equippable:{slot:"chest",asset_id:"<ns>:<id>"}`.
- Raw mesh: `GET /api/player/mesh` with the same params.
- Not yet: poses, capes, animal armour.
````

- [ ] **Step 4: Full verification**

Run: `pnpm typecheck && pnpm test && pnpm e2e`
Expected: all green.

- [ ] **Step 5: Commit**

```bash
git add e2e/embed.spec.ts README.md
git commit -m "test(e2e): player view screenshots; docs: player view"
```
