# Resource packs

Register packs in `packs.json`. Custom items come from the ItemEmbed plugin, which uploads Nexo's pack and item
manifest to an `upload` pack (below). A local folder/zip (`path`, relative to this folder) also works, for tests and
development:

    { "packs": [
      { "id": "nexo-live", "upload": { "tokenEnv": "ITEMEMBED_TOKEN" } },
      { "id": "myserver", "path": "myserver.zip", "parent": "vanilla" }
    ] }

- Only render-relevant files are kept (`pack.mcmeta`, `assets/*/{items,models,textures}`); zips over 512 MB
  unpacked or 50 000 entries are rejected.
- `parent` defaults to `vanilla`; a parent must be listed before packs that use it.
- Embeds select a pack with `?pack=nexo-live`.

## Uploaded packs (ItemEmbed plugin)

`{ "id": "nexo-live", "upload": { "tokenEnv": "ITEMEMBED_TOKEN" } }` takes uploads at `PUT /api/packs/nexo-live`
with `Authorization: Bearer <token>`. Put the token in the repo's `.env` (gitignored, loaded at start-up; real
environment variables win) as `ITEMEMBED_TOKEN=...`, and the same token plus `pack-id: nexo-live` in the Minecraft
server's `plugins/ItemEmbed/config.yml`. The plugin uploads Nexo's pack and item manifest after every Nexo pack
generation; `/itemembed sync` forces one and `/itemembed status` shows the last result.
