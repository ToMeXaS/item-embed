# Pack Upload and Item Manifest Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Self-hosted servers can upload packs and item manifests with a per-pack token, path packs reload
themselves when the file changes, and manifest items work as real ids with display names.

**Architecture:**
- Core gets an item-manifest module (parse, validate, resolve) and manifest-aware listing.
- The server gets:
  - config for `upload` and `watch`;
  - an on-disk upload store with an atomic swap;
  - manifests kept per pack in the registry;
  - upload routes;
  - manifest-id resolution in the item routes;
  - a file watcher for path packs.
- The playground shows names and uses manifest ids.

**Tech Stack:** TypeScript, Fastify 5 (+ `@fastify/multipart`), fflate, vitest, Playwright.

**Spec:** `docs/superpowers/specs/2026-12-09-pack-upload-and-item-manifest-design.md`

## Global Constraints

- **Errors:** `{ code, message }` JSON.
  - New codes: `UNAUTHORIZED` 401, `FORBIDDEN` 403, `PACK_TOO_LARGE` 413, `BAD_PACK` 400, `BAD_MANIFEST` 400.
  - Existing: `PACK_NOT_FOUND` 404, `RATE_LIMITED` 429.
- **Tokens:** compared in constant time, never logged. An unset or empty `tokenEnv` variable refuses uploads (403).
- **Failed auth:** more than 10 failed attempts per IP per minute gets 429.
- **Size:** `MAX_PACK_BYTES`, default 250 MiB (the URL-pack limit). Zips are validated with the existing
  `loadPackFromZip` limits, and the pack must contain `assets/`.
- **Manifest limits:** `version` must be 1, at most 5000 items, ids unique.
- **Storage:** `DATA_DIR`, default `<repo>/.data`; uploads go to `DATA_DIR/packs/<id>/{pack.zip,manifest.json}`,
  replaced atomically (temporary directory, then rename).
- **Watching:** a path pack reloads about 1 s after its last change; if the new version fails to load, the last
  good one stays live and a warning is logged.
- **Manifest semantics:**
  - a manifest id takes precedence over a pack item definition with the same id;
  - request components merge over the manifest's, key by key, the request winning;
  - `mcr:loaded` and mesh `item` report the manifest id.
- **Listing:** visible manifest ids come first, in manifest order. Pack definitions replaced by a manifest id and
  variants covered by a manifest item (same base and components) are dropped. `names` gives id → display name.

---

### Task 1: core item manifest (parse, validate, resolve)

**Files:** create `packages/core/src/manifest.ts`, `packages/core/test/manifest.test.ts`; modify
`packages/core/src/types.ts` (add `BAD_MANIFEST` to `ErrorCode`) and `packages/core/src/index.ts` (export).

**Produces:**
```ts
export interface ManifestItem { id: string; name?: string; base: string; components: string; hidden: boolean }
export interface ItemManifest { version: 1; items: ManifestItem[]; byId: Map<string, ManifestItem> }
/** Throws RenderError('BAD_MANIFEST', reason). `pack` checks that each base item exists. */
export function parseManifest(json: unknown, pack: Pack): ItemManifest
/** A manifest item's base and merged components, or undefined for ids not in the manifest. */
export function resolveManifestItem(m: ItemManifest | undefined, id: string, requestComponents: Components): { item: string; components: Components } | undefined
```

- [ ] Tests:
  - valid manifest parses (ids get a namespace, `hidden` defaults to false);
  - each error is reported: wrong version, >5000 items, duplicate id, missing or unknown base, invalid
    components SNBT, invalid id;
  - resolve merges components, the request winning per key;
  - unknown id returns undefined.
- [ ] Implement, run `npx vitest run test/manifest.test.ts`, commit.

### Task 2: manifest-aware listing

**Files:** modify `packages/core/src/listing.ts` and `packages/core/test/listing.test.ts`.

**Produces:** `listItems(pack, manifest?)` returns `{ items, variants, names }`.

- [ ] Tests, with a fixture: a manifest item covering a `feather` custom_model_data variant, a manifest id that also
  has an item file, a hidden item.
  - `items` starts with the visible manifest ids in manifest order;
  - the item file with the same id isn't listed twice;
  - the covered variant is dropped;
  - `names` maps id → name;
  - without a manifest, the output is unchanged, plus `names: {}`.
- [ ] Implement (compare components by `canonicalKey(parseComponents(...))`), run, commit.

### Task 3: config, registry manifests, upload store

**Files:**
- create `packages/server/src/upload-store.ts`, `packages/server/test/upload-store.test.ts`;
- modify `packages/server/src/config.ts`, `packages/server/src/registry.ts` and their tests,
  `packages/server/src/main.ts`.

**Produces:**
- `PackConfig` gains `upload?: { tokenEnv: string }` and `watch?: boolean`. Exactly one of `path`/`url`/`upload`
  is allowed. `loadConfig()` returns `dataDir`.
- `PackRegistry.add(pack, parent, manifest?)`, `replace(pack, manifest?)`, and `manifest(id): ItemManifest | undefined`
  (only the pack's own manifest).
- `class UploadStore { constructor(dataDir) ; load(id): { zip?: Uint8Array; manifest?: unknown } ; save(id, { zip?, manifest? }): void }`.
  `save` writes a temporary directory, then renames it over `packs/<id>`. It keeps the parts not given.
- `packFromUpload(id, zip | undefined, manifestBytes)` returns a `MemoryPack` whose hash is the sha1 of the zip
  plus the manifest. With no zip, it's an empty pack.
- `main.ts` registers upload packs from the store.

- [ ] Tests:
  - config parsing: `upload` alone is valid, `upload` together with `path` is an error;
  - the store round-trips;
  - `save` keeps the old file when only the manifest is given;
  - the registry returns the manifest and `replace` updates it.
- [ ] Implement, run, commit.

### Task 4: upload routes

**Files:** modify `packages/server/src/app.ts`, `packages/server/package.json` (`@fastify/multipart`); create
`packages/server/test/upload.test.ts`.

**Produces:** `buildApp({ …, uploads?: { store: UploadStore; tokens: ReadonlyMap<string, string | undefined> } })`
with:
- `PUT /api/packs/:id` (body `application/zip`, or multipart with `pack` and `manifest` parts);
- `PUT /api/packs/:id/manifest` (JSON).

- [ ] Tests (app with a temporary `DATA_DIR`):
  - 401 without a token;
  - 403 with a wrong token, a non-upload pack, or an unset env;
  - 404 for an unknown id;
  - 413 over a small test `maxPackBytes`;
  - 400 for a bad zip or bad manifest, with the old pack still served;
  - 200: the pack swaps (new item listed, ETag changes) and the reply has id, hash and counts;
  - multipart with a manifest;
  - the manifest-only update;
  - 429 after 10 failures;
  - persistence: a new app on the same `DATA_DIR` serves the upload.
- [ ] Implement:
  - constant-time comparison (`crypto.timingSafeEqual` on sha256 digests);
  - failed-attempt counter per IP over 60 s;
  - validate fully, then save, then `registry.replace`.
- [ ] Run, commit.

### Task 5: manifest ids in item routes and listing

**Files:** modify `packages/server/src/app.ts` and `packages/server/test/upload.test.ts` (or a new
`manifest-routes.test.ts`).

- [ ] Tests:
  - after uploading a manifest, `GET /api/item/<manifest id>/mesh` renders the base with its components and reports
    `item` as the manifest id;
  - request components override;
  - `icon.png` and `info` work by manifest id;
  - `/api/items` has the manifest ids first and `names`;
  - ETags change when the manifest changes.
- [ ] Implement a `resolveRequestItem(pack id, id, components)` helper used by the mesh, icon and info routes; the
  cache keys include the pack hash, which covers the manifest.
- [ ] Run, commit.

### Task 6: watched path packs

**Files:** create `packages/server/src/watch.ts`, `packages/server/test/watch.test.ts`; modify `main.ts`.

**Produces:** `watchPack(path, onChange: () => void, debounceMs = 1000): () => void` (unwatch) using `fs.watch` on
the file's directory, filtered to the file (zip) or recursive (folder).

- [ ] Tests: a temporary file is rewritten → one callback after the debounce; several quick writes → one
  callback; the unwatch function stops it.
- [ ] `main.ts`: for path packs with `watch !== false`, reload with `loadPackFromPath` and `registry.replace`, or
  log a warning and keep the old version.
- [ ] Run, commit.

### Task 7: playground names, e2e, docs

**Files:**
- `packages/viewer/src/api/main.ts`, `packages/viewer/src/api/item-filter.ts`, `packages/viewer/test/playground.test.ts`;
- `e2e/packs.json`, `playwright.config.ts`, `e2e/playground.spec.ts`;
- `packages/viewer/api/index.html` (reference);
- `README.md`.

- [ ] The playground stores `names`. Grid titles and the picked label use them, and the search also matches names.
  Picking a manifest id sets `item` with no components.
- [ ] e2e:
  - `e2e/packs.json` gains `{ "id": "uploads", "upload": { "tokenEnv": "E2E_UPLOAD_TOKEN" } }`;
  - the Playwright web server sets `E2E_UPLOAD_TOKEN` and a temporary `DATA_DIR`;
  - the test uploads a zip built with fflate (a model and a feather variant) plus a manifest naming it; the grid
    shows the name; picking it gives `item=test:gem` in the snippet and the embed logs `mcr:loaded` with that id.
- [ ] Docs: the upload API, manifest format, `DATA_DIR`, `watch`, in the reference and README.
- [ ] Run all suites (`pnpm typecheck`, `pnpm test`, `pnpm build`, `pnpm e2e`), commit.
