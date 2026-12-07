# Minecraft item renderer

Embeddable 3D viewer and API for Minecraft 1.21.11 items.

```html
<iframe src="https://YOUR-HOST/embed/?item=diamond_sword" width="320" height="320" style="border:0"></iframe>
```

Full reference: `/api` on a running server.

## Develop

```bash
pnpm install
pnpm fetch-vanilla      # downloads the 1.21.11 client jar from Mojang into .cache/ (not committed)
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

## Resource packs

See `packs/README.md`. Select one in an embed with `?pack=<id>`.

## Docker

```bash
docker build -t item-renderer .
docker run -p 3000:3000 -v "$PWD/packs:/app/packs" item-renderer
```

Minecraft assets © Mojang. This project downloads them from Mojang at build time and does not redistribute them in source form.
