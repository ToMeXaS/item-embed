# Resource packs

Put resource packs (folders or `.zip`) here and register them in `packs.json`:

    { "packs": [ { "id": "myserver", "path": "myserver.zip", "parent": "vanilla" } ] }

- `path` is relative to this folder.
- `parent` defaults to `vanilla`; a parent must be listed before packs that use it.
- Embeds select a pack with `?pack=myserver`.
