# Minecraft Item Renderer — Design

Date: 2026-12-07
Status: Approved in brainstorming, pending spec review

## Goal

An embeddable 3D viewer and API for Minecraft **1.21.11** items, in the spirit of
skins.cstema.lt/api (CS2 skins): other sites drop in an `<iframe>`, choose the item
with URL parameters, and drive it with `postMessage`. A server-side PNG endpoint
follows later on the same rendering core.

## Decisions

| Topic | Decision |
|---|---|
| Consumers | Interactive 3D embed first; PNG endpoint later, sharing the core |
| Assets | Vanilla 1.21.11 client jar downloaded from Mojang at build/deploy time (never committed), plus server-registered resource packs layered on top |
| v1 item state | Base items + the item-definition dispatch system and common visual components; `special` models deferred |
| Hosting | Single Node.js server, Docker |
| Approach | Custom TypeScript core (no DOM/WebGL) + three.js viewer |

## Architecture

pnpm monorepo, TypeScript throughout.

```
packages/
  core/      pure TS: pack loading, item definitions, models, mesh output
  viewer/    three.js embed page (Vite), URL params + postMessage
  server/    Node (Fastify): serves viewer, packs, API; Dockerfile
scripts/
  fetch-vanilla.ts   downloads the 1.21.11 client jar via Mojang's version manifest, extracts assets
```

### core

Runs in Node and the browser; no DOM or WebGL dependencies.

- **`Pack`** — read-only virtual filesystem over a directory or zip. Packs are layered
  (`myserver → vanilla`); a lookup falls through layers in order, like Minecraft's
  resource pack stack.
- **`ItemDefinitionEvaluator`** — input: item id + render-relevant components. Reads
  `assets/<ns>/items/<id>.json` and evaluates `model`, `composite`, `condition`,
  `select`, `range_dispatch`, `empty`. Output: a list of `{ modelRef, tints[] }`.
  Tint sources: `constant`, `dye`, `potion`, `custom_model_data`, `firework`, `map_color`,
  `grass`, `team` (team falls back to its default). A `special` model yields an
  `UNSUPPORTED_SPECIAL` placeholder.
  The item's `item_model` component replaces the item id used for the definition lookup.
- **`ModelResolver`** — resolves a model's parent chain (max depth 32, cycle detection),
  merges `textures`, `elements`, `display`, and resolves `#texture` references.
- **`MeshBuilder`** — converts elements to quads (with rotation, UV, face tintindex)
  and extrudes `item/generated` layers into per-pixel geometry (front/back faces plus
  edge faces only where a transparent neighbour exists). Packs used textures into an
  atlas.
  Output:
  ```ts
  interface ItemMesh {
    quads: Quad[];            // positions, uvs, normal, tintIndex, layer
    atlas: { png: Uint8Array; width: number; height: number };
    tints: number[];          // resolved RGB per tintindex
    glint: boolean;
    display: Record<DisplayContext, Transform>;
    warnings: Warning[];
  }
  ```

### Render-relevant components (v1)

`dyed_color`, `custom_model_data`, `item_model`, `trim`, `damage`, `max_damage`,
`potion_contents`, `charged_projectiles`, `enchantments`, `enchantment_glint_override`.
Anything else is ignored. The set of properties the evaluator can read
(e.g. `damaged`, `broken`, `charge_type`, `trim_material`, `use_duration`) is derived from
these components, and from viewer state where the item has no component (`use_duration`
for the bow pull comes from a `use` viewer option).

### viewer

- Builds three.js meshes from `ItemMesh`; nearest-neighbour texture filtering.
- Applies the model's `display` transform for the chosen context.
- Enchantment glint as an animated shader overlay.
- Orbit controls, auto-rotate, transparent or solid background.
- Parent-page API via `postMessage` (see below).

### server (Fastify)

- `GET /embed/` — the viewer page.
- `GET /api/item/:id/mesh?components=…&pack=…` — resolved `ItemMesh` as JSON
  (atlas base64 PNG).
- `GET /api/items?pack=…` — item ids in a pack.
- `GET /api` — documentation page (quick start, playground, parameter tables).
- Later: `GET /render/:id.png` — Puppeteer renders the viewer page headless.

Resolution happens server-side so embeds never download a whole pack.

## Embed API

### URL parameters on `/embed/`

| Param | Example | Default |
|---|---|---|
| `item` | `minecraft:diamond_sword` (namespace optional) | required |
| `components` | URL-encoded SNBT or JSON, e.g. `{dyed_color:16711680}` | none |
| `pack` | registered pack id | `vanilla` |
| `display` | `gui`, `ground`, `fixed`, `head`, `thirdperson_righthand`, `firstperson_righthand`, `none` | `gui` |
| `auto_rotate` | `0`, `1`, or speed number | `1` |
| `glint` | `auto`, `on`, `off` | `auto` |
| `bg` | `transparent` or hex colour | `transparent` |
| `ui` | `0` / `1` (reset button, display picker) | `0` |
| `lighting` | `item` (in-game GUI lighting) or `studio` | `item` |
| `use` | bow/crossbow use progress 0–1 | `0` |

### Messages to the embed (namespaced `mcr:`)

- `mcr:set { item?, components?, pack?, display?, ... }` — change without reload.
- `mcr:resetView`
- `mcr:screenshot { id?, size? }` — replies `mcr:screenshot { id, dataUrl }`.

### Messages from the embed

- `mcr:ready`
- `mcr:loaded { item, resolvedModels }`
- `mcr:error { code, message }` — codes: `UNKNOWN_ITEM`, `BAD_COMPONENTS`,
  `PACK_NOT_FOUND`, `UNSUPPORTED_SPECIAL`, `INTERNAL`.

## Packs

- Registered by the operator: files in the server's `packs/` directory (folder or zip),
  listed in config with an id and parent layer (default `vanilla`).
- No arbitrary pack URLs in v1 (SSRF / zip-bomb risk). Remote packs may come later
  behind an allowlist.
- Indexed at startup; each pack's content hash is part of every cache key.

## Data flow

1. Viewer parses URL params → `GET /api/item/<id>/mesh?...`.
2. Server parses components (size cap 8 KB), keeps render-relevant ones, normalises to
   a canonical key.
3. Core: item definition → model refs → resolved models → `ItemMesh`.
4. Response cached in an in-memory LRU keyed by `(packId, packHash, itemId, canonicalComponents)`;
   sent with `ETag` and `Cache-Control: public, max-age=86400`.
5. Viewer builds the scene, applies display transform, posts `mcr:loaded`.

## Error handling

| Situation | Result |
|---|---|
| Unknown item | `404 UNKNOWN_ITEM` |
| Unparseable / oversized components | `400 BAD_COMPONENTS` |
| Unknown pack id | `404 PACK_NOT_FOUND` |
| Missing texture | Render the magenta/black checkerboard (as the game does), add a warning |
| `special` model | Placeholder cube, `UNSUPPORTED_SPECIAL` warning |
| Parent chain cycle / depth > 32 | `500 INTERNAL` with the model path in the message, logged |

The server returns errors as `{ code, message }`; the viewer forwards them as `mcr:error`.

## Testing

- **core (Vitest)** against real vanilla 1.21.11 assets extracted by `fetch-vanilla`;
  suites skip with a clear message when assets are absent.
  - Evaluator: leather helmet + `dyed_color` tint; crossbow with arrow vs firework;
    bow pull stages via `use`; `custom_model_data` on a fixture pack; armour trims;
    `item_model` override; damaged/broken states.
  - ModelResolver: parent chains, texture refs, cycle detection.
  - MeshBuilder: extruded `stick` quad count matches its opaque pixels.
  - Sweep: every vanilla item resolves without throwing; every non-`special` item yields
    a non-empty mesh.
- **server**: Fastify `inject` tests for each endpoint and error code.
- **viewer**: Playwright smoke test — load `/embed/?item=diamond_sword`, wait for
  `mcr:loaded`, request `mcr:screenshot`, assert the image is non-blank.
  Golden-image comparison deferred to the PNG milestone.

## Milestones

1. **Core** — packs, fetch script, ModelResolver, MeshBuilder, base items.
2. **Item definitions** — full dispatch evaluator, tints, trims, damage, bow/crossbow states.
3. **Viewer + server** — embed page, mesh endpoint, postMessage API, `/api` docs page, Dockerfile.
4. *(Later)* PNG endpoint; special models (player heads → banners/shields → rest);
   player model holding items.

v1 = milestones 1–3.

## Out of scope for v1

`special` models, arbitrary remote pack URLs, PNG endpoint, animated textures
(`.mcmeta` animation renders frame 0), player model integration.
