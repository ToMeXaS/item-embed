# Pack upload and item manifest — design

Date: 2026-12-09 · Status: approved in chat, awaiting spec review

Sub-project A of "option 1": the API side. Sub-project B, a companion Paper plugin for Nexo, gets its own
design → spec → plan cycle afterwards and builds on the contract defined here.

## Goal

Self-hosted servers can keep their own packs up to date and give their custom items real ids and names:

1. A pack declared as uploadable can be replaced with an authenticated HTTP upload (pack zip, optional item
   manifest). The new version swaps in atomically and is kept on disk.
2. A pack registered by local `path` reloads by itself when the file changes. This covers the API running on the
   Minecraft machine and pointed at `plugins/Nexo/pack/pack.zip`, with no plugin needed.
3. An item manifest lists a pack's custom items: id, display name, base item and components, optionally hidden.
   - Embeds, meshes and icons accept those ids (`item=nexo:forest_hat`).
   - The item list and the playground show the display names instead of raw `custom_model_data` variants.

Out of scope: the plugin; user accounts; uploads to URL-addressed (anonymous) packs; editing manifests in the
playground.

## Configuration

`packs/packs.json` entries gain an `upload` option:

```json
{ "id": "nexo", "upload": { "tokenEnv": "NEXO_UPLOAD_TOKEN" }, "parent": "vanilla" }
```

- An uploadable pack has neither `path` nor `url`; its content lives in `DATA_DIR/packs/<id>/`.
- `tokenEnv` names the environment variable that holds the pack's token. If the variable is unset or empty, every
  upload for that pack is refused (403). The token itself never appears in the config file.
- `DATA_DIR` is an environment variable, defaulting to `<repo>/.data`.
- `path` packs may set `"watch": false` to turn off watching. Watching is on by default.

## Upload API

### `PUT /api/packs/:id`

- **Auth:** `Authorization: Bearer <token>`, compared in constant time.
- **Body, either:**
  - `application/zip`: the pack alone. The existing manifest is kept.
  - `multipart/form-data` with parts `pack` (zip) and optional `manifest` (JSON).
- **Validation, done before anything is replaced:**
  - the zip size cap (`MAX_PACK_BYTES`, the same limit and zip checks as URL packs);
  - the zip is a valid resource pack (it has `assets/`);
  - the manifest, if present, is valid (see below).
- **On success:**
  - write to a temporary directory, then rename it over `DATA_DIR/packs/<id>/` (atomic);
  - swap the pack in the registry;
  - the pack hash changes, so ETags change;
  - reply 200 `{ "id", "hash", "items": <custom item count>, "manifestItems": <count or 0> }`.

### `PUT /api/packs/:id/manifest`

- `application/json` body; the same auth and validation. Replaces only the manifest.

### Errors

Errors use the existing `{ code, message }` JSON:

| Status | Code | When |
|---|---|---|
| 401 | `UNAUTHORIZED` | no bearer token |
| 403 | `FORBIDDEN` | wrong token, pack not uploadable, or upload not configured (env var unset) |
| 404 | `PACK_NOT_FOUND` | unknown pack id |
| 413 | `PACK_TOO_LARGE` | over `MAX_PACK_BYTES` |
| 400 | `BAD_PACK` / `BAD_MANIFEST` | invalid zip or manifest, with the reason |
| 429 | `RATE_LIMITED` | more than 10 failed auth attempts per IP per minute |

A failed upload never changes the live pack or what is on disk. Tokens are never logged.

### Persistence

- On start, every uploadable pack loads from `DATA_DIR/packs/<id>/pack.zip` and `manifest.json`.
- An uploadable pack that has never been uploaded is empty: it lists no items and falls back to its parent.

## Watched path packs

- A `path` pack (a zip or a folder) is watched for changes and reloaded about 1 s after the last change, so files
  being written aren't read half-way.
- If the reloaded pack fails to load, the last good version stays live and a warning is logged.
- The pack hash changes, so ETags change.

## Item manifest

```json
{
  "version": 1,
  "items": [
    { "id": "nexo:forest_hat", "name": "Forest Hat", "base": "minecraft:feather",
      "components": "{custom_model_data:{floats:[3.0f]}}", "hidden": false }
  ]
}
```

- **Fields:**
  - `id` (required): a namespaced item id. Ids are unique within a manifest.
  - `name` (optional): plain text. The writer strips formatting.
  - `base` (required): an item that has a definition in the pack or its parents.
  - `components` (optional): SNBT or JSON, the same format as the `components` parameter.
  - `hidden` (optional, default false): keeps the item out of the item list. It still renders by id.
- **Validation:**
  - `version` must be 1;
  - at most 5000 items;
  - `base` must exist (checked against the pack being uploaded plus its parents);
  - `components` must parse;
  - ids must be unique and valid.
- **Ids and real item files:** a manifest item whose id also has its own item definition in the pack resolves
  through the manifest. Nexo writes both for some items; the manifest is the server's truth.

## Using manifest ids

**Rendering.** `GET /api/item/:id/mesh`, `…/icon.png` and `…/info`, and the embed `item=`:

- When `:id` is a manifest item, render its `base` with its `components`, with request `components` merged on top
  (request wins, key by key).
- Otherwise, as today.
- `mcr:loaded` reports `item` as the manifest id.
- The cache key includes the manifest's hash.

**Listing.** `GET /api/items`:

- **`items`:**
  1. Visible manifest ids first, in manifest order.
  2. Then the pack's item definitions, as now, except those a manifest item replaces (same id).
- **`variants`:** variants whose item and components equal a manifest item's base and components are dropped.
- **New field `names`:** `{ "<id>": "<display name>" }` for manifest items.

**Playground:**

- Grid tooltips and the picked-item label use `names`.
- Picking a manifest item sets `item=<manifest id>` with no components.
- The embed snippet stays short.

## Testing (TDD)

- **Core:**
  - manifest parsing and validation errors;
  - resolving a manifest id, including merged components;
  - listing order, hiding of covered variants, `names`.
- **Server:**
  - upload auth (401/403/429);
  - size limit (413);
  - a bad zip or manifest is a 400 and leaves the old pack live;
  - a successful upload changes the ETag and items;
  - the manifest-only endpoint;
  - persistence across an app restart (new app on the same `DATA_DIR`);
  - path-pack watching: a file change reloads after the debounce, a broken file keeps the old version.
- **e2e:** upload a fixture pack with a manifest; the playground grid shows the display name, and picking the item
  puts `item=<manifest id>` in the snippet and loads it.
