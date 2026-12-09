# Minecraft item renderer

Embeddable 3D viewer and API for Minecraft 26.3 items (the version is set in `minecraft-version.json`).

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

Each entry in `packs/packs.json` is one of:

- `{ "id": "local", "path": "packs/my-pack.zip" }`: a local zip or folder. It reloads by itself when the file
  changes, e.g. Nexo's `plugins/Nexo/pack/pack.zip`; set `"watch": false` to opt out.
- `{ "id": "nexo", "url": "http://127.0.0.1:8082/" }`: kept in sync with a URL.
- `{ "id": "srv", "upload": { "tokenEnv": "SRV_UPLOAD_TOKEN" } }`: uploaded through the API with that token.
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

## Packs by URL (no registration)

Any public resource pack can be used directly — no account, nothing stored permanently on the server:

```html
<iframe src="https://YOUR-HOST/embed/?pack=https%3A%2F%2Facme.net%2Fpack.zip&item=nexo:sofa"></iframe>
```

- `pack=<https URL>` works everywhere `pack=` does (`/embed/`, `/api/item/:id/mesh`, `/api/player/mesh`, `/api/items`).
  Use the URL your players already download (e.g. Nexo's self-host or your CDN).
- `pack_sha1=<40 hex>` pins an exact version (like `resource-pack-sha1`); pinned meshes are cacheable for a day.
  Unpinned packs are revalidated lazily (conditional GET) at most every 5 minutes.
- Only render files are kept, in a size-bounded LRU cache keyed by URL; idle packs are evicted and refetched on demand.
- Safety: https only, default port, no credentials; every DNS result (and every redirect hop) must be a public
  address and the connection is pinned to the checked address; 250 MB download / 30 s limits plus the zip checks;
  ≤ 4 concurrent downloads; ≤ 10 new pack downloads per client IP per minute (put the server behind a proxy with
  correct client IPs, and a CDN for scale).
- Errors: `BAD_PACK_URL` (400), `PACK_FETCH_FAILED` (502), `PACK_SHA1_MISMATCH` (409), `RATE_LIMITED` (429).
- `URL_PACKS=off` disables the feature. `UNSAFE_ALLOW_PRIVATE_PACK_URLS=1` allows http and private addresses for
  **local development only** (e.g. `pack=http://127.0.0.1:8082/`) — never set it on a public server.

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
