# ItemEmbed

Embeddable 3D viewer and API for Minecraft 26.4 items (the version is set in `minecraft-version.json`).

```html
<iframe src="https://YOUR-HOST/embed/?item=diamond_sword" width="320" height="320" style="border:0"></iframe>
```

Full reference: `/api` on a running server.

![The playground: a netherite sword picked from the creative-inventory grid](docs/screenshots/playground-item.png)

## Playground (`/api`)

The `/api` page is a playground and the API guide in one. Its first screen is the preview beside a
Minecraft-style creative inventory:

- **Item** and **Player** tabs switch between the item view and the player view.
- The inventory grid lists every item of the chosen resource pack, with search. In the player view, clicking an
  item puts it in its equipment slot; clicking a worn item again takes it off.
- The **resource pack** and **scene** pickers choose the pack and a schematic backdrop (see Scenes).
- The embed code for what you see updates as you go; copy it into your page.
- **How to use** below the playground is the guide to the embed parameters and the HTTP API.

![The player view: Steve in diamond and netherite armour holding a diamond sword](docs/screenshots/playground-player.png)

![How to use: the guide below the playground, with its section menu](docs/screenshots/how-to-use.png)

The playground is built for low-end PCs: the 3D view draws only when something changes and not at all off screen,
changes are sent to the embed in place instead of reloading it, and answers are compressed and cached.

## Embed parameters

| Parameter | Values (default first) |
| --- | --- |
| `item` | an item id (`diamond_sword`, `nexo:forest_hat`) |
| `components` | SNBT item components (`{enchantments:{sharpness:1}}`) |
| `pack` | `vanilla`, or a pack id from `packs/packs.json` |
| `display` | `gui`, `ground`, `fixed`, `head`, `thirdperson_righthand`, `thirdperson_lefthand`, `firstperson_righthand`, `firstperson_lefthand`, `on_shelf`, `none` |
| `form` | `2d`, `3d` (see 3D form) |
| `auto_rotate` | spin speed, `1`; `0` turns it off |
| `glint` | `auto`, `on`, `off` |
| `lighting` | `item`, `studio` |
| `bg` | `transparent`, or a hex colour (`1e1e1e`) |
| `use` | `0`…`1`: how far an item is used (a bow's pull) |
| `ui` | `1` shows a display picker and a reset-view button |
| `view` | `item`, `player` (see Player view) |

Drag to turn the item; shift+drag or right-drag moves it, and the wheel zooms to the cursor. A page can change an
embed without reloading it by posting `{ type: "mcr:set", ...params }` to the iframe.

## Develop

```bash
pnpm install
pnpm fetch-vanilla      # downloads the client jar (version from minecraft-version.json) from Mojang into .cache/ (not committed)
pnpm test               # unit tests (vanilla tests skip without the cache)
pnpm build && pnpm start
# http://localhost:3000/api
pnpm e2e                # Playwright browser tests (chromium + firefox)
```

## 3D form (`form=3d`)

`form=3d` shows an item's 3D form instead of its inventory look (`2d`). Items with one: worn armour and elytra,
boats, rafts and minecarts, armor stands, end crystals, item frames, paintings, placed blocks (doors with both
halves, signs, cauldrons...) and Nexo furniture's placed model. Others ignore it with a `NO_3D_FORM` warning.
`GET /api/item/<id>/info` reports whether an item has one (`form3d`).

Generated data is committed; regenerate it from the vanilla client jar (after `pnpm fetch-vanilla`) with
`pnpm entity-models` (entity models) and `pnpm block-data` (placed-block data), e.g. after a Minecraft version bump.

## Known limitations

- Special models drawn with the game's own entity models: heads and skulls, chests, shulker boxes, banners, shields,
  decorated pots, copper golem statues, tridents and conduits. Others (beds, signs...) render a placeholder with
  an `UNSUPPORTED_SPECIAL` warning.
- Glint and damage that come from an item's default components (`enchanted_book`, `nether_star`, `enchanted_golden_apple`; `max_damage`) must be passed explicitly via `components`.
- Animated textures show frame 0 (square frames are assumed).
- Potion colours need `custom_color`; firework, map and team tints use defaults.
- Packs listed in `packs.json` must list parents before children.
- Player view:
  - The player stands idle (the game's idle arm sway); no other poses, no capes or animal armour.
  - The arm is not raised when holding an item.
  - Held and head items are attached to the player root by a full matrix, not to their bone (future poses must re-parent them).
  - Vanilla also puts flat (`item/generated`) items on the head; here a flat helmet-slot item shows only via an explicit `equippable` or the vanilla armour table / naming convention.
  - Legacy 64×32 skins: the solid hat area is not cleared.

## Resource packs

See `packs/README.md`. Select one in an embed with `?pack=<id>`.

Each entry in `packs/packs.json` is a pack the ItemEmbed plugin uploads:

- `{ "id": "srv", "upload": { "tokenEnv": "SRV_UPLOAD_TOKEN" } }`: uploaded through the API with that token, by the
  ItemEmbed plugin (`plugins/itemembed`). This is how custom items get rendered. The plugin syncs after every Nexo
  pack generation and on `/itemembed sync`, and tells online players with `itemembed.admin` how it went.
  - Use `PUT /api/packs/srv` with a zip, or multipart `pack` + `manifest`.
  - Use `PUT /api/packs/srv/manifest` for the manifest alone.
  - Uploads are stored in `DATA_DIR` (default `.data/`).

An item manifest (`{ "version": 1, "items": [{ "id", "name", "base", "components", "hidden" }] }`) gives custom
items real ids and names: `item=nexo:forest_hat` works in embeds and the item list shows display names.

## Player view (worn armour)

```html
<iframe src="https://YOUR-HOST/embed/?view=player&skin=Notch&helmet=diamond_helmet&chestplate=elytra&mainhand=diamond_sword" width="320" height="320" style="border:0"></iframe>
```

- `skin`: username, UUID or a skin URL on an allowed host (`textures.minecraft.net`; add hosts with `SKIN_HOSTS=host1,host2`). Falls back to Steve/Alex with a `SKIN_FALLBACK` warning.
- Slots: `helmet`, `chestplate` (incl. elytra), `leggings`, `boots`, `mainhand`, `offhand`; per-slot `<slot>_components` (trims, dye, enchantments, `equippable`).
- Custom packs: `<ns>:<name>_<slot>` wears equipment asset `<ns>:<name>` (Nexo's convention), or pass `equippable:{slot:"chest",asset_id:"<ns>:<id>"}`.
- Helmet slot: mob and player heads are worn like in the game (scaled up on the head). A 3D item model (with elements), or `equippable:{slot:"head"}` without `asset_id` (like a carved pumpkin), is worn as the item itself on the head; an explicit `asset_id` always wears the armour layer.
- Elytra are drawn whole from every side, like the game's no-cull armour.
- Raw mesh: `GET /api/player/mesh` with the same params.
- The player has the game's idle animation. Not yet: other poses, capes, animal armour (see Known limitations).

## Scenes (schematic backdrops in the playground)

Save a build with WorldEdit or FAWE (`//schem save spawn`), then run `/itemembed scene upload spawn` on the server.
The playground's **scene** picker lists the pack's scenes; the chosen one is drawn around the previewed item at
real block scale, with the schematic's origin (where you stood for `//copy`) on the item. Walls in front hide the
item, and in the player view the player stands on the ground block. Scenes are a preview feature: embed links never
include them.

The upload also saves the way you are looking, so in the player view the player looks that way (and in the item
view the camera does). Stand facing the build when you run the command. To choose a direction instead, add it:
`/itemembed scene upload spawn north` (`north`, `east`, `south`, `west`, a number of degrees, or `none`).

- `PUT /api/packs/<id>/scenes/<name>[?facing=<degrees>]` — the `.schem` file (`application/octet-stream`), with the
  pack's upload token. At most 20 MiB and 256 blocks per side. `facing` is Minecraft yaw: 0 south, 90 west,
  180 north, 270 east.
- `DELETE /api/packs/<id>/scenes/<name>` — removes a scene, with the pack's upload token (`UNKNOWN_SCENE` if there
  is none). In game: `/itemembed scene delete <name>`.
- `GET /api/scenes?pack=<id>` — `{ pack, scenes: [{ name, size, blocks, facing? }] }`.
- `GET /api/scenes/<name>/mesh?pack=<id>` — the scene mesh (gzip/br, ETag).

Not drawn yet: water and lava, grass and leaf tint, chests, beds, signs, banners, heads and other block entities,
and mobs or other entities.

## Paper plugin (`plugins/itemembed`)

A Kotlin plugin for Paper 26.3+ (also loads on 26.4) that needs Nexo. It keeps an `upload` pack in sync with the
server's Nexo items and serves icons to other plugins.

```bash
cd plugins/itemembed && ./gradlew build     # the jar is in build/libs
```

Set `api-url`, `pack-id` and `upload-token` (or the `ITEMEMBED_TOKEN` environment variable) in
`plugins/ItemEmbed/config.yml`.

| Command (`/ie` for short, permission `itemembed.admin`) | What it does |
| --- | --- |
| `/itemembed sync` | uploads the Nexo pack and item manifest now (also done after every Nexo pack generation) |
| `/itemembed status` | shows the last sync |
| `/itemembed scene upload <name> [facing]` | uploads `<name>.schem` as a scene (see Scenes) |
| `/itemembed scene delete <name>` | removes a scene |
| `/itemembed scene list` | lists the pack's scenes |

Commands tab-complete, including schematic and scene names. When a sync ends, online players with
`itemembed.admin` get a message saying how it went.

Other plugins get icons through `ItemEmbedApi` (Bukkit's `ServicesManager`, or `ItemEmbed.api` from Kotlin):
`fetchIcon(id, size)`, `fetchIcon(itemStack, size)` (PNG bytes), `iconUrl(id, size)` and `lastSync()`.

## Caching

Mesh responses carry an ETag that includes the renderer version (a hash of the core/server source, logged at
startup as `renderer <version>`). After any renderer update, browsers revalidating older cached meshes get the new
ones automatically — no hard refresh needed. Set `RENDERER_VERSION=<tag>` to use your own release tag instead.

## Docker

```bash
docker build -t item-renderer .
docker run -p 3000:3000 -v "$PWD/packs:/app/packs" item-renderer
```

Minecraft assets © Mojang. This project downloads them from Mojang at build time and does not redistribute them in source form.
