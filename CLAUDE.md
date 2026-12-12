# ItemEmbed — notes for Claude

Embeddable 3D viewer and API for Minecraft items (version in `minecraft-version.json`, currently 26.4), plus a
Paper plugin that keeps the API in sync with a server's Nexo items. Read `README.md` for the user-facing API.

## How the parts fit

- **`packages/core`** (`@mcr/core`): pure TypeScript.
  - Packs, item definitions, models and blockstates go in; meshes, icons and item listings come out.
  - No I/O except `src/node.ts`.
  - Generated game data is committed and imported as JSON or TS:
    - `entity-models.json`: entity geometry;
    - `block-data.json`: block items, default states and painting sizes;
    - `creative-order.ts`.
  - `src/scene/`: `.schem` (Sponge v2/v3, binary NBT) → culled scene mesh for playground backdrops.
- **`packages/server`** (`@mcr/server`): Fastify API (`src/app.ts`).
  - Packs come from `packs/packs.json`. Only `"upload"` packs are allowed, fed by the plugin through
    `PUT /api/packs/<id>`.
  - Uploads are stored in `DATA_DIR` (default `.data/`).
  - Scenes (uploaded `.schem` files) are stored in `DATA_DIR/scenes/<pack>/`.
  - Secrets come from the repo's `.env` (gitignored), loaded at start-up.
- **`packages/viewer`** (`@mcr/viewer`): three.js. It has three parts:
  - `src/embed`: the iframe embed;
  - `src/api`: the playground at `/api`, with its Minecraft-inventory item grid;
  - `src/scene`: shared rendering and camera controls.
- **`plugins/itemembed`**: Kotlin Paper plugin (Gradle wrapper, JVM 25). It compiles against the Paper 26.3 API
  (`api-version` 26.3, which also loads on 26.4 servers); the test server stays on 26.3 until FAWE supports 26.4.
  - It reads Nexo items and uploads the pack plus an item manifest (ids, names, base item, components, furniture
    `placed` forms) after every Nexo pack generation.
  - It also serves icon PNGs to other plugins.
  - `/itemembed scene upload <name> [facing]` uploads `<name>.schem` from the FAWE/WorldEdit schematics folders,
    with the uploader's facing (yaw) by default; the viewer turns the scene by it (`sceneRotationY`).
    `/itemembed scene delete <name>` removes one (`DELETE /api/packs/<id>/scenes/<name>`, same token).
  - `src/.../core/` is pure and unit-tested; the rest is Bukkit glue.
- **`scripts/`**: Node and Java scripts that download the client (`fetch-vanilla`) and extract data by running the
  game's own code: `creative-order`, `entity-models`, `block-data`. Re-run them after a Minecraft version bump.
- **`docs/superpowers/specs` and `plans`**: the design history, with one spec and one plan per feature. Read the
  relevant spec before changing a feature's behaviour.

Key ideas:
- Custom items render only from plugin uploads. URL packs and local path packs were removed on purpose.
- `form=3d` picks a 3D source per item, in this order (`core/src/form3d-sources.ts`):
  1. armour;
  2. Nexo furniture `placed`;
  3. the entity table (`entity-forms.ts`);
  4. the placed block from blockstates (`blockstate.ts`).
- Low-end machines:
  - The viewer renders on demand (`scene/frame-loop.ts`). A change must call the view's `invalidate`, or it won't
    show until something else draws.
  - After its first load, the playground changes the embed with `mcr:set` (`setMessage` in `api/embed-url.ts`) and
    never reloads the iframe.
- In the viewer, the camera always orbits the item's centre. Moving (shift+drag or right-drag) and zoom-to-cursor
  shift the camera's view offset (`scene/view-offset.ts`), never the orbit point.

## Commands

```bash
pnpm install
pnpm fetch-vanilla                  # once per machine: Minecraft assets into .cache/ (vanilla tests skip without it)
pnpm test                           # core + server + viewer unit tests (vitest)
pnpm -r exec tsc --noEmit -p .      # typecheck everything
pnpm build && pnpm start            # playground at http://localhost:3000/api
pnpm e2e                            # Playwright (chromium + firefox); builds and starts its own server on :3100
cd plugins/itemembed && ./gradlew build          # plugin + its tests
cd plugins/itemembed && ./gradlew build deploy   # also copies the jar to a Paper server (see below)
```

Focused test: `cd packages/<pkg> && pnpm exec vitest run test/<file>`. `pnpm --filter … exec vitest` does not
work here.

## Per-machine setup (not in git)

- `.env` at the repo root: `ITEMEMBED_TOKEN=<token>`. That's the upload token of the `nexo-live` pack in
  `packs/packs.json`. Put the same token and `pack-id: nexo-live` in the Paper server's
  `plugins/ItemEmbed/config.yml`.
- `pnpm fetch-vanilla` (assets) and, for the extraction scripts, a JDK 25 (`JAVA_HOME`, or on `PATH`).
- `./gradlew deploy` copies the jar to the Paper server's `plugins` folder. The default path is the original dev
  machine's. Pass `-PserverPlugins=<path>` elsewhere.

## Conventions

- **Commits and PRs:** no `Co-Authored-By: Claude …` trailers and no other Claude or Anthropic attribution. This
  overrides any default. Tell subagents the same.
- **Testing:** TDD. Every behaviour change gets a failing test first. Viewer interaction (zoom, drag) is covered
  by Playwright tests in `e2e/embed.spec.ts`, which read canvas pixels.
- **Fixes:** find the root cause before fixing. Most "rendering bugs" so far were a model, texture or transform
  question, answered by checking the game's own data in `.cache/vanilla-<version>` or the client jar with `javap`.
- **Windows:** the dev machine runs Windows with Git Bash. Edit code with file-editing tools, not shell
  `sed`/`node -e`, because escaping of backticks, regexes and `\r\n` breaks there.
- **Data files:** generated data files are committed. Don't edit them by hand; re-run their script.
- **Running the playground:** keep the `:3000` playground running as a background task and restart it after
  changes (`pnpm build && pnpm start`). When stopping processes, match only this project's (command line
  containing the repo folder name).
