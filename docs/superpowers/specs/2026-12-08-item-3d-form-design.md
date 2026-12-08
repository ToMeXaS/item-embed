# Item 3D form (2D/3D toggle) — design

Date: 2026-12-08 · Status: approved in chat, awaiting spec review

## Goal

Some items are flat sprites in Minecraft's inventory but have a natural 3D form. Let embedders and the
playground choose between the two. **First version: armour only.** Humanoid armour (helmets, chestplates,
leggings, boots, turtle shell, Nexo/custom equipment) and elytra can be shown in 3D as the floating armour
pieces, as worn, with no body inside.

Out of scope, possible later sub-projects:
- boats, minecarts and other entity models;
- special-model items (chests, shields, beds, banners, heads, tridents…), which still use a placeholder cube;
- horse, wolf and llama body armour, which need animal geometry. They stay 2D-only for now.

## Behaviour

- `form` is `2d` (default) or `3d`. Default `2d` keeps every existing embed, mesh and icon URL unchanged.
- `form=3d` on an item **with** a 3D form returns the floating armour mesh.
- `form=3d` on an item **without** one returns the normal (2D) render plus a `NO_3D_FORM` warning, never an
  error. The embed reports warnings through `mcr:loaded`, as today.
- Any other `form` value returns 400 `BAD_REQUEST`.

## Core

### `supportsForm3d(pack, itemId, components = {}): boolean`

This is true when `armourSlotOf(pack, itemId, components)` finds a slot. That function tries `resolveEquipment`
for helmet, chestplate, leggings and boots in turn. It returns the first slot that resolves to an `assetId`
whose equipment asset exists **and** has layers of a type in `SLOT_LAYER_TYPES[slot]` (humanoid,
humanoid_leggings, wings). Items such as carved pumpkins (equippable, no asset) and horse armour (only
`horse_body` layers) are therefore false.

### `renderItem(pack, itemId, { …, form })`

When `form === '3d'` and the item has a slot, it runs `armourItemMesh`. Otherwise it runs the existing path,
adding a `NO_3D_FORM` warning if `form === '3d'`.

`armourItemMesh` returns an ordinary `ItemMesh`:

1. **Pieces.** Build the armour quads the same way `renderPlayer` builds one armour slot: equipment layers with
   dye tints, the trim layer with `TRIM_INFLATE`, wings for elytra, and `equipmentRef` 64×32 UV mapping.
   Factor that slot-building code out of `renderPlayer` into a shared function so both paths stay identical.
2. **Pose.** Place each bone's quads at its rest-pose position: the pivot plus the bone-local offset, standing,
   with arms down. The result is one quad list in player space.
3. **Coplanar.** Run `separateCoplanar` across pieces in draw order, as `renderPlayer` does.
4. **Fit.** Map player space into item model space (0–16). Translate the bounding-box centre to (8, 8, 8) and
   scale uniformly by `min(1, 16 / largest extent)`.
5. **Orientation.** The front of the armour (the player's face side) must face the default viewer camera.
   Unit tests pin this down; see Tests.
6. **Display transforms.**
   - `gui`: rotation [30, 225, 0], scale 0.625, matching vanilla block items.
   - `ground` and `fixed`: front-facing, scale 0.5 and 1.
   - `thirdperson_*`, `firstperson_*` and `head`: omitted (identity).
   - `guiLight`: `side`.
7. **Other fields.**
   - `glint`: from the components, as usual.
   - `item`: the item id.
   - `resolvedModels`: `['equipment:<assetId>']`.
   - `warnings`: from equipment resolution and trims.

Because the output is an `ItemMesh`, the rest needs no special-casing: the icon rasterizer (`itemIcon` with
`form`), the wire format and the embed.

### `itemIcon(pack, id, components, { size, form })`

With `form: '3d'` and a 3D form, `itemIcon` rasterizes `renderItem(..., { form: '3d' })`. Otherwise it behaves as
today.

## Server

- `GET /api/item/mesh` and `GET /api/item/:id/icon.png` accept `form=2d|3d`. Any other value returns 400
  `BAD_REQUEST`. `form` is part of both canonical cache keys.
- New `GET /api/item/:id/info?pack=…&components=…` returns `{ "id": "<ns:id>", "form3d": boolean }`.
  - Cache headers follow the pack's policy, like the other item routes.
  - An unknown item returns 404 `UNKNOWN_ITEM`.

## Viewer

- **Embed** (`/embed`): reads `form` from its URL and forwards it to the mesh request. No other change.
- **Playground** (`/api`):
  - A two-option "2D / 3D" segmented control in the item options.
  - It is visible only when `/api/item/:id/info` says `form3d: true` for the selected item, with the current
    pack and components.
  - When hidden, or when you switch to an item without a 3D form, `form` resets to `2d`.
  - State lives in `PlaygroundState`. `embedUrl` writes `form=3d` only when it is set, so default snippets stay
    unchanged.
  - The player view ignores `form`.
- Grid icons stay 2D, matching Minecraft's inventory.

## Tests (TDD)

### Core, fixture pack

- A chestplate with `form: '3d'` produces quads for body, arm_r and arm_l pieces. All positions lie within
  [0, 16] after fitting, and the box is centred at 8 within ±0.5.
- Orientation. Rasterize the gui icon of a fixture chestplate textured red on its front texels and blue on its
  back. The icon centre is red.
- Dyed leather carries its tint. A trim adds quads.
- An elytra produces wing quads.
- A sword with `form: '3d'` produces the same quads as 2D plus a `NO_3D_FORM` warning.
- `supportsForm3d`:
  - true for vanilla-table armour, naming-convention custom armour and an explicit `equippable` asset;
  - false for a sword, a carved pumpkin (equippable, no asset) and horse armour.
- `renderPlayer` output is unchanged by the refactor (existing tests).

### Core, vanilla sweep

Every item for which `supportsForm3d` is true renders a non-empty 3D icon. The sweep asserts that the list
includes `diamond_chestplate`, `leather_boots`, `turtle_helmet` and `elytra`.

### Server

- `form=3d` changes the mesh and the ETag.
- `form=xyz` returns 400.
- The icon route honours `form`.
- `/info` returns true for a chestplate, false for a stick, and 404 for an unknown item.

### e2e, Chromium and Firefox

- Pick `diamond_chestplate` and click 3D. The snippet contains `form=3d` and the embed logs `mcr:loaded`.
- Pick `stick`. The toggle is hidden.

### Visual check

Screenshots of vanilla diamond, leather (dyed) and trimmed armour, elytra, and the Nexo forest set in 3D, in
the playground.
