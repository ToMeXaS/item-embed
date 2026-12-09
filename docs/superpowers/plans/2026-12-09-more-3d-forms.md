# More 3D Forms Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** `form=3d` renders vehicles, other entities, placed blocks and Nexo furniture, not only armour.

**Architecture:**
- **Data:** two kinds of game data are extracted once per Minecraft version, by running the game's code:
  - entity geometry, added to the existing `entity-models.json`;
  - block and painting data, in a new `block-data.json`.
- **Core:** core picks a 3D source per item (armour → furniture → entity → block). Each source builds quads in
  block units, then one shared step fits them into one block (0–16) and turns them into an `ItemMesh` with
  block-like display transforms.
- **Plugin:** the plugin adds a `placed` entry to manifest items whose Nexo furniture places a different model.

**Tech Stack:**
- TypeScript (pnpm monorepo, vitest);
- Java 25 extraction against the unobfuscated 26.3 client (`scripts/*.mjs`);
- Kotlin plugin (Gradle);
- Playwright end-to-end tests.

**Spec:** `docs/superpowers/specs/2026-12-09-more-3d-forms-design.md`

## Global Constraints

- **Target version:** Minecraft 26.3 (`minecraft-version.json`); extraction runs the unobfuscated client in
  `.cache/mc-client-26.3/client.jar`.
- **Default view:** `form` defaults to `2d`; existing URLs and meshes stay byte-identical.
- **Items without a 3D form:** `form=3d` on them keeps the `NO_3D_FORM` warning, never an error.
- **Source order:** armour → furniture (`placed`) → entity table → placed block.
- **Fit:** centre the bounding box at (8, 8, 8); shrink, never grow, so the largest side ≤ 16.
- **Display transforms:**
  - `FORM3D_DISPLAY`: gui rotation [30, 225, 0] scale 0.625; ground scale 0.25; fixed scale 0.5; head
    rotation [0, 180, 0] scale 1.
  - Armour keeps `ARMOUR_DISPLAY`.
- **Minecart contents:**
  - placement: S(0.75) · T(−0.5, (offset − 8)/16, 0.5) · RY(90°);
  - offset: chest 8, hopper 1, others 6;
  - the cart model is drawn under S(−1, −1, 1).
- **Boat placement:** T(0, 0.375, 0) · RY(180°) · S(−1, −1, 1) · RY(90°) (`AbstractBoatRenderer.submit`).
- **Paintings:** variant from `painting/variant`, default `minecraft:kebab`; back and edges `painting/back`;
  1 px deep.
- **Manifest `placed`:** `{ components: string, display?: DisplayContext (default 'fixed'), scale?: Vec3,
  translation?: Vec3 }`; finite numbers with |v| ≤ 16; a bad entry is a `BAD_MANIFEST`.
- **Tests:**
  - core `pnpm --filter @mcr/core test`;
  - server `pnpm --filter @mcr/server test`;
  - viewer `pnpm --filter @mcr/viewer test`;
  - end to end `pnpm exec playwright test`;
  - plugin `cd plugins/itemembed && ./gradlew test`.
- **Commits:** end with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.

---

### Task 1: Keep blockstates in packs and vanilla

**Files:**
- Modify: `packages/core/src/node.ts:25` (`RENDER_PATH`)
- Modify: `packages/core/src/ids.ts:11` (`assetPath` kind)
- Modify: `scripts/fetch-vanilla.ts:11` (`KEEP`)
- Test: `packages/core/test/pack.test.ts`

**Interfaces:**
- Produces: `assetPath(id, 'blockstates', '.json')` → `assets/<ns>/blockstates/<path>.json`. Packs loaded from
  zips or folders, and the vanilla cache, include `blockstates/`.

- [ ] **Step 1: Failing test** (append to `packages/core/test/pack.test.ts`)

```ts
import { zipSync, strToU8 } from 'fflate';
import { loadPackFromZip } from '../src/node';
import { assetPath } from '../src/ids';

describe('blockstates', () => {
  it('are kept when loading a pack zip, and assetPath finds them', () => {
    const zip = zipSync({ 'assets/minecraft/blockstates/oak_door.json': strToU8('{"variants":{}}'), 'assets/minecraft/sounds.json': strToU8('{}') });
    const pack = loadPackFromZip('t', zip);
    expect(pack.read(assetPath('oak_door', 'blockstates', '.json'))).toBeDefined();
    expect(pack.read('assets/minecraft/sounds.json')).toBeUndefined();
  });
});
```

- [ ] **Step 2: Run it.** `pnpm --filter @mcr/core exec vitest run test/pack.test.ts`. Expected: FAIL, because
  the blockstates entry is dropped and TypeScript rejects the `'blockstates'` kind.
- [ ] **Step 3: Implement.**
  - In `node.ts`:
    `const RENDER_PATH = /^(pack\.mcmeta|assets\/[a-z0-9_.-]+\/(items|models|textures|equipment|blockstates)\/.+)$/;`
  - In `ids.ts`, change the kind union to `'items' | 'models' | 'textures' | 'equipment' | 'blockstates'`.
  - In `scripts/fetch-vanilla.ts`:
    `const KEEP = /^assets\/minecraft\/(items|models|textures|equipment|blockstates)\/.+[^/]$/;`
- [ ] **Step 4: Re-fetch vanilla and run the tests.**
  - Run `pnpm fetch-vanilla` (it re-extracts `.cache/vanilla-26.3`).
  - Check that `ls .cache/vanilla-26.3/assets/minecraft/blockstates | wc -l` is over 1000.
  - Run `pnpm --filter @mcr/core test`. Expected: all pass.
- [ ] **Step 5: Commit** with `git add -A packages/core scripts/fetch-vanilla.ts` and the message
  `feat(core): keep blockstates in packs and the vanilla cache`.

### Task 2: Block data extraction

**Files:**
- Create: `scripts/block-data/BlockData.java`
- Create: `scripts/block-data.mjs`
- Create: `packages/core/src/block-data.json` (generated)
- Create: `packages/core/src/block-data.ts`
- Modify: `package.json` (script `"block-data": "node scripts/block-data.mjs"`)
- Test: `packages/core/test/block-data.test.ts`

**Interfaces:**
- Produces, from `block-data.ts`:

```ts
export interface BlockItemData { block: string; state: Record<string, string>; tall: boolean }
export function blockItem(itemId: string): BlockItemData | undefined;   // vanilla ids, namespace optional
export function paintingSize(variant: string): [number, number] | undefined; // in blocks
```

- [ ] **Step 1: Write `BlockData.java`** (package `mcrdump`; same loading as `CreativeOrder.java`)

```java
package mcrdump;

import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import net.minecraft.SharedConstants;
import net.minecraft.commands.Commands;
import net.minecraft.core.LayeredRegistryAccess;
import net.minecraft.core.registries.BuiltInRegistries;
import net.minecraft.core.registries.Registries;
import net.minecraft.server.Bootstrap;
import net.minecraft.server.RegistryLayer;
import net.minecraft.server.ReloadableServerResources;
import net.minecraft.server.WorldLoader;
import net.minecraft.server.packs.repository.ServerPacksSource;
import net.minecraft.server.permissions.PermissionSet;
import net.minecraft.world.item.BlockItem;
import net.minecraft.world.item.Item;
import net.minecraft.world.level.WorldDataConfiguration;
import net.minecraft.world.level.block.state.BlockState;
import net.minecraft.world.level.block.state.properties.BlockStateProperties;
import net.minecraft.world.level.block.state.properties.Property;

/** Writes (to args[0]) every BlockItem's block, default state and tallness, and every painting variant's size. */
public final class BlockData {
  private record Loaded(ReloadableServerResources resources, LayeredRegistryAccess<RegistryLayer> registries) {}

  public static void main(String[] args) throws Exception {
    SharedConstants.tryDetectVersion();
    Bootstrap.bootStrap();
    WorldLoader.InitConfig init = new WorldLoader.InitConfig(
        new WorldLoader.PackConfig(ServerPacksSource.createVanillaTrustedRepository(), WorldDataConfiguration.DEFAULT, false, true),
        Commands.CommandSelection.DEDICATED, PermissionSet.ALL_PERMISSIONS);
    Loaded loaded = WorldLoader.<Void, Loaded>load(init,
        context -> new WorldLoader.DataLoadOutput<>(null, context.datapackDimensions()),
        (rm, resources, registries, cookie) -> new Loaded(resources, registries), Runnable::run, Runnable::run).get();

    StringBuilder json = new StringBuilder("{\"items\":{");
    boolean first = true;
    for (Item item : BuiltInRegistries.ITEM) {
      if (!(item instanceof BlockItem bi)) continue;
      BlockState state = bi.getBlock().defaultBlockState();
      json.append(first ? "" : ",").append('"').append(BuiltInRegistries.ITEM.getKey(item)).append("\":{\"block\":\"")
          .append(BuiltInRegistries.BLOCK.getKey(bi.getBlock())).append("\",\"state\":{");
      boolean firstProp = true;
      for (Property<?> p : state.getProperties()) {
        json.append(firstProp ? "" : ",").append('"').append(p.getName()).append("\":\"").append(name(state, p)).append('"');
        firstProp = false;
      }
      json.append("},\"tall\":").append(state.hasProperty(BlockStateProperties.DOUBLE_BLOCK_HALF)).append('}');
      first = false;
    }
    json.append("},\"paintings\":{");
    first = true;
    var paintings = loaded.registries().compositeAccess().lookupOrThrow(Registries.PAINTING_VARIANT);
    for (var entry : paintings.listElements().toList()) {
      json.append(first ? "" : ",").append('"').append(entry.key().identifier()).append("\":[")
          .append(entry.value().width()).append(',').append(entry.value().height()).append(']');
      first = false;
    }
    Files.writeString(Path.of(args[0]), json.append("}}"), StandardCharsets.UTF_8);
    System.exit(0);
  }

  private static <T extends Comparable<T>> String name(BlockState s, Property<T> p) { return p.getName(s.getValue(p)); }
}
```

- [ ] **Step 2: Write `scripts/block-data.mjs`.** It follows `runCreativeTabs` in `scripts/creative-order.mjs`:
  compile against the jar plus its libraries, run with `cwd` set to the work dir, read the output file.

```js
// Regenerates packages/core/src/block-data.json: which block each item places (default state, tall or not) and
// painting sizes, by running Minecraft 26.x's own code. Needs a JDK. Usage: pnpm block-data
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fetchClient, jdkTool, ROOT } from './mc-client.mjs';

const VERSION = JSON.parse(readFileSync(new URL('../minecraft-version.json', import.meta.url), 'utf8')).minecraft;
const OUT = join(ROOT, 'packages', 'core', 'src', 'block-data.json');

async function main() {
  const { dir, jar, libs, mappings } = await fetchClient(VERSION, { libraries: true });
  if (mappings) throw new Error('block-data needs an unobfuscated client (26.1+)');
  const work = join(dir, 'block-data');
  mkdirSync(work, { recursive: true });
  const sep = process.platform === 'win32' ? ';' : ':';
  const classpath = [jar, ...libs].join(sep);
  execFileSync(jdkTool('javac'), ['-cp', classpath, '-d', join(work, 'classes'), join(ROOT, 'scripts', 'block-data', 'BlockData.java')], { stdio: 'inherit' });
  const out = join(work, 'block-data.json');
  execFileSync(jdkTool('java'), ['-cp', [join(work, 'classes'), classpath].join(sep), 'mcrdump.BlockData', out], { cwd: work, stdio: 'ignore' });
  const data = JSON.parse(readFileSync(out, 'utf8'));
  if (Object.keys(data.items).length < 800) throw new Error('too few block items; the extraction needs updating');
  writeFileSync(OUT, `${JSON.stringify({ version: VERSION, ...data })}\n`);
  console.log(`wrote ${Object.keys(data.items).length} block items, ${Object.keys(data.paintings).length} paintings to ${OUT}`);
}
main().catch((e) => { console.error(e); process.exit(1); });
```

- [ ] **Step 3: Run it.** `pnpm block-data`.
  - Expected: "wrote ~1100 block items, ~50 paintings".
  - If javac reports a renamed 26.3 API (for example `entry.key().identifier()`), fix the call against
    `javap -cp .cache/mc-client-26.3/client.jar <class>` and re-run.
- [ ] **Step 4: Failing test** `packages/core/test/block-data.test.ts`

```ts
import { describe, it, expect } from 'vitest';
import { blockItem, paintingSize } from '../src/block-data';

describe('block data', () => {
  it('maps items to the block they place, with its default state', () => {
    expect(blockItem('oak_door')).toEqual({ block: 'minecraft:oak_door', state: expect.objectContaining({ half: 'lower', open: 'false' }), tall: true });
    expect(blockItem('minecraft:oak_sign')?.block).toBe('minecraft:oak_sign');
    expect(blockItem('cauldron')?.tall).toBe(false);
    expect(blockItem('diamond_sword')).toBeUndefined();
  });
  it('knows painting sizes in blocks', () => {
    expect(paintingSize('kebab')).toEqual([1, 1]);
    expect(paintingSize('minecraft:wanderer')).toEqual([1, 2]);
    expect(paintingSize('nope')).toBeUndefined();
  });
});
```

- [ ] **Step 5: Implement `packages/core/src/block-data.ts`**

```ts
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
```

- [ ] **Step 6: Run the test** with `pnpm --filter @mcr/core exec vitest run test/block-data.test.ts`.
  Expected: PASS.
- [ ] **Step 7: Commit** with `git add scripts/block-data scripts/block-data.mjs package.json packages/core` and the
  message `feat: extract block items, default states and painting sizes from the game`.

### Task 3: Extract the vehicle and entity models

**Files:**
- Modify: `scripts/entity-models.mjs` (`MODELS`)
- Regenerate: `packages/core/src/entity-models.json`
- Test: `packages/core/test/special.test.ts` (append)

**Interfaces:**
- Produces: entity models named `boat`, `chest_boat`, `raft`, `chest_raft`, `minecart`, `armor_stand` and
  `end_crystal` in `entity-models.json`.

- [ ] **Step 1: Failing test** (append to `special.test.ts`)

```ts
import ENTITY_MODELS from '../src/entity-models.json';
it('has the vehicle and entity models 3D forms need', () => {
  const names = Object.keys((ENTITY_MODELS as { models: object }).models);
  for (const n of ['boat', 'chest_boat', 'raft', 'chest_raft', 'minecart', 'armor_stand', 'end_crystal']) expect(names).toContain(n);
});
```

- [ ] **Step 2: Run it.** Expected: FAIL, because the names are missing.
- [ ] **Step 3: Add to `MODELS`** in `scripts/entity-models.mjs`. The factory names are the ones verified in the
  26.3 jar.

```js
  boat: [`${P}.object.boat.BoatModel`, 'createBoatModel'],
  chest_boat: [`${P}.object.boat.BoatModel`, 'createChestBoatModel'],
  raft: [`${P}.object.boat.RaftModel`, 'createRaftModel'],
  chest_raft: [`${P}.object.boat.RaftModel`, 'createChestRaftModel'],
  minecart: [`${P}.object.cart.MinecartModel`, 'createBodyLayer'],
  armor_stand: [`${P}.object.armorstand.ArmorStandModel`, 'createBodyLayer'],
  end_crystal: [`${P}.object.crystal.EndCrystalModel`, 'createBodyLayer'],
```

- [ ] **Step 4: Regenerate and test.** Run `pnpm entity-models`, then `pnpm --filter @mcr/core test`. Expected:
  every model is written and all tests pass.
- [ ] **Step 5: Commit** with the message `feat(core): extract boat, raft, minecart, armor stand and end crystal
  models`.

### Task 4: Split item solids out of `renderItem`; add the shared 3D fit and mesh step

This is a refactor with no behaviour change. Furniture and minecart contents need an item's solids without a
finished mesh, and every 3D kind needs the armour fit.

**Files:**
- Modify: `packages/core/src/render.ts`
- Create: `packages/core/src/form3d-mesh.ts`
- Modify: `packages/core/src/form3d.ts` (armour uses `fitToBlock`)
- Test: `packages/core/test/form3d-mesh.test.ts`

**Interfaces:**
- Produces, in `render.ts`:

```ts
export interface ItemSolids {
  solids: Quad[][]; images: Map<string, RGBAImage>; warnings: Warning[];
  display: Partial<Record<DisplayContext, Transform>>; guiLight: 'front' | 'side'; resolvedModels: string[];
}
/** The item's geometry before atlas and mesh: what renderItem draws for `form: '2d'`. */
export function itemSolids(pack: Pack, itemId: string, ctx: { components: Components; display: DisplayContext; use: number }): ItemSolids;
export function transformQuads(quads: Quad[], m: Mat4): Quad[];   // now exported
```

- Produces, in `form3d-mesh.ts`:

```ts
export const FORM3D_DISPLAY: Partial<Record<DisplayContext, Transform>>;
/** Centre at (8,8,8) and shrink (never grow) so the largest side is ≤ 16. */
export function fitToBlock(quads: Quad[]): Quad[];
/** A finished ItemMesh from 3D-form quads (fitted here), their textures and warnings. */
export function form3dMesh(pack: Pack, itemId: string, solids: Quad[][], images: Map<string, RGBAImage>, warnings: Warning[], resolvedModels: string[], components: Components): ItemMesh;
```

- [ ] **Step 1: Failing test** `packages/core/test/form3d-mesh.test.ts`

```ts
import { describe, it, expect } from 'vitest';
import { fitToBlock, FORM3D_DISPLAY } from '../src/form3d-mesh';
import type { Quad } from '../src/geometry';

const quad = (ys: number[]): Quad => ({ positions: [[0, ys[0], 0], [32, ys[1], 0], [32, ys[2], 8], [0, ys[3], 8]], uvs: [[0, 0], [1, 0], [1, 1], [0, 1]], normal: [0, 1, 0], texture: 't', tint: 0xffffff, shade: true });

describe('fitToBlock', () => {
  it('centres and shrinks the largest side to 16', () => {
    const [q] = fitToBlock([quad([0, 0, 16, 16])]);
    const xs = q.positions.map((p) => p[0]);
    expect(Math.min(...xs)).toBeCloseTo(0);
    expect(Math.max(...xs)).toBeCloseTo(16);
    expect(q.positions[0][1]).toBeCloseTo(4); // y 0..16 scaled by 0.5, centred on 8
  });
  it('never grows small things', () => {
    const [q] = fitToBlock([{ ...quad([0, 0, 0, 0]), positions: [[0, 0, 0], [4, 0, 0], [4, 0, 4], [0, 0, 4]] }]);
    expect(q.positions[1][0] - q.positions[0][0]).toBeCloseTo(4);
  });
  it('uses a block-like inventory view', () => {
    expect(FORM3D_DISPLAY.gui).toEqual({ rotation: [30, 225, 0], translation: [0, 0, 0], scale: [0.625, 0.625, 0.625] });
  });
});
```

- [ ] **Step 2: Run it.** Expected: FAIL (module missing).
- [ ] **Step 3: Implement `form3d-mesh.ts`.** Move the armour fit code (`form3d.ts`, the bounding-box block) into
  `fitToBlock`, and build the mesh as `armourItemMesh` does: `buildAtlas`, `toMeshQuads`, glint from
  `hasGlint(components)`, `glintTexture`.

```ts
import type { Pack } from './pack';
import type { Components } from './components';
import type { DisplayContext, Transform, Vec3, Warning } from './types';
import type { ItemMesh } from './render';
import type { Quad } from './geometry';
import type { RGBAImage } from './textures';
import { assetPath, withNs } from './ids';
import { buildAtlas } from './atlas';
import { separateCoplanar } from './coplanar';
import { isTranslucent, toMeshQuads } from './mesh-quads';
import { hasGlint } from './player/armour-pieces';

const T = (rotation: Vec3, scale: number): Transform => ({ rotation, translation: [0, 0, 0], scale: [scale, scale, scale] });
/** Block-like views for 3D forms (a vanilla block item's display transforms). */
export const FORM3D_DISPLAY: Partial<Record<DisplayContext, Transform>> = {
  gui: T([30, 225, 0], 0.625),
  ground: T([0, 0, 0], 0.25),
  fixed: T([0, 0, 0], 0.5),
  head: T([0, 180, 0], 1),
};

export function fitToBlock(quads: Quad[]): Quad[] {
  const min: Vec3 = [Infinity, Infinity, Infinity], max: Vec3 = [-Infinity, -Infinity, -Infinity];
  for (const q of quads) for (const p of q.positions) for (let a = 0; a < 3; a++) {
    min[a] = Math.min(min[a], p[a]);
    max[a] = Math.max(max[a], p[a]);
  }
  if (!quads.length) return quads;
  const centre = [0, 1, 2].map((a) => (min[a] + max[a]) / 2);
  const scale = Math.min(1, 16 / Math.max(max[0] - min[0], max[1] - min[1], max[2] - min[2]));
  return quads.map((q) => ({ ...q, positions: q.positions.map((p) => p.map((v, a) => (v - centre[a]) * scale + 8)) as Quad['positions'] }));
}

export function form3dMesh(pack: Pack, itemId: string, solids: Quad[][], images: Map<string, RGBAImage>, warnings: Warning[], resolvedModels: string[], components: Components): ItemMesh {
  const fitted = fitToBlock(separateCoplanar(solids).flat());
  const atlas = buildAtlas(images);
  const translucent = new Set([...images].filter(([, img]) => isTranslucent(img)).map(([id]) => id));
  return {
    item: withNs(itemId),
    quads: toMeshQuads(fitted, atlas, translucent),
    atlas: { png: atlas.png, width: atlas.width, height: atlas.height },
    glint: hasGlint(components),
    glintTexture: pack.read(assetPath('minecraft:misc/enchanted_glint_item', 'textures', '.png')),
    display: FORM3D_DISPLAY,
    guiLight: 'side',
    resolvedModels,
    warnings,
  };
}
```

- [ ] **Step 4: Refactor `render.ts`.**
  - Move the body of `renderItem`, from `const resolver = …` through the `for (const part of parts)` loop, into
    `itemSolids`. It returns `{ solids, images, warnings, display: first?.display ?? {}, guiLight, resolvedModels }`,
    with the invisible-texture filtering left inside it.
  - `renderItem` becomes: evaluate, handle `form` (unchanged for now), call `itemSolids`, then build the atlas and
    mesh exactly as before.
  - Export `transformQuads`.
  - In `form3d.ts`, replace the inline fit with `fitToBlock(solids.flat())`.
- [ ] **Step 5: Run the full core suite.** `pnpm --filter @mcr/core test`. Expected: all tests pass, including
  armour and render. No snapshot changes.
- [ ] **Step 6: Commit** with the message `refactor(core): itemSolids and a shared 3D fit/mesh step`.

### Task 5: Blockstate models → block solids

**Files:**
- Create: `packages/core/src/blockstate.ts`
- Test: `packages/core/test/blockstate.test.ts`

**Interfaces:**
- Consumes: `ModelResolver`, `elementQuads` (`geometry.ts`), `transformQuads` (render.ts), `assetPath`,
  `readJson` (pack.ts), `compose`/`translation`/`rotationX`/`rotationY` (player/mat4).
- Produces:

```ts
export interface BlockModelRef { model: string; x: number; y: number; uvlock: boolean }
/** Models a blockstate draws for `state` (variants: the matching entry, first of a list; multipart: every matching part). */
export function blockStateModels(pack: Pack, block: string, state: Record<string, string>): BlockModelRef[] | undefined;
/** The block's quads in item pixels (0–16 per block); `yOffset` in pixels (tall blocks' upper half: 16). */
export function blockSolids(pack: Pack, block: string, state: Record<string, string>, resolver: ModelResolver, yOffset?: number): { solids: Quad[][]; missing: string[] };
```

- [ ] **Step 1: Failing tests** `packages/core/test/blockstate.test.ts`

```ts
import { describe, it, expect } from 'vitest';
import { fixturePack, makePng } from './helpers';
import { ModelResolver } from '../src/resolver';
import { blockStateModels, blockSolids } from '../src/blockstate';

const A = 'assets/minecraft/';
const slab = (tex: string) => ({ textures: { all: tex }, elements: [{ from: [0, 0, 0], to: [16, 8, 16], faces: { up: { texture: '#all' }, north: { texture: '#all' } } }] });
const pack = fixturePack({
  [`${A}blockstates/door.json`]: { variants: {
    'facing=east,half=lower': { model: 'block/door_bottom', y: 90 },
    'facing=north,half=lower': { model: 'block/door_bottom' },
    'facing=north,half=upper': { model: 'block/door_top' },
  } },
  [`${A}blockstates/wire.json`]: { multipart: [
    { apply: { model: 'block/dot' } },
    { when: { north: 'side|up' }, apply: { model: 'block/n' } },
    { when: { OR: [{ east: 'side' }, { west: 'side' }] }, apply: { model: 'block/ew' } },
  ] },
  [`${A}blockstates/any.json`]: { variants: { '': [{ model: 'block/door_bottom' }, { model: 'block/door_top' }] } },
  [`${A}models/block/door_bottom.json`]: slab('block/t'),
  [`${A}models/block/door_top.json`]: slab('block/t'),
  [`${A}models/block/dot.json`]: slab('block/t'),
  [`${A}models/block/n.json`]: slab('block/t'),
  [`${A}models/block/ew.json`]: slab('block/t'),
  [`${A}textures/block/t.png`]: makePng(2, 2, () => [9, 9, 9, 255]),
});

describe('blockStateModels', () => {
  it('picks the variant whose properties all match', () => {
    expect(blockStateModels(pack, 'door', { facing: 'north', half: 'lower', open: 'false' })).toEqual([{ model: 'minecraft:block/door_bottom', x: 0, y: 0, uvlock: false }]);
    expect(blockStateModels(pack, 'door', { facing: 'east', half: 'lower' })![0].y).toBe(90);
  });
  it('takes the first of a weighted list and "" matches anything', () => {
    expect(blockStateModels(pack, 'any', { a: 'b' })!.map((m) => m.model)).toEqual(['minecraft:block/door_bottom']);
  });
  it('multipart: unconditional, value lists and OR', () => {
    expect(blockStateModels(pack, 'wire', { north: 'none', east: 'none', west: 'none' })!.map((m) => m.model)).toEqual(['minecraft:block/dot']);
    expect(blockStateModels(pack, 'wire', { north: 'up', east: 'side', west: 'none' })!.map((m) => m.model)).toEqual(['minecraft:block/dot', 'minecraft:block/n', 'minecraft:block/ew']);
  });
  it('is undefined without a blockstate file', () => {
    expect(blockStateModels(pack, 'nothing', {})).toBeUndefined();
  });
});

describe('blockSolids', () => {
  it('rotates a y:90 variant about the block centre', () => {
    const { solids } = blockSolids(pack, 'door', { facing: 'east', half: 'lower' }, new ModelResolver(pack));
    const north = solids.flat().find((q) => q.normal[1] === 0)!; // the face that was north
    expect(north.normal[0]).toBeCloseTo(1); // y:90 turns north to east
  });
  it('lifts by yOffset (a tall block's upper half)', () => {
    const { solids } = blockSolids(pack, 'door', { facing: 'north', half: 'upper' }, new ModelResolver(pack), 16);
    expect(Math.min(...solids.flat().flatMap((q) => q.positions.map((p) => p[1])))).toBeCloseTo(16);
  });
});
```

- [ ] **Step 2: Run it.** `pnpm --filter @mcr/core exec vitest run test/blockstate.test.ts`. Expected: FAIL (module
  missing).
- [ ] **Step 3: Implement `blockstate.ts`.**
  - Without uvlock: rotate the quads geometrically about the block centre.
  - With uvlock and no element rotation: rotate each element's box into world space and let faces take default UVs
    (texture locked to the world), as Minecraft's uvlock does for boxes.

```ts
import type { Pack } from './pack';
import { readJson } from './pack';
import { assetPath, withNs } from './ids';
import type { ModelResolver } from './resolver';
import { elementQuads, type Quad } from './geometry';
import { transformQuads } from './render';
import { compose, rotationX, rotationY, translation } from './player/mat4';
import type { FaceName, ModelElement, Vec3 } from './types';

export interface BlockModelRef { model: string; x: number; y: number; uvlock: boolean }
type Node = Record<string, unknown>;
const isNode = (v: unknown): v is Node => typeof v === 'object' && v !== null && !Array.isArray(v);

const ref = (v: unknown): BlockModelRef | undefined => {
  const m = Array.isArray(v) ? v[0] : v;
  if (!isNode(m) || typeof m.model !== 'string') return undefined;
  return { model: withNs(m.model), x: Number(m.x ?? 0) || 0, y: Number(m.y ?? 0) || 0, uvlock: m.uvlock === true };
};

/** `facing=north,half=lower` (or "") matches when every listed property has that value. */
function keyMatches(key: string, state: Record<string, string>): boolean {
  if (key === '') return true;
  return key.split(',').every((kv) => { const [k, v] = kv.split('='); return state[k] === v; });
}

/** A multipart `when`: { prop: 'a|b' }, { OR: [...] } or { AND: [...] }. */
function whenMatches(when: unknown, state: Record<string, string>): boolean {
  if (!isNode(when)) return true;
  if (Array.isArray(when.OR)) return when.OR.some((w) => whenMatches(w, state));
  if (Array.isArray(when.AND)) return when.AND.every((w) => whenMatches(w, state));
  return Object.entries(when).every(([k, v]) => String(v).split('|').includes(state[k] ?? ''));
}

export function blockStateModels(pack: Pack, block: string, state: Record<string, string>): BlockModelRef[] | undefined {
  const def = readJson(pack, assetPath(block, 'blockstates', '.json'));
  if (!isNode(def)) return undefined;
  if (isNode(def.variants)) {
    const key = Object.keys(def.variants).find((k) => keyMatches(k, state));
    const r = key === undefined ? undefined : ref(def.variants[key]);
    return r ? [r] : [];
  }
  if (Array.isArray(def.multipart)) {
    return def.multipart.filter((p) => isNode(p) && whenMatches(p.when, state)).map((p) => ref((p as Node).apply)).filter((r): r is BlockModelRef => !!r);
  }
  return [];
}

const DEG = Math.PI / 180;
/** Minecraft rotates blockstate models clockwise (seen from above / from the east) about the block centre. */
const blockRotation = (x: number, y: number) =>
  compose(translation(0.5, 0.5, 0.5), rotationY(-y * DEG), rotationX(-x * DEG), translation(-0.5, -0.5, -0.5));

const FACES: FaceName[] = ['down', 'up', 'north', 'south', 'west', 'east'];
const DIR: Record<FaceName, Vec3> = { down: [0, -1, 0], up: [0, 1, 0], north: [0, 0, -1], south: [0, 0, 1], west: [-1, 0, 0], east: [1, 0, 0] };

/** uvlock: the element's box rotated into the world, faces renamed to their new directions, default UVs. */
function uvlockedElement(el: ModelElement, m: number[]): ModelElement {
  const p = (v: Vec3) => { const w = [0, 1, 2].map((r) => m[r] * v[0] / 16 + m[4 + r] * v[1] / 16 + m[8 + r] * v[2] / 16 + m[12 + r]); return w.map((c) => Math.round(c * 16 * 1000) / 1000) as Vec3; };
  const a = p(el.from), b = p(el.to);
  const faces: ModelElement['faces'] = {};
  for (const f of FACES) {
    const face = el.faces[f];
    if (!face) continue;
    const d = DIR[f];
    const w = [0, 1, 2].map((r) => m[r] * d[0] + m[4 + r] * d[1] + m[8 + r] * d[2]).map(Math.round);
    const to = FACES.find((g) => DIR[g].every((c, i) => c === w[i]))!;
    faces[to] = { ...face, uv: undefined, rotation: undefined };
  }
  return { ...el, from: [0, 1, 2].map((i) => Math.min(a[i], b[i])) as Vec3, to: [0, 1, 2].map((i) => Math.max(a[i], b[i])) as Vec3, faces };
}

export function blockSolids(pack: Pack, block: string, state: Record<string, string>, resolver: ModelResolver, yOffset = 0): { solids: Quad[][]; missing: string[] } {
  const solids: Quad[][] = [];
  const missing: string[] = [];
  const lift = translation(0, yOffset / 16, 0);
  for (const r of blockStateModels(pack, block, state) ?? []) {
    const model = resolver.resolve(r.model);
    if (!model) { missing.push(r.model); continue; }
    const rot = blockRotation(r.x, r.y);
    for (const el of model.elements) {
      if (r.uvlock && !el.rotation && (r.x || r.y)) solids.push(transformQuads(elementQuads(uvlockedElement(el, rot), []), lift));
      else solids.push(transformQuads(elementQuads(el, []), compose(lift, rot)));
    }
  }
  return { solids, missing };
}
```

  `elementQuads(el, tints)` takes a face's texture from the model's resolved texture map. If faces come back with
  `#slot` references, resolve them with `model.textures` before pushing, as `itemSolids` does for element models
  (look at how render.ts builds element quads and match it).

- [ ] **Step 4: Run the tests.** Expected: PASS. If the y:90 direction comes out mirrored, flip the sign in
  `blockRotation`. Minecraft's `y: 90` turns a north face to east; the test pins this.
- [ ] **Step 5: Commit** with the message `feat(core): blockstate models (variants, multipart, rotation, uvlock)`.

### Task 6: Entity forms (vehicles, armor stand, end crystal, item frames, painting)

**Files:**
- Modify: `packages/core/src/special.ts` (export `modelSolids`)
- Create: `packages/core/src/entity-forms.ts`
- Test: `packages/core/test/entity-forms.test.ts`

**Interfaces:**
- Consumes: `modelSolids(name, transform, texture, overrides?, only?, tint?)` (special.ts), `itemSolids` and
  `transformQuads` (Task 4), `paintingSize` (Task 2), `ModelResolver`, `elementQuads`, mat4 helpers.
- Produces:

```ts
export interface EntityForm { kind: 'model'; model: string; texture: string; transform: Mat4; contents?: { item: string; offset: number } }
  | { kind: 'block_model'; model: string } | { kind: 'painting' };
export function entityFormOf(itemId: string): EntityForm | undefined;
/** Solids (item pixels) and textures for an entity form. */
export function entitySolids(pack: Pack, form: EntityForm, components: Components, texture: (id: string) => RGBAImage, warnings: Warning[]): Quad[][];
```

- [ ] **Step 1: Failing tests** `packages/core/test/entity-forms.test.ts` (vanilla-gated, like the other vanilla
  tests)

```ts
import { describe, it, expect } from 'vitest';
import { hasVanilla, vanillaPack } from './vanilla';
import { entityFormOf, entitySolids } from '../src/entity-forms';
import { loadTexture } from '../src/textures';
import type { Warning } from '../src/types';

const WOODS = ['oak', 'spruce', 'birch', 'jungle', 'acacia', 'dark_oak', 'mangrove', 'cherry', 'pale_oak'];

describe('entityFormOf', () => {
  it('maps boats, rafts, minecarts and entities', () => {
    for (const w of WOODS) {
      expect(entityFormOf(`${w}_boat`)).toMatchObject({ kind: 'model', model: 'boat', texture: `minecraft:entity/boat/${w}` });
      expect(entityFormOf(`minecraft:${w}_chest_boat`)).toMatchObject({ model: 'chest_boat', texture: `minecraft:entity/chest_boat/${w}` });
    }
    expect(entityFormOf('bamboo_raft')).toMatchObject({ model: 'raft', texture: 'minecraft:entity/boat/bamboo' });
    expect(entityFormOf('hopper_minecart')).toMatchObject({ model: 'minecart', contents: { item: 'minecraft:hopper', offset: 1 } });
    expect(entityFormOf('chest_minecart')).toMatchObject({ contents: { item: 'minecraft:chest', offset: 8 } });
    expect(entityFormOf('tnt_minecart')).toMatchObject({ contents: { item: 'minecraft:tnt', offset: 6 } });
    expect(entityFormOf('item_frame')).toEqual({ kind: 'block_model', model: 'minecraft:block/item_frame' });
    expect(entityFormOf('painting')).toEqual({ kind: 'painting' });
    expect(entityFormOf('stone')).toBeUndefined();
  });
});

describe.skipIf(!hasVanilla)('entitySolids (vanilla)', () => {
  const pack = vanillaPack();
  const solids = (id: string, components = {}) => {
    const warnings: Warning[] = [];
    const out = entitySolids(pack, entityFormOf(id)!, components, (t) => loadTexture(pack, t).image, warnings);
    return { quads: out.flat(), warnings };
  };
  const ys = (qs: { positions: number[][] }[]) => qs.flatMap((q) => q.positions.map((p) => p[1]));

  it('every vehicle and entity draws faces without warnings', () => {
    for (const id of ['oak_boat', 'oak_chest_boat', 'bamboo_raft', 'bamboo_chest_raft', 'minecart', 'chest_minecart', 'furnace_minecart', 'tnt_minecart', 'hopper_minecart', 'command_block_minecart', 'armor_stand', 'end_crystal', 'item_frame', 'glow_item_frame', 'painting']) {
      const { quads, warnings } = solids(id);
      expect(quads.length, id).toBeGreaterThan(0);
      expect(warnings, id).toEqual([]);
    }
  });

  it('minecarts stand upright with their block inside, above the floor', () => {
    const cart = solids('minecart').quads;
    const loaded = solids('furnace_minecart').quads;
    const block = loaded.filter((q) => !cart.some((c) => c.texture === q.texture));
    expect(Math.min(...ys(block))).toBeGreaterThan(Math.min(...ys(cart)));
  });

  it('paintings take their size from the variant', () => {
    const width = (qs: { positions: number[][] }[]) => Math.max(...qs.flatMap((q) => q.positions.map((p) => p[0]))) - Math.min(...qs.flatMap((q) => q.positions.map((p) => p[0])));
    expect(width(solids('painting').quads)).toBeCloseTo(16);
    expect(width(solids('painting', { painting_variant: 'minecraft:skeleton' } as never).quads)).toBeCloseTo(64);
  });

  it('the armor stand and end crystal are upright (base at the bottom)', () => {
    for (const id of ['armor_stand', 'end_crystal']) {
      const qs = solids(id).quads;
      const base = qs.filter((q) => q.normal[1] < -0.9); // downward faces
      expect(Math.min(...ys(base)), id).toBeCloseTo(Math.min(...ys(qs)), 0);
    }
  });
});
```

- [ ] **Step 2: Run it.** Expected: FAIL (module missing).
- [ ] **Step 3: Implement.**
  - Export `modelSolids` from `special.ts` (add `export`).
  - Create `entity-forms.ts`:

```ts
import type { Pack } from './pack';
import type { Components } from './components';
import type { Warning } from './types';
import type { Quad } from './geometry';
import type { RGBAImage } from './textures';
import { stripNs, withNs } from './ids';
import { modelSolids } from './special';
import { itemSolids, transformQuads } from './render';
import { ModelResolver } from './resolver';
import { elementQuads } from './geometry';
import { paintingSize } from './block-data';
import { compose, rotationY, scaling, translation, type Mat4 } from './player/mat4';

export type EntityForm =
  | { kind: 'model'; model: string; texture: string; transform: Mat4; contents?: { item: string; offset: number } }
  | { kind: 'block_model'; model: string }
  | { kind: 'painting' };

const DEG = Math.PI / 180;
const WOODS = ['oak', 'spruce', 'birch', 'jungle', 'acacia', 'dark_oak', 'mangrove', 'cherry', 'pale_oak'];
/** AbstractBoatRenderer.submit: translate(0, 0.375, 0), Y 180°, scale(-1, -1, 1), Y 90°. */
const BOAT = compose(translation(0, 0.375, 0), rotationY(180 * DEG), scaling(-1, -1, 1), rotationY(90 * DEG));
/** AbstractMinecartRenderer.submit draws the cart under scale(-1, -1, 1). */
const CART = scaling(-1, -1, 1);
/** LivingEntityRenderer: scale(-1, -1, 1), translate(0, -1.501, 0). */
const LIVING = compose(scaling(-1, -1, 1), translation(0, -1.501, 0));
/** EndCrystalRenderer: scale(2), translate(0, -0.5, 0). */
const CRYSTAL = compose(scaling(2, 2, 2), translation(0, -0.5, 0));

const CART_CONTENTS: Record<string, [string, number]> = {
  chest_minecart: ['chest', 8], furnace_minecart: ['furnace', 6], tnt_minecart: ['tnt', 6],
  hopper_minecart: ['hopper', 1], command_block_minecart: ['command_block', 6],
};

export function entityFormOf(itemId: string): EntityForm | undefined {
  const id = stripNs(withNs(itemId));
  if (!withNs(itemId).startsWith('minecraft:')) return undefined;
  for (const w of WOODS) {
    if (id === `${w}_boat`) return { kind: 'model', model: 'boat', texture: `minecraft:entity/boat/${w}`, transform: BOAT };
    if (id === `${w}_chest_boat`) return { kind: 'model', model: 'chest_boat', texture: `minecraft:entity/chest_boat/${w}`, transform: BOAT };
  }
  if (id === 'bamboo_raft') return { kind: 'model', model: 'raft', texture: 'minecraft:entity/boat/bamboo', transform: BOAT };
  if (id === 'bamboo_chest_raft') return { kind: 'model', model: 'chest_raft', texture: 'minecraft:entity/chest_boat/bamboo', transform: BOAT };
  if (id === 'minecart') return { kind: 'model', model: 'minecart', texture: 'minecraft:entity/minecart/minecart', transform: CART };
  if (CART_CONTENTS[id]) {
    const [item, offset] = CART_CONTENTS[id];
    return { kind: 'model', model: 'minecart', texture: 'minecraft:entity/minecart/minecart', transform: CART, contents: { item: `minecraft:${item}`, offset } };
  }
  if (id === 'armor_stand') return { kind: 'model', model: 'armor_stand', texture: 'minecraft:entity/armorstand/armorstand', transform: LIVING };
  if (id === 'end_crystal') return { kind: 'model', model: 'end_crystal', texture: 'minecraft:entity/end_crystal/end_crystal', transform: CRYSTAL };
  if (id === 'item_frame' || id === 'glow_item_frame') return { kind: 'block_model', model: `minecraft:block/${id}` };
  if (id === 'painting') return { kind: 'painting' };
  return undefined;
}

/** A W×H-block painting, 1 px deep, centred on x: the motif in front (south), painting/back elsewhere. */
function paintingQuads(variant: string, w: number, h: number): Quad[] {
  const W = w * 16, H = h * 16;
  const box = { from: [-W / 2 + 8, 0, 7.5] as [number, number, number], to: [W / 2 + 8, H, 8.5] as [number, number, number] };
  const back = 'minecraft:painting/back';
  return elementQuads({ ...box, faces: {
    south: { texture: `minecraft:painting/${variant}`, uv: [0, 0, 16, 16] },
    north: { texture: back }, up: { texture: back }, down: { texture: back }, west: { texture: back }, east: { texture: back },
  } }, []);
}

export function entitySolids(pack: Pack, form: EntityForm, components: Components, texture: (id: string) => RGBAImage, warnings: Warning[]): Quad[][] {
  if (form.kind === 'painting') {
    const variant = withNs(String((components as Record<string, unknown>).painting_variant ?? 'minecraft:kebab'));
    const size = paintingSize(variant);
    if (!size) warnings.push({ code: 'BAD_COMPONENTS', message: `unknown painting variant ${variant}; showing kebab` });
    const [w, h] = size ?? [1, 1];
    const quads = paintingQuads(stripNs(size ? variant : 'minecraft:kebab'), w, h);
    for (const q of quads) texture(q.texture);
    return [quads];
  }
  if (form.kind === 'block_model') {
    const model = new ModelResolver(pack).resolve(form.model);
    if (!model) { warnings.push({ code: 'MISSING_MODEL', message: `missing model ${form.model}` }); return []; }
    const quads = model.elements.flatMap((el) => elementQuads(el, []));
    for (const q of quads) texture(q.texture);
    return [quads];
  }
  texture(form.texture);
  const solids = modelSolids(form.model, form.transform, form.texture);
  if (form.contents) {
    const c = itemSolids(pack, form.contents.item, { components: {}, display: 'none' as never, use: 0 });
    for (const [id] of c.images) texture(id);
    warnings.push(...c.warnings);
    // AbstractMinecartRenderer: scale(0.75), translate(-0.5, (offset - 8)/16, 0.5), Y 90° (block space, before the cart's flip)
    const place = compose(scaling(0.75, 0.75, 0.75), translation(-0.5, (form.contents.offset - 8) / 16, 0.5), rotationY(90 * DEG));
    solids.push(...c.solids.map((s) => transformQuads(s, place)));
  }
  return solids;
}
```

  - **Element faces:** if `elementQuads` needs resolved texture ids for faces, resolve them through
    `model.textures`, matching how render.ts handles elements. Check Task 5's note.
  - **The `painting_variant` key:** check how `parseComponents` names the `painting/variant` component.
    `grep -n painting packages/core/src/components.ts`. If it isn't parsed yet, add `painting/variant` (string) to
    `Components` and its parser, following the `dyed_color` entry, then use that key here and in the test.
  - **Pixels vs blocks:** `modelSolids` uses pixel positions from a block-space transform, and `itemSolids` returns
    item pixels (0–16). Make sure the cart and its contents share one space. `transformQuads` converts pixels →
    blocks → pixels around its matrix, so `place` is in blocks, as the renderer's numbers are.
  - **Upright test:** if the upright test fails for the end crystal or armor stand, flip that entry's transform
    (add or remove `scaling(-1, -1, 1)`) until the base is at the bottom. The test is the source of truth.
- [ ] **Step 4: Run the tests.** `pnpm --filter @mcr/core exec vitest run test/entity-forms.test.ts`. Expected:
  PASS.
- [ ] **Step 5: Commit** with the message `feat(core): entity forms for vehicles, armor stand, end crystal, frames
  and paintings`.

### Task 7: Manifest `placed`

**Files:**
- Modify: `packages/core/src/manifest.ts`
- Test: `packages/core/test/manifest.test.ts` (append)

**Interfaces:**
- Produces:

```ts
export interface PlacedItem { components: string; display: DisplayContext; scale: Vec3; translation: Vec3 }
// ManifestItem gains: placed?: PlacedItem   (defaults filled in: display 'fixed', scale [1,1,1], translation [0,0,0])
// resolveManifestItem(m, id, request) now returns { item, components, placed? }
```

- [ ] **Step 1: Failing tests** (append; reuse the file's existing fixture pack and `parseManifest` import)

```ts
describe('placed (furniture)', () => {
  const item = (placed: unknown) => ({ version: 1, items: [{ id: 'nexo:chair', base: 'stick', components: '', placed }] });
  it('parses with defaults and resolves', () => {
    const m = parseManifest(item({ components: '{item_model:"nexo:chair_placed"}' }), pack);
    expect(m.byId.get('nexo:chair')!.placed).toEqual({ components: '{item_model:"nexo:chair_placed"}', display: 'fixed', scale: [1, 1, 1], translation: [0, 0, 0] });
    expect(resolveManifestItem(m, 'nexo:chair', {})!.placed?.display).toBe('fixed');
  });
  it('rejects bad entries with BAD_MANIFEST', () => {
    for (const bad of [{ components: '{' }, { components: '', display: 'sideways' }, { components: '', scale: [1, 1] }, { components: '', translation: [0, 99, 0] }]) {
      expect(() => parseManifest(item(bad), pack), JSON.stringify(bad)).toThrow(/placed/);
    }
  });
});
```

- [ ] **Step 2: Run them.** Expected: FAIL.
- [ ] **Step 3: Implement**, in `parseManifest` after `components` is validated:

```ts
    let placed: PlacedItem | undefined;
    if (e.placed !== undefined) {
      const p = e.placed as Record<string, unknown>;
      if (typeof p !== 'object' || p === null || typeof p.components !== 'string') bad(`${at} (${id}): "placed.components" must be an SNBT/JSON string`);
      try { parseComponents(p.components as string); } catch (err) { bad(`${at} (${id}): invalid placed components: ${(err as Error).message}`); }
      const display = p.display ?? 'fixed';
      if (!(DISPLAY_CONTEXTS as readonly string[]).includes(display as string)) bad(`${at} (${id}): "placed.display" must be a display context`);
      const vec = (v: unknown, name: string, fallback: Vec3): Vec3 => {
        if (v === undefined) return fallback;
        if (!Array.isArray(v) || v.length !== 3 || !v.every((n) => typeof n === 'number' && Number.isFinite(n) && Math.abs(n) <= 16)) bad(`${at} (${id}): "placed.${name}" must be three numbers within ±16`);
        return v as Vec3;
      };
      placed = { components: p.components as string, display: display as DisplayContext, scale: vec(p.scale, 'scale', [1, 1, 1]), translation: vec(p.translation, 'translation', [0, 0, 0]) };
    }
```

  - Store `placed` on the item. Return it from `resolveManifestItem`:
    `return { item: entry.base, components: {...}, ...(entry.placed ? { placed: entry.placed } : {}) };`.
  - Import `DISPLAY_CONTEXTS`, `DisplayContext` and `Vec3` from `./types`.
- [ ] **Step 4: Run the tests.** Expected: PASS. Then run `pnpm --filter @mcr/core test`.
- [ ] **Step 5: Commit** with the message `feat(core): manifest items can describe their placed (furniture) form`.

### Task 8: 3D source dispatch, block and furniture sources, API wiring

**Files:**
- Create: `packages/core/src/form3d-sources.ts`
- Modify: `packages/core/src/form3d.ts` (`supportsForm3d`), `packages/core/src/render.ts` (`RenderOptions.placed`,
  dispatch), `packages/core/src/icon.ts` (pass `placed`), `packages/core/src/index.ts` (exports)
- Modify: `packages/server/src/app.ts` (`resolveRequest` carries `placed`; info/mesh/icon pass it)
- Test: `packages/core/test/form3d-sources.test.ts`, `packages/server/test/app.test.ts` (append)

**Interfaces:**
- Consumes: Tasks 2 and 4–7.
- Produces:

```ts
export type Form3dSource =
  | { kind: 'armour'; slot: ArmorSlot; assetId: string }
  | { kind: 'furniture'; placed: PlacedItem }
  | { kind: 'entity'; entity: EntityForm }
  | { kind: 'block'; block: string; state: Record<string, string>; tall: boolean };
export function form3dSource(pack: Pack, itemId: string, components?: Components, placed?: PlacedItem): Form3dSource | undefined;
// supportsForm3d(pack, itemId, components = {}, placed?) => form3dSource(...) !== undefined
// RenderOptions gains placed?: PlacedItem; IconOptions gains placed?: PlacedItem
```

- [ ] **Step 1: Failing tests** `packages/core/test/form3d-sources.test.ts`

```ts
import { describe, it, expect } from 'vitest';
import { hasVanilla, vanillaPack } from './vanilla';
import { form3dSource, } from '../src/form3d-sources';
import { supportsForm3d } from '../src/form3d';
import { renderItem } from '../src/render';

describe.skipIf(!hasVanilla)('3D sources (vanilla)', () => {
  const pack = vanillaPack();
  it('picks armour, then entities, then flat-icon blocks; cube blocks have none', () => {
    expect(form3dSource(pack, 'diamond_chestplate')?.kind).toBe('armour');
    expect(form3dSource(pack, 'oak_boat')?.kind).toBe('entity');
    expect(form3dSource(pack, 'oak_door')).toMatchObject({ kind: 'block', block: 'minecraft:oak_door', tall: true });
    expect(form3dSource(pack, 'cauldron')?.kind).toBe('block');
    expect(form3dSource(pack, 'oak_sign')?.kind).toBe('block');
    expect(form3dSource(pack, 'stone')).toBeUndefined();
    expect(form3dSource(pack, 'chest')).toBeUndefined();
    expect(supportsForm3d(pack, 'oak_boat')).toBe(true);
  });
  it('furniture comes before everything when the manifest gives a placed form', () => {
    const placed = { components: '{item_model:"minecraft:oak_door"}', display: 'fixed' as const, scale: [1, 1, 1] as [number, number, number], translation: [0, 0, 0] as [number, number, number] };
    expect(form3dSource(pack, 'diamond_chestplate', {}, placed)?.kind).toBe('armour');
    expect(form3dSource(pack, 'stick', {}, placed)?.kind).toBe('furniture');
  });
  it('renders 3D forms with faces, block views and no warnings', () => {
    for (const id of ['oak_boat', 'oak_chest_boat', 'bamboo_raft', 'minecart', 'hopper_minecart', 'armor_stand', 'end_crystal', 'item_frame', 'painting', 'oak_door', 'oak_sign', 'oak_hanging_sign', 'cauldron', 'brewing_stand', 'cake', 'flower_pot', 'lantern', 'oak_sapling']) {
      const mesh = renderItem(pack, id, { form: '3d' });
      expect(mesh.quads.length, id).toBeGreaterThan(0);
      expect(mesh.warnings, id).toEqual([]);
      expect(mesh.display.gui?.rotation, id).toEqual([30, 225, 0]);
    }
  });
  it('a tall block stacks both halves (twice as tall as wide before fitting)', () => {
    const ys = renderItem(pack, 'oak_door', { form: '3d' }).quads.flatMap((q) => [q.positions[1], q.positions[4], q.positions[7], q.positions[10]]);
    expect(Math.max(...ys) - Math.min(...ys)).toBeCloseTo(16); // 32 tall, fitted to 16
  });
  it('cube blocks still warn NO_3D_FORM', () => {
    expect(renderItem(pack, 'stone', { form: '3d' }).warnings.map((w) => w.code)).toContain('NO_3D_FORM');
  });
});
```

- [ ] **Step 2: Run it.** Expected: FAIL.
- [ ] **Step 3: Implement `form3d-sources.ts`.**

```ts
import type { Pack } from './pack';
import type { Components } from './components';
import type { PlacedItem } from './manifest';
import type { ArmorSlot } from './player/model';
import { armourSlotOf } from './form3d';
import { entityFormOf, type EntityForm } from './entity-forms';
import { blockItem } from './block-data';
import { blockSolids } from './blockstate';
import { evaluateItem } from './evaluator';
import { ModelResolver } from './resolver';

export type Form3dSource =
  | { kind: 'armour'; slot: ArmorSlot; assetId: string }
  | { kind: 'furniture'; placed: PlacedItem }
  | { kind: 'entity'; entity: EntityForm }
  | { kind: 'block'; block: string; state: Record<string, string>; tall: boolean };

/** Whether the item's own model is a flat sprite (every part resolves to builtin/generated). */
function hasFlatIcon(pack: Pack, itemId: string, components: Components): boolean {
  const { parts } = evaluateItem(pack, itemId, { components, display: 'gui', use: 0 });
  const resolver = new ModelResolver(pack);
  return parts.length > 0 && parts.every((p) => p.kind === 'model' && resolver.resolve(p.model)?.generated === true);
}

export function form3dSource(pack: Pack, itemId: string, components: Components = {}, placed?: PlacedItem): Form3dSource | undefined {
  const worn = armourSlotOf(pack, itemId, components);
  if (worn) return { kind: 'armour', ...worn };
  if (placed) return { kind: 'furniture', placed };
  const entity = entityFormOf(itemId);
  if (entity) return { kind: 'entity', entity };
  const b = blockItem(itemId);
  if (b && hasFlatIcon(pack, itemId, components)) {
    const resolver = new ModelResolver(pack);
    const state = b.tall ? { ...b.state, half: 'lower' } : b.state;
    if (blockSolids(pack, b.block, state, resolver).solids.flat().length > 0) return { kind: 'block', block: b.block, state: b.state, tall: b.tall };
  }
  return undefined;
}
```

  `evaluateItem` throws `UNKNOWN_ITEM` for an unknown id. Let it throw; callers already handle that.

- [ ] **Step 4: Wire `renderItem`.** In render.ts, replace the `form === '3d'` armour block with a dispatch. Pass
  `placed` through `RenderOptions`.

```ts
  if (options.form === '3d') {
    const source = form3dSource(pack, itemId, ctx.components, options.placed);
    if (source) return form3dItemMesh(pack, itemId, ctx, source);
    warnings.push({ code: 'NO_3D_FORM', message: `${withNs(itemId)} has no 3D form; showing the item` });
  }
```

  Put `form3dItemMesh` in `form3d-sources.ts`, next to the dispatch, and export it:

```ts
export function form3dItemMesh(pack: Pack, itemId: string, ctx: { components: Components; display: DisplayContext; use: number }, source: Form3dSource): ItemMesh {
  if (source.kind === 'armour') return armourItemMesh(pack, itemId, ctx.components, source);
  const warnings: Warning[] = [];
  const images = new Map<string, RGBAImage>();
  const texture = (id: string) => {
    let img = images.get(id);
    if (!img) { const t = loadTexture(pack, id); if (t.missing) warnings.push({ code: 'MISSING_TEXTURE', message: `missing texture ${id}` }); img = t.image; images.set(id, img); }
    return img;
  };
  let solids: Quad[][] = [];
  if (source.kind === 'entity') solids = entitySolids(pack, source.entity, ctx.components, texture, warnings);
  else if (source.kind === 'block') {
    const resolver = new ModelResolver(pack);
    const halves = source.tall ? [[{ ...source.state, half: 'lower' }, 0], [{ ...source.state, half: 'upper' }, 16]] as const : [[source.state, 0]] as const;
    for (const [state, y] of halves) {
      const { solids: s, missing } = blockSolids(pack, source.block, state, resolver, y);
      for (const m of missing) warnings.push({ code: 'MISSING_MODEL', message: `missing model ${m}` });
      for (const q of s.flat()) texture(q.texture);
      solids.push(...s);
    }
  } else {
    const p = source.placed;
    const c = itemSolids(pack, itemId, { components: parseComponents(p.components), display: p.display, use: 0 });
    for (const [id, img] of c.images) images.set(id, img);
    warnings.push(...c.warnings);
    const t = c.display[p.display];
    const m = compose(translation(...p.translation), scaling(...p.scale), t ? displayMatrix(t) : identity());
    solids = c.solids.map((s) => transformQuads(s, m));
  }
  return form3dMesh(pack, itemId, solids, images, warnings, [`3d:${source.kind}`], ctx.components);
}
```

  - **`displayMatrix(t)`:** the model-display transform about the block centre (translation in pixels/16,
    rotation XYZ in degrees, scale). If `mat4`/`transformation.ts` already has one (`grep -n "display" packages/core/src/raster.ts packages/core/src/icon.ts`), reuse it. Otherwise add
    `displayMatrix` to `form3d-mesh.ts`:
    `compose(translation(0.5 + tx/16, 0.5 + ty/16, 0.5 + tz/16), rotationX(rx·DEG), rotationY(ry·DEG), rotationZ(rz·DEG), scaling(sx, sy, sz), translation(-0.5, -0.5, -0.5))`.
  - **Avoiding an import cycle:** `form3d-sources.ts` imports `render.ts` (`itemSolids`, `transformQuads`), and
    render.ts imports `form3d-sources.ts`. Make render.ts load `form3dSource` and `form3dItemMesh` lazily inside
    the function, or move `itemSolids` and `transformQuads` into a new `item-solids.ts` that both import. Prefer
    the move: `item-solids.ts`, with render.ts re-exporting.

- [ ] **Step 5: Other changes.**
  - `supportsForm3d(pack, itemId, components = {}, placed?) => form3dSource(pack, itemId, components, placed) !== undefined`.
  - In `icon.ts`, add `placed?: PlacedItem` to `IconOptions` and pass it to `supportsForm3d` and `renderItem`.
  - In `index.ts`, export `form3dSource` and `type PlacedItem`.
- [ ] **Step 6: Server.**
  - `resolveRequest` returns `placed` from `resolveManifestItem`.
  - `/info` uses `supportsForm3d(pack, target.item, target.components, target.placed)`.
  - Mesh and icon routes pass `placed: target.placed` into `renderItem` / `itemIcon` options.
  - The cache keys already include `id` and `form`. Add `placed: target.placed ?? null` to the mesh and icon
    `canonicalKey` objects.
  - Append to `packages/server/test/app.test.ts`:

```ts
describe('3D forms over the API', () => {
  it.skipIf(!existsSync(VANILLA))('reports and renders a boat in 3D', async () => {
    const app = buildApp({ registry: new PackRegistry(loadPackFromPath('vanilla', VANILLA)) });
    expect((await app.inject('/api/item/oak_boat/info')).json()).toEqual({ id: 'minecraft:oak_boat', form3d: true });
    const mesh = (await app.inject('/api/item/oak_boat/mesh?form=3d')).json();
    expect(mesh.warnings).toEqual([]);
  });
});
```

  Use the vanilla path constant the server tests already use (`grep -n vanilla packages/server/test/*.ts`).

- [ ] **Step 7: Run every TypeScript suite.**
  `pnpm --filter @mcr/core test && pnpm --filter @mcr/server test && pnpm --filter @mcr/viewer test`. Expected: all
  pass.
- [ ] **Step 8: Commit** with the message `feat: form=3d for vehicles, entities, placed blocks and furniture`.

### Task 9: Plugin sends `placed` for Nexo furniture

**Files:**
- Modify: `plugins/itemembed/src/main/kotlin/lt/tomexas/itemembed/core/Manifest.kt`
- Modify: `plugins/itemembed/src/main/kotlin/lt/tomexas/itemembed/nexo/NexoItemReader.kt`
- Test: `plugins/itemembed/src/test/kotlin/lt/tomexas/itemembed/core/ManifestTest.kt` (append)

**Interfaces:**
- Produces:

```kotlin
data class Placed(val components: String, val display: String = "fixed", val scale: List<Float> = listOf(1f, 1f, 1f), val translation: List<Float> = listOf(0f, 0f, 0f))
data class ManifestEntry(val id: String, val name: String?, val base: String, val components: String, val hidden: Boolean, val placed: Placed? = null)
```

- [ ] **Step 1: Failing test** (append to `ManifestJsonTest`)

```kotlin
    @Test
    fun `writes placed furniture forms`() {
        val json = manifestJson(listOf(ManifestEntry("nexo:chair", "Chair", "minecraft:paper", "{item_model:\"nexo:chair\"}", false,
            Placed("{item_model:\"nexo:chair_placed\"}", "fixed", listOf(1f, 1f, 1f), listOf(0f, 0.5f, 0f)))))
        assertEquals(true, json.contains(",\"placed\":{\"components\":\"{item_model:\\\"nexo:chair_placed\\\"}\",\"display\":\"fixed\",\"scale\":[1.0,1.0,1.0],\"translation\":[0.0,0.5,0.0]}"))
    }
```

- [ ] **Step 2: Run it.** `cd plugins/itemembed && ./gradlew test -q`. Expected: compile failure, because
  `Placed` is missing.
- [ ] **Step 3: Implement.** In `Manifest.kt`, add `Placed` and the field. In `manifestJson`, after `hidden`:

```kotlin
        e.placed?.let { p ->
            append(",\"placed\":{\"components\":").append(jsonString(p.components))
            append(",\"display\":").append(jsonString(p.display))
            append(",\"scale\":[").append(p.scale.joinToString(",")).append(']')
            append(",\"translation\":[").append(p.translation.joinToString(",")).append("]}")
        }
```

  In `NexoItemReader.manifestEntries`, after building the entry:

```kotlin
                placed = placedForm(id, stack),
```

  with:

```kotlin
    /** Nexo furniture whose placed look differs from the item: its placed item's components and display transform. */
    private fun placedForm(id: String, stack: ItemStack): Placed? {
        val mechanic = com.nexomc.nexo.api.NexoFurniture.furnitureMechanic(id) ?: return null
        if (mechanic.isModelEngine) return null
        val placedStack = mechanic.defaultPlacedItem()?.build() ?: return null
        val props = mechanic.properties
        val placed = renderComponents(placedStack).toSnbt()
        val display = props.displayTransform.name.lowercase()
        val scale = props.scale.let { listOf(it.x, it.y, it.z) }
        val translation = props.translation.let { listOf(it.x, it.y, it.z) }
        val defaultLook = placed == renderComponents(stack).toSnbt() && display == "fixed" && scale == listOf(1f, 1f, 1f) && translation == listOf(0f, 0f, 0f)
        return if (defaultLook) null else Placed(placed, display, scale, translation)
    }
```

  Map Nexo's `ItemDisplayTransform` names (`FIXED`, `NONE`, `GUI`, `HEAD`, `GROUND`, `THIRDPERSON_RIGHTHAND`, …) to
  the API's contexts with `.lowercase()`. `NONE` has no display context: send `"fixed"` for `NONE` and use the raw
  scale/translation.
- [ ] **Step 4: Build and test.** `./gradlew build -q`. Expected: all plugin tests pass.
- [ ] **Step 5: Commit** with the message `feat(itemembed): send Nexo furniture placed forms in the manifest`.

### Task 10: End to end, docs, deploy

**Files:**
- Modify: `e2e/playground.spec.ts` (append), `packages/viewer/api/index.html` (the `form` row in the parameters
  table), `README.md`

- [ ] **Step 1: End-to-end test** (append to `e2e/playground.spec.ts`)

```ts
test('boats and doors have a 3D form in the playground', async ({ page }) => {
  for (const item of ['oak_boat', 'oak_door']) {
    await page.goto('/api');
    await page.locator('#grid button').first().waitFor();
    await page.locator(`#grid button[data-id="minecraft:${item}"]`).click();
    const toggle = page.locator('[data-form="3d"]');
    await expect(toggle).toBeEnabled();
    await toggle.click();
    await expect(page.locator('#snippet')).toContainText('form=3d');
    await expect(page.locator('#log')).toContainText(`"type":"mcr:loaded","item":"minecraft:${item}"`, { timeout: 30_000 });
    await expect(page.locator('#log')).not.toContainText('NO_3D_FORM');
  }
});
```

  Check the 2D/3D toggle's real selector first (`grep -n "form" packages/viewer/api/index.html`) and use it.

- [ ] **Step 2: Run it.** `pnpm exec playwright test e2e/playground.spec.ts`. Expected: PASS.
- [ ] **Step 3: Docs.**
  - In `index.html`, change the `form` row's description to: "`2d` (the item as in the inventory) or `3d`: the
    item's 3D form: worn armour and elytra, boats, rafts and minecarts, armor stands, end crystals, item frames,
    paintings, placed blocks (doors with both halves, signs, cauldrons…) and Nexo furniture's placed model. Items
    without a 3D form ignore it with a `NO_3D_FORM` warning."
  - Add the same list under the README's 3D-form mention.
  - Mention `pnpm block-data` next to `pnpm entity-models` in the README's regeneration notes.
- [ ] **Step 4: Full verification.** Run core, server, viewer, end-to-end, and `cd plugins/itemembed && ./gradlew build deploy`.
  The deploy copies the jar to the Paper test server. Expected: everything passes and the jar is copied.
- [ ] **Step 5: Commit** with the message `docs: more 3D forms; e2e for boats and doors`.

---

## Self-review

- **Spec coverage:**
  - vehicles and entities: Tasks 3 and 6;
  - placed blocks, including signs, tall blocks, multipart and uvlock: Tasks 1, 2 and 5;
  - furniture: Tasks 7 and 9;
  - shared fit and view: Task 4;
  - source order and API: Task 8;
  - playground, needing no new controls: Task 10;
  - extraction, both block data and entities: Tasks 2 and 3.
- **Types:**
  - `PlacedItem`, `EntityForm`, `Form3dSource`, `itemSolids`, `transformQuads`, `fitToBlock`, `form3dMesh`,
    `blockSolids`, `blockItem` and `paintingSize` are defined once and used with the same signatures.
  - `ManifestEntry.placed` matches the manifest field names.
