# More 3D forms (vehicles, entities, placed blocks, furniture): design

Date: 2026-12-09 · Status: approved in chat, awaiting spec review

## Goal

`form=3d` (see `2026-12-08-item-3d-form-design.md`) only covers armour and elytra so far. This extends it to every
item whose in-game form is 3D but whose inventory icon is flat:

- **Vehicles:**
  - boats, chest boats and bamboo rafts;
  - every minecart (plain, chest, furnace, TNT, hopper, command block).
- **Other entities:**
  - armor stand and end crystal;
  - item frame and glow item frame;
  - painting.
- **Placed blocks:** items that place a block and have a flat icon:
  - doors, with both halves;
  - standing signs and hanging signs (block models in 26.x);
  - cauldron, brewing stand, hopper, cake, flower pot, bell, lantern, campfire, repeater, comparator, candles,
    iron bars, chain, saplings, flowers and the like.
- **Nexo furniture:** when a furniture's placed model differs from its inventory icon, show the placed model.

Items whose icon is already 3D (cube blocks, chests, shulker boxes, beds, banners, heads, shields) get no 3D form;
their 2D/3D toggle stays disabled, as today.

Out of scope:
- animal body armour (horse, wolf, llama), which needs animal geometry;
- poses and animation: the armor stand is in its default pose, the end crystal is drawn without its spin;
- placed variants beyond the default state: no rotations, open doors or lit lanterns;
- `ModelEngine` furniture, which Nexo renders outside item models.

## Behaviour

These stay as they are: the `form` parameter, its default (`2d`), `NO_3D_FORM` for items without a 3D form, and
400 for bad values.

- `supportsForm3d` and `/api/item/:id/info` (`form3d`) are true for every item with a 3D source below.
- Mesh, icon and embed URLs with `form=3d` render the 3D form.
- A missing texture or model gives the usual `MISSING_TEXTURE` / `MISSING_MODEL` warning; the rest still draws.

## 3D sources

Core picks the first source that applies, in this order:

1. **Armour:** unchanged (`armourSlotOf`).
2. **Placed furniture:** a manifest item with a `placed` entry (see Manifest).
3. **Entity:** the item is in the item → entity table.
4. **Placed block:** the item places a block (block data), its own item model is flat, and the block's default
   state draws at least one face.
   - "Flat" means the item model resolves to `builtin/generated`, as `ModelResolver` reports through
     `generated`.

A new module, `packages/core/src/form3d-sources.ts`, decides this and exposes the following.

```ts
type Form3dSource =
  | { kind: 'armour'; slot: ArmorSlot; assetId: string }
  | { kind: 'furniture'; placed: PlacedItem }
  | { kind: 'entity'; entity: EntityForm }
  | { kind: 'block'; block: string; state: Record<string, string>; tall: boolean };

function form3dSource(pack, itemId, components, manifestItem?): Form3dSource | undefined;
```

- `supportsForm3d` becomes `form3dSource(...) !== undefined`.
- `renderItem(..., { form: '3d' })` dispatches on `kind`. Each kind builds quads in model units (0–16 = one block)
  and hands them to the shared fit and display step below.

### Entity table

The table lives in `packages/core/src/entity-forms.ts`. Each entry gives the extracted entity model(s), its
texture, and any block it carries.

| Items | Model | Texture |
|---|---|---|
| `<wood>_boat` (oak, spruce, birch, jungle, acacia, dark_oak, mangrove, cherry, pale_oak) | `boat` | `entity/boat/<wood>` |
| `<wood>_chest_boat` | `chest_boat` | `entity/chest_boat/<wood>` |
| `bamboo_raft` | `raft` | `entity/boat/bamboo` |
| `bamboo_chest_raft` | `chest_raft` | `entity/chest_boat/bamboo` |
| `minecart` | `minecart` | `entity/minecart/minecart` |
| `chest_minecart`, `furnace_minecart`, `tnt_minecart`, `hopper_minecart`, `command_block_minecart` | `minecart`, plus the block (see below) | `entity/minecart/minecart` |
| `armor_stand` | `armor_stand` | `entity/armorstand/armorstand` |
| `end_crystal` | `end_crystal` (with base) | `entity/end_crystal/end_crystal` |
| `item_frame`, `glow_item_frame` | the block models `block/item_frame`, `block/glow_item_frame` | from the model |
| `painting` | built from the variant's size: 1 px deep, front = motif, back and edges = `painting/back` | `painting/<variant>` |

Notes on the table:
- **Minecart blocks:** the block is placed as `AbstractMinecartRenderer` does:
  - scale 0.75, translate (−0.5, (offset − 8)/16, 0.5), rotate 90° about Y;
  - the offset is 8 for the chest, 1 for the hopper and 6 for the others;
  - the cart model is then drawn under scale (−1, −1, 1).

  The block is drawn as that block's item model (chest, furnace, tnt, hopper, command_block), which is the
  block's shape.
- **Paintings:**
  - The variant comes from the `painting/variant` component, default `minecraft:kebab` (1×1).
  - Sizes come from the data pack's `painting_variant` registry, extracted with the block data.
- **Texture paths and factory names:** the exact texture paths and model factory names are checked against the
  26.3 client during planning. The extractor fails loudly if a factory is missing.

### Placed blocks

The block's models come from `assets/<ns>/blockstates/<block>.json`, so resource packs can override them.

- **`variants`:** take the variant whose key matches the default state. Every `prop=value` in the key must match;
  `""` matches any state. For a list of models, use the first.
- **`multipart`:** include every part whose `when` matches the state, supporting `OR`, `AND` and `a|b` values.
- **Rotation and uvlock:** apply each model's `x`/`y` rotation (multiples of 90° around the block centre). Apply
  `uvlock` as Minecraft does for those rotations.
- **Tall blocks** (`tall: true`, i.e. the block has a `half` property with `lower`/`upper`): draw the `half=lower`
  state at y 0–16 and the `half=upper` state at y 16–32.

### Placed furniture

1. Render the base item with `placed.components`, not the item's own components, in the `placed.display` context
   (default `fixed`).
2. Bake that display transform, then `placed.scale` and `placed.translation`, into the quads.
3. Fit and view them like the other kinds.

## Shared fit and view

This is the armour fit, extracted for reuse:
- centre the bounding box at (8, 8, 8);
- shrink, never grow, so the largest side is at most 16.

The new kinds get block-like display transforms (`FORM3D_DISPLAY`):
- `gui`: rotation [30, 225, 0], scale 0.625 (a vanilla block's inventory view);
- `ground`: scale 0.25;
- `fixed`: scale 0.5;
- `head`: rotation [0, 180, 0], scale 1.

Armour keeps `ARMOUR_DISPLAY`.

## Extraction (per Minecraft version)

- **`scripts/entity-models.mjs` / `Dump.java`:** add the layer factories for `boat`, `chest_boat`, `raft`,
  `chest_raft`, `minecart`, `armor_stand` and `end_crystal`. The output stays in `entity-models.json`.
- **Blockstates:** the vanilla download (`scripts/fetch-vanilla.ts`) and pack loading (`RENDER_PATH` in
  `packages/core/src/node.ts`) also keep `assets/*/blockstates/`.
- **New `scripts/block-data.mjs` plus `BlockData.java`:** like `CreativeOrder.java`, this loads the vanilla data
  pack and runs the game. For every `BlockItem` it writes:
  - the item id → block id;
  - the default state as `{ prop: value }`;
  - `tall` (the block has `DoubleBlockHalf`).

  It also writes every painting variant's size. The output goes to `packages/core/src/block-data.json` with a
  `version` field, as `entity-models.json` has.
- **Custom namespaces:** Nexo items are not `BlockItem`s in the vanilla game, so they only get furniture or
  armour forms.

## Manifest and plugin

- **Manifest item, new optional field:**

  ```ts
  placed?: {
    components: string;                    // SNBT of the placed item (item_model, …)
    display?: DisplayContext;              // default 'fixed'
    scale?: [number, number, number];      // default [1, 1, 1]
    translation?: [number, number, number]; // blocks; default [0, 0, 0]
  }
  ```

- **Validation:** `components` must parse; `display` must be a known context; numbers must be finite with
  |value| ≤ 16. A bad `placed` is a `BAD_MANIFEST` naming the item.
- **Compatibility:** manifests without `placed` are unchanged.
- **ItemEmbed plugin:**
  - For each Nexo item with a furniture mechanic (not ModelEngine), read the default placed item
    (`defaultPlacedItem()`) and the furniture properties (display transform, scale, translation).
  - Add `placed` only when the placed item's rendering components differ from the item's own, or the transform is
    not the default.
  - `ManifestEntry` gains the field; `manifestJson` writes it.

## Playground

- No new controls. The existing 2D/3D toggle becomes available for every item with a 3D source; `/info` already
  drives it.
- Grid icons stay 2D, as in the inventory.

## Testing

- **Core unit tests** with fixture packs:
  - block source: a variants blockstate, a multipart blockstate, rotation, and a tall block stacked to y 32;
  - entity source: a boat-like model with its texture, and a minecart with a block inside at the game's
    offset and scale;
  - painting size from the variant;
  - furniture source: `placed` components and transform baked in;
  - source order (armour first, then furniture, then entity, then block);
  - `form=3d` on a cube block still warns `NO_3D_FORM`.
- **Vanilla tests**, when the vanilla assets are present:
  - every item in the entity table renders in 3D with faces and no warnings;
  - so do a set of placed blocks (oak_door, cauldron, brewing_stand, cake, flower_pot, lantern, oak_sapling).
- **Manifest:** `placed` validation and resolution.
- **Plugin (Kotlin):** `manifestJson` writes `placed`; `placed` is left out when it equals the item's own look.
- **End to end:** in the playground, switching `oak_boat` and `oak_door` to 3D changes the preview (the embed
  reports `mcr:loaded` with no warnings).
