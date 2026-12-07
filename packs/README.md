# Resource packs

Register packs in `packs.json`. A pack is either a local folder/zip or kept in sync with a URL:

    { "packs": [
      { "id": "myserver", "path": "myserver.zip", "parent": "vanilla" },
      { "id": "nexo", "url": "http://127.0.0.1:8082/", "refreshSeconds": 60 }
    ] }

- `path` is relative to this folder.
- `url` is downloaded at startup and re-checked every `refreshSeconds` (default 60, minimum 10). The pack is
  swapped in only when its SHA-1 changes; failed downloads keep the last good pack. The last good copy is cached
  in `.cache/packs/<id>.zip`, so a restart works while the URL is down. Point it at the URL your players already
  download from (e.g. Nexo's self-host).
- Force a re-check (e.g. right after `/nexo reload`): `POST /api/packs/<id>/refresh` (at most once per 10 s per pack).
- Only render-relevant files are kept (`pack.mcmeta`, `assets/*/{items,models,textures}`); zips over 250 MB
  downloaded, 512 MB unpacked or 50 000 entries are rejected.
- `parent` defaults to `vanilla`; a parent must be listed before packs that use it.
- Embeds select a pack with `?pack=myserver`.
