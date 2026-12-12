# ItemEmbed

Embeddable 3D viewer and API for Minecraft 26.4 items (the version is set in `minecraft-version.json`).

```html
<iframe src="https://YOUR-HOST/embed/?item=diamond_sword" width="320" height="320" style="border:0"></iframe>
```

Full reference: `/api` on a running server.

## Develop

```bash
pnpm install
pnpm fetch-vanilla      # downloads the client jar (version from minecraft-version.json) from Mojang into .cache/ (not committed)
pnpm test               # unit tests (vanilla tests skip without the cache)
pnpm build && pnpm start
# http://localhost:3000/api
pnpm e2e                # browser smoke test
```

## 3D form (`form=3d`)

`form=3d` shows an item's 3D form instead of its inventory look (`2d`). Items with one: worn armour and elytra,
boats, rafts and minecarts, armor stands, end crystals, item frames, paintings, placed blocks (doors with both
halves, signs, cauldrons...) and Nexo furniture's placed model. Others ignore it with a `NO_3D_FORM` warning.
`GET /api/item/<id>/info` reports whether an item has one (`form3d`).

Generated data is committed; regenerate it from the vanilla client jar (after `pnpm fetch-vanilla`) with
`pnpm entity-models` (entity models) and `pnpm block-data` (placed-block data), e.g. after a Minecraft version bump.

## Known limitations (v1)

- Special models (heads, banners, shields, chests, beds, ...) render a placeholder.
- Glint and damage that come from an item's default components (`enchanted_book`, `nether_star`, `enchanted_golden_apple`; `max_damage`) must be passed explicitly via `components`.
- Animated textures show frame 0 (square frames are assumed).
- Potion colours need `custom_color`; firework, map and team tints use defaults.
- No translucency pass.
- Lefthand display contexts fall back to identity when the model does not define them.
- Packs listed in `packs.json` must list parents before children.
- Player view:
  - No poses, capes or animal armour.
  - The arm is not raised when holding an item.
  - Held and head items are attached to the player root by a full matrix, not to their bone (future poses must re-parent them).
  - Skulls and player heads in the helmet slot are not rendered (`UNSUPPORTED_SPECIAL` warning).
  - Vanilla also puts flat (`item/generated`) items on the head; here a flat helmet-slot item shows only via an explicit `equippable` or the vanilla armour table / naming convention.
  - Legacy 64×32 skins: the solid hat area is not cleared.
  - Skin image fetches are not concurrency-limited (Mojang API lookups are).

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
- Helmet slot: a 3D item model (with elements), or `equippable:{slot:"head"}` without `asset_id` (like a carved pumpkin), is worn as the item itself on the head; an explicit `asset_id` always wears the armour layer.
- Raw mesh: `GET /api/player/mesh` with the same params.
- Not yet: poses, capes, animal armour (see Known limitations).

## Scenes (schematic backdrops in the playground)

Save a build with WorldEdit or FAWE (`//schem save spawn`), then run `/itemembed scene upload spawn` on the server.
The playground's **Scene** dropdown lists the pack's scenes; the chosen one is drawn around the previewed item at
real block scale, with the schematic's origin (where you stood for `//copy`) on the item. Scenes are a preview
feature: embed links never include them.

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
