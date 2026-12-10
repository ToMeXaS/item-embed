# Schematic scene backdrop — design

Date: 2026-12-10 · Status: approved in chat (approach A), awaiting spec review

## Goal

A server owner saves a build with WorldEdit or FAWE (`//schem save spawn`) and runs `/itemembed scene upload spawn`.
The playground's backdrop picker then offers **Scene: spawn**: the build is drawn around the previewed item at real
block scale, textured with the pack (so Nexo custom blocks look right), and the camera keeps orbiting the item.

Out of scope:
- scenes in iframe embeds (no embed URL parameter);
- entities saved in the schematic (armour stands, item frames, mobs);
- sign text, map art, animated textures (first frame only), ambient occlusion and smooth lighting;
- per-biome tinting (one default biome, see Tinting);
- editing or deleting scenes from the playground.

## Delivery in three phases

Each phase ships and is usable on its own:

1. **Blocks:** upload, storage and listing; `.schem` parsing; meshes for every block that has a blockstate model;
   face culling; baked face shading; the playground backdrop.
2. **Fluids and tinting:** water and lava surfaces (including waterlogged blocks); grass, foliage, water and the
   other block tints.
3. **Block entities:** chests, beds, signs, banners, heads and skulls, shulker boxes, decorated pots, bells,
   conduits and copper golem statues, all placed in the world.

## Plugin (`plugins/itemembed`)

- New subcommand: `/itemembed scene upload <name>`, with tab completion of the `.schem` files found.
  - `<name>` must match `^[a-z0-9][a-z0-9_-]{0,63}$`, the same rule as pack ids. The file is `<name>.schem`.
  - Search order, first match wins:
    1. `plugins/FastAsyncWorldEdit/schematics/`;
    2. `plugins/WorldEdit/schematics/`;
    3. the optional `scene-dir` in `config.yml`, if set.
  - The upload runs off the main thread, with the existing token and retry rules. The sender sees the size,
    block count and any warnings from the API's reply, or the refusal message.
- New subcommand: `/itemembed scene list` shows the scenes the API has for this pack.
- `core/SceneUploader` (pure, unit-tested like `Uploader`) does `PUT /api/packs/{packId}/scenes/{name}` with the
  file as `application/octet-stream`. The plugin never parses the schematic.
- No new dependency: the plugin only reads files from the WorldEdit/FAWE folders and does not use their API.

## API (`packages/server`)

### `PUT /api/packs/:id/scenes/:name`

- Auth, rate limiting and 404s are the same as pack uploads (the same `authorize`).
- Body: the raw `.schem` (`application/octet-stream`), at most `MAX_SCENE_BYTES` (20 MiB).
- Validation before storing: the file parses (see Parsing). Errors return 400 `BAD_SCENE` with the parser's
  message. A size over 256 in any dimension, or over 20 MiB, returns 413 `SCENE_TOO_LARGE`.
- Stored at `DATA_DIR/packs/<id>/scenes/<name>.schem`, written to a temporary file then renamed. Re-uploading a
  name replaces it. `UploadStore.save` must carry the `scenes/` folder over when it swaps the pack directory.
- Reply 200: `{ name, size: [w, h, l], blocks: <non-air count>, warnings: [...] }`.

### `GET /api/scenes?pack=<id>`

- `{ scenes: [{ name, size, blocks }] }`, sorted by name. Packs without scenes return an empty list.
- A child pack lists its own scenes only, not its parent's.

### `GET /api/scenes/:name/mesh?pack=<id>`

- The built scene mesh (see Scene mesh), cached in the LRU with the ETag pattern used for item meshes. The cache
  key includes the renderer version, the pack id and hash, and the scene file's hash. A new Nexo pack upload
  therefore re-textures scenes without re-uploading them.
- Unknown scene: 404 `UNKNOWN_SCENE`. More than 1 000 000 visible quads after culling: 422 `SCENE_TOO_COMPLEX`.
- Responses are compressed (`@fastify/compress`, gzip/br) for this route.

## Parsing (`packages/core/src/scene/`)

- `nbt.ts`: a binary NBT reader for gzip-compressed files (via `fflate`). It covers all 13 tag types, is
  big-endian, and has a depth limit of 512.
- `schem.ts`: Sponge schematic **v2** and **v3** (v3 wraps everything in a `Schematic` compound and uses
  `Blocks.{Palette,Data,BlockEntities}`). Output:
  ```ts
  interface Schematic {
    size: [number, number, number];          // width (x), height (y), length (z)
    origin: [number, number, number];        // the block the item stands in, in schematic coordinates
    palette: BlockState[];                   // { name: 'minecraft:oak_stairs', props: { facing: 'east', … } }
    blocks: Uint32Array;                     // palette index per cell, index = x + z*W + y*W*L
    blockEntities: { pos: Vec3; id: string; nbt: NbtCompound }[];
  }
  ```
  - Block data is a varint array. `origin` is `-Offset` (v2: `Metadata.WEOffsetX/Y/Z`; v3: `Offset`). It is
    clamped into the schematic's bounds.
  - Legacy `.schematic` (MCEdit, numeric ids) is rejected with a clear message.

## Scene mesh (`packages/core/src/scene/mesh.ts`)

- For every non-air cell (air, cave_air, void_air, structure_void are skipped), the palette entry's models come
  from `blockStateModels` / `blockSolids` in the pack. They are translated to the cell, so one block is 16 model
  units.
  - Unknown blocks are skipped and named once each in `warnings`.
  - Per-palette-entry work (models, quads in block space, occlusion) is computed once and reused for every cell.
- **Face culling:** a face with a `cullface` direction is dropped when the neighbour in that direction occludes
  it.
  - A palette entry occludes when its models include an element covering the full 0–16 cube and every texture on
    that element is fully opaque.
  - Cutout and translucent blocks (glass, leaves, ice) also hide faces between identical neighbours, like the
    game's `skipRendering`.
- **Shading:** the game's directional face shade is baked into the vertex colour: up 1.0, down 0.5, north/south
  0.8, east/west 0.6. Faces with `shade: false` stay at 1.0. The scene is drawn unlit (`MeshBasicMaterial`), so the
  item's lights neither darken nor double-shade it.
- **Translucency:** faces with translucent textures go into a second mesh group, drawn after the opaque group with
  depth write off.
- **Wire format** (compact, because scenes are large):
  ```ts
  interface SceneWire {
    size: [number, number, number]; origin: [number, number, number];
    atlas: { png: string /* base64 */; width: number; height: number };
    groups: { opaque: Buffers; translucent: Buffers };
    warnings: string[];
  }
  // Buffers: base64 typed arrays, 4 vertices per quad, two triangles per quad implied by the index pattern
  //   position: Int16 ×3 (model units, relative to the origin block's corner; ±256 blocks × 16 fits)
  //   uv:       Uint16 ×2 (atlas UV × 65535)
  //   color:    Uint8 ×4 (RGB = tint × shade, A = 255)
  ```

## Fluids (phase 2)

- Water and lava cells, and every cell whose state has `waterlogged=true`, get a fluid surface.
- **Heights:**
  - a level-N fluid is (8 − N)/9 high, so a source (level 0) is 8/9;
  - a fluid with the same fluid above it is a full 16/16;
  - each top corner is the average of the heights of the four cells around that corner, as in the game.
- **Faces:** the top is always drawn unless the same fluid is above. A side is drawn unless the neighbour is the
  same fluid or occludes that face.
- **Textures:** `block/water_still` and `block/lava_still` on top; `water_flow` and `lava_flow` on the sides.
  Water is translucent and tinted; lava is opaque. Flow direction is not used: textures are not rotated.

## Tinting (phase 2)

One default biome: plains (temperature 0.8, downfall 0.4), read from the pack's `colormap/grass.png` and
`colormap/foliage.png` the same way `tints.ts` does for items.

| Blocks | Colour |
|---|---|
| grass_block, short/tall grass, fern, large_fern, sugar_cane, potted fern, … | grass colormap |
| oak, jungle, acacia, dark_oak and mangrove leaves, vine | foliage colormap |
| birch_leaves | `0x80A755` |
| spruce_leaves | `0x619961` |
| water, water cauldron, waterlogged | `0x3F76E4` |
| lily_pad | `0x208030` |
| redstone_wire | by `power` (the game's 16-step ramp) |
| melon_stem, pumpkin_stem | by `age` |

The table lives in `scene/block-tints.ts`. A tinted face (`tintindex` ≥ 0) of a block not in the table is drawn
untinted, with one warning per block.

## Block entities (phase 3)

- Each block entity at a cell is drawn by reusing the special-model code in `special.ts`, the same code that draws
  these blocks as items. The block's facing and rotation states and the block entity's NBT feed it:

| Block | From the state / NBT |
|---|---|
| chest, trapped_chest, ender_chest | `facing`, `type=left/right` → double chest halves |
| *_bed | `facing`, `part=head/foot`, colour from the block id |
| *_sign, *_wall_sign, *_hanging_sign, *_wall_hanging_sign | `rotation` / `facing`; text not drawn |
| *_banner, *_wall_banner | `rotation` / `facing`; NBT `patterns` |
| skulls and heads (wall and floor) | `rotation` / `facing`; player heads use NBT `profile` textures when present (via `skins.ts`), Steve otherwise |
| *shulker_box | `facing`; colour from the block id |
| decorated_pot | `facing`; NBT `sherds` |
| bell, conduit, copper golem statues | `facing` / `attachment` |

- The game's block entity renderers (e.g. `ChestRenderer`, `BedRenderer`) are checked with `javap` against the
  client jar for each transform, like the earlier entity work.
- Block entities with no special model (for example furnace, hopper, barrel) need nothing more: they render from
  their blockstate in phase 1.

## Viewer (`packages/viewer`)

- `api/` backdrop picker: after the built-in options it lists one **Scene: <name>** option per entry in
  `GET /api/scenes?pack=`. The list refreshes when the pack changes. A selected scene that no longer exists falls
  back to `sky`.
- `scene/scene-backdrop.ts`: fetches the mesh, decodes the buffers into a `BufferGeometry` per group, and adds it to
  the three.js scene outside `displayRoot`.
  - Scale: one block = one world unit, the same size as the item's 16-unit model cube.
  - Position: the origin block's centre is at the orbit centre.
  - The scene is aligned to world axes. It is not turned by the item's display transform.
  - The camera's far plane grows to fit the scene's bounding box; `maxDistance` is unchanged.
  - The sky colour stays as the clear colour behind the scene.
- Disposal follows `scene/dispose.ts`: the old scene is freed when the backdrop changes or the pack reloads.
- Loading shows the existing preview spinner; errors are logged to the playground's console panel.

## Testing

- **core** (vitest):
  - NBT: one test per tag type, gzip, the depth limit, truncated input.
  - schem: v2 and v3 fixture files made with WorldEdit (small, committed under `test/fixtures/`), the offset →
    origin rule, varint data over 127 palette entries, rejection of legacy `.schematic`.
  - mesh: culling between two stone blocks, glass next to glass, stone next to glass, `shade: false`, quads
    counted for a 3×3×3 cube, an unknown block giving a warning.
  - Phase 2: source and flow heights, corner averaging, waterlogged stairs, the tint table.
  - Phase 3: one test per block entity family (placed quads' bounds and textures).
  - Vanilla-dependent tests skip without `.cache`, as today.
- **server**:
  - the upload route's auth, size limits, `BAD_SCENE`, store and replace, and scenes surviving a pack upload;
  - the list route;
  - the mesh route: ETag, a pack change moving the ETag, `UNKNOWN_SCENE`, `SCENE_TOO_COMPLEX`.
- **plugin**: `SceneUploader` (request shape, retries, refusals), directory search order, name validation.
- **e2e** (Playwright): upload a fixture scene through the API, pick **Scene: test** in the playground, and assert
  that canvas pixels behind the item are no longer the sky colour.
