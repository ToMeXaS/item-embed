# Worn Armour & Player View — Design

Date: 2026-12-07
Status: Approved in brainstorming, pending spec review
Builds on: `2026-12-07-minecraft-item-renderer-design.md` (item renderer, packs, URL-backed packs)

## Goal

Show armour as worn: a skinned Minecraft player wearing helmet/chestplate/leggings/boots (or elytra) and
holding items in both hands, from vanilla or custom packs (e.g. Nexo), in the same embed and API.

## Decisions

| Topic | Decision |
|---|---|
| Subject | Player body with a real skin; elytra included; animal armour (horse/wolf/llama) later |
| Skins | Username or UUID (Mojang API) **and** allowlisted skin URL; default Steve/Alex fallback |
| Item → armour layer | Explicit `equippable` component wins; else built-in vanilla table; else naming convention `<ns>:<name>_<slot>` → equipment `<ns>:<name>` if that file exists |
| Scope extras | Held items in main hand and off hand; poses and capes later |
| Approach | Server builds the whole player in core (`renderPlayer`), viewer renders parts; same pipeline as items |

## Core

### Pack loading

`equipment/` joins `items|models|textures` in both the vanilla fetch filter (`scripts/fetch-vanilla.ts`) and the
untrusted-zip filter (`loadPackFromZip`). Re-run `pnpm fetch-vanilla --force` after the change.

### Coordinate space

Parts are emitted in pixels (1/16 block), Y up, model origin at the feet centre, matching item meshes'
conventions (viewer divides by 16). Each part has a bone name and a pivot so later poses only rotate bones.

Bones: `head`, `body`, `arm_r`, `arm_l`, `leg_r`, `leg_l`, `wing_r`, `wing_l`.

### `player/model.ts` — humanoid boxes

Minecraft box UV unwrapping (`texture offset` + box size → six faces) on a 64×64 skin:

| Bone | Box (w×h×d) | Base UV | Overlay UV (inflate 0.25) |
|---|---|---|---|
| head | 8×8×8 | (0,0) | hat (32,0) |
| body | 8×12×4 | (16,16) | jacket (16,32) |
| arm_r | 4×12×4 (slim 3×12×4) | (40,16) | sleeve (40,32) |
| arm_l | 4×12×4 (slim 3×12×4) | (32,48) | sleeve (48,48) |
| leg_r | 4×12×4 | (0,16) | pants (0,32) |
| leg_l | 4×12×4 | (16,48) | pants (0,48) |

Legacy 64×32 skins: no overlays except the hat; left arm/leg reuse the right's UVs mirrored.

### `player/equipment.ts` — equipment assets

- Reads `assets/<ns>/equipment/<id>.json` (`layers.<type>[] = { texture, dyeable?: { color_when_undyed? }, use_player_texture? }`).
- Layer texture `ns:path` → `assets/ns/textures/entity/equipment/<type>/<path>.png`.
- Dyeable layers are tinted with the item's `dyed_color`, else `color_when_undyed`, else white; non-dyeable layers are
  untinted. Multiple layers per type are drawn in order (e.g. leather + leather_overlay).
- Armour geometry (64×32 equipment texture, same UV origins as the skin's base layer):

| Slot | Layer type | Bones (inflate) |
|---|---|---|
| helmet | `humanoid` | head (1.0) |
| chestplate | `humanoid` | body, arm_r, arm_l (1.0) |
| leggings | `humanoid_leggings` | body, leg_r, leg_l (0.5) |
| boots | `humanoid` | leg_r, leg_l (1.0) |
| chestplate = elytra | `wings` | wing_r, wing_l: vanilla elytra wing box 10×20×2 at UV (22,0), standing rotation; exact pivots/angles verified against the game during implementation |

### `player/trims.ts` — armour trims

`trim: { material, pattern }` on a worn piece adds a layer:
`textures/trims/entity/<humanoid|humanoid_leggings>/<pattern path>.png`, recoloured by swapping the colours of the
key palette `textures/trims/color_palettes/trim_palette.png` for `color_palettes/<material>.png` (the
`<material>_darker` palette when the material matches the armour's own material, as in vanilla).

### `player/equippable.ts` — which layer an item wears

1. `equippable` component on the slot (`{ slot, asset_id }`) — explicit, always wins (`slot` must match).
2. Vanilla table: `leather|chainmail|iron|diamond|netherite|copper_*` → `minecraft:<material>`;
   `golden_*` → `minecraft:gold`; `turtle_helmet` → `minecraft:turtle_scute`; `elytra` → `minecraft:elytra`.
3. Convention: `<ns>:<name>_<helmet|chestplate|leggings|boots>` → `<ns>:<name>`; `<ns>:<name>_elytra` →
   `<ns>:<name>_elytra` — only if `assets/<ns>/equipment/<id>.json` exists in the pack.
4. No match → piece not worn, warning `NOT_EQUIPPABLE`.

### `player/render.ts` — `renderPlayer`

```ts
renderPlayer(pack, {
  skin: { image: RGBAImage; slim: boolean },
  slots: Partial<Record<'helmet'|'chestplate'|'leggings'|'boots'|'mainhand'|'offhand', { item: string; components: Components }>>,
}): PlayerMesh
```

- `PlayerMesh = { parts: PlayerPart[]; held: HeldItem[]; atlas; warnings }`
  - `PlayerPart = { name; bone; pivot: Vec3; quads: MeshQuad[]; glint: boolean }` — one part per skin layer and per armour
    layer/bone (`glint` from that piece's enchantments / `enchantment_glint_override`).
  - `HeldItem = { slot: 'mainhand'|'offhand'; bone: 'arm_r'|'arm_l'; transform; mesh: ItemMesh }` — `renderItem` with
    `display: thirdperson_righthand|lefthand`, placed on the hand per vanilla's held-item layer (offsets verified during
    implementation).
- Skin, equipment, trim and item textures share one atlas.

## Server

### `GET /api/player/mesh`

| Param | Example | Notes |
|---|---|---|
| `pack` | `nexo` | default `vanilla` |
| `skin` | `Notch` / UUID / `https://textures.minecraft.net/texture/…` | optional |
| `model` | `auto` \| `classic` \| `slim` | `auto` = profile metadata; URLs default `classic` |
| `helmet`, `chestplate`, `leggings`, `boots`, `mainhand`, `offhand` | `nexo:forest_helmet` | elytra goes in `chestplate` |
| `<slot>_components` | `{trim:{material:gold,pattern:sentry}}` | SNBT or JSON, ≤ 8192 chars; may include `equippable` |

Response: `PlayerMeshJson` (wire type in `@mcr/core/wire`, binary fields base64) plus
`skin: { source: 'default'|'mojang'|'url'; model: 'classic'|'slim' }`.

### Skin resolution (`skins.ts`)

1. No `skin` → vanilla default skin (`textures/entity/player/wide/steve.png`, `slim/alex.png` when `model=slim`).
2. Username `^[A-Za-z0-9_]{1,16}$` → `api.mojang.com/users/profiles/minecraft/<name>` → UUID →
   `sessionserver.mojang.com/session/minecraft/profile/<uuid>` → base64 `textures` → SKIN url + `metadata.model`.
3. UUID (32 hex, dashes optional) → session server directly.
4. URL → `https:` only, host on the allowlist (default `textures.minecraft.net`; extend with `SKIN_HOSTS`), redirects
   to non-allowlisted hosts refused; else `400 BAD_SKIN`.
5. Image: PNG ≤ 1 MB, 64×64 or 64×32; otherwise default skin.
6. Any lookup/download failure → default skin + warning `SKIN_FALLBACK`.

Outbound limits: only Mojang hosts + allowlisted skin hosts; ≤ 4 concurrent Mojang requests; 5 s timeouts.
Caches: profiles 10 min, unknown names 1 min (negative cache), skin images by URL (LRU).

### Caching

Mesh cache key: `(pack id, pack hash, skin image sha1, model, slots + canonical components)`.
`Cache-Control`: username-based skin → `public, max-age=300`; otherwise the item rules (1 day; `no-cache` for
URL-backed packs). ETag as for items.

### Errors

| Situation | Result |
|---|---|
| Unknown item in a slot | `404 UNKNOWN_ITEM` (message names the slot) |
| Bad `<slot>_components` | `400 BAD_COMPONENTS` (names the slot) |
| Skin URL not allowed | `400 BAD_SKIN` |
| Item not wearable in that slot / no equipment match | rendered without it, warning `NOT_EQUIPPABLE` |
| Missing equipment file / texture | checkerboard on that layer, warning `MISSING_TEXTURE` |
| Skin lookup/download failure | default skin, warning `SKIN_FALLBACK` |

## Viewer

- `buildPlayerObject(PlayerMeshJson, atlas)`: a three.js group per bone at its pivot; parts added to their bone;
  held items built with the existing item builder and attached to `arm_r` / `arm_l` with their transforms.
- Per-part glint with the existing glint shader.
- Embed: `view=player` + the endpoint's params; `mcr:set` accepts them; default camera frames the whole body,
  three-quarter front. Orbit / auto-rotate / bg / screenshot / reset unchanged.
- Playground: "Player" tab (skin, model, slot inputs with pack-aware autocomplete, per-slot components).

## Testing

- Core unit: box UV unwrapping vs known skin pixels; slim arms; 64×32 legacy mirroring; armour inflation per slot;
  dyeable tint + overlay layer; trim palette swap (incl. `_darker`); every equippable rule incl. no-match.
- Core vanilla: every vanilla helmet/chestplate/leggings/boots + elytra resolves to existing equipment textures with
  no warnings.
- Core Nexo-shaped fixture: `nexo:forest_*` armour resolves to `nexo:forest` via the convention.
- Server: Mojang lookups mocked (found, unknown, 429, slim); skin host allowlist + redirect refusal; size/dimension
  checks; cache headers; cache key includes skin hash.
- E2E: `view=player` default skin + full Nexo forest set + sword → screenshot with expected colours present;
  controller visual check.

## Milestones

1. Core body + skin parts.
2. Equipment, trims, equippable rules (+ `equipment/` loading).
3. Held items.
4. Server endpoint + skin resolution.
5. Viewer, embed, playground tab.
6. E2E + docs.

## Out of scope

Poses, capes, animal armour (horse/wolf/llama/happy ghast bodies), player-head skins on helmets, shader-based
custom armour, `use_player_texture` layers beyond drawing the skin.
