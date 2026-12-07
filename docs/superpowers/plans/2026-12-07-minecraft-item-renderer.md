# Minecraft Item Renderer Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** An embeddable 3D viewer + HTTP API for Minecraft 1.21.11 items: `<iframe src="/embed/?item=diamond_sword">`, driven by URL params and `postMessage`.

**Architecture:** pnpm monorepo. `@mcr/core` (pure TypeScript) loads resource packs, evaluates 1.21.11 item definitions, resolves block/item models and emits an `ItemMesh` (quads + texture atlas). `@mcr/server` (Fastify) resolves items server-side and serves `ItemMesh` JSON plus the static viewer. `@mcr/viewer` (Vite + three.js) renders the mesh in an iframe and exposes the `mcr:*` postMessage API and the `/api` docs page.

**Tech Stack:** Node 22, pnpm 9, TypeScript 5, Vitest 3, fflate, pngjs, Fastify 5, @fastify/static 8, lru-cache 11, three.js 0.170, Vite 6, Playwright 1.49.

**Spec:** `docs/superpowers/specs/2026-12-07-minecraft-item-renderer-design.md`

## Global Constraints

- Target Minecraft version: **1.21.11** (vanilla cache dir `.cache/vanilla-1.21.11/`).
- Mojang assets are **never committed**; `.cache/` is git-ignored. Vanilla tests skip when assets are absent.
- Components string max length: **8192** characters → else `BAD_COMPONENTS`.
- Model parent chain max depth: **32**; cycles → `INTERNAL`.
- Error codes (exact): `UNKNOWN_ITEM` (404), `BAD_COMPONENTS` (400), `PACK_NOT_FOUND` (404), `UNSUPPORTED_SPECIAL` (warning only), `INTERNAL` (500).
- postMessage types are namespaced `mcr:`.
- Packs are operator-registered only; no pack URLs from requests.
- Mesh responses: `ETag` + `Cache-Control: public, max-age=86400`; in-memory LRU keyed by `(packId, packHash, itemId, canonicalComponents, display, use)`.
- Missing textures render as the magenta/black checkerboard.
- Animated textures (`.png.mcmeta` present) render frame 0.

## Spec deviations (decided while planning)

- `ItemMesh.tints: number[]` is replaced by a resolved `tint` on every quad: composite items have several models with independent tint lists, so a single array is ambiguous.
- `ItemMesh` always carries `glintTexture` (when the pack has one), so the viewer's `glint=on` works for any item.
- Display transforms come from the **first** resolved model of the item.
- `potion` tint uses `potion_contents.custom_color` or the tint's default (no potion→colour table in v1). `firework`, `map_color` and `team` tints use their defaults.

## File Structure

```
package.json, pnpm-workspace.yaml, tsconfig.base.json, .gitignore, .dockerignore
Dockerfile, playwright.config.ts, e2e/embed.spec.ts
scripts/fetch-vanilla.ts                 download + extract 1.21.11 client assets
packages/core/
  src/types.ts        shared types/constants (no imports; safe for the browser)
  src/wire.ts         JSON wire types (type-only; imported by viewer)
  src/errors.ts       RenderError
  src/pack.ts         Pack, MemoryPack, LayeredPack, readJson
  src/node.ts         loadPackFromPath (dir/zip) — Node only
  src/ids.ts          namespace helpers, asset paths
  src/colors.ts       parseColor
  src/snbt.ts         SNBT parser
  src/components.ts   parse/normalize render-relevant components, canonicalKey
  src/textures.ts     PNG decode/encode, missing texture, animated crop
  src/atlas.ts        buildAtlas
  src/resolver.ts     ModelResolver
  src/geometry.ts     Quad, makeQuad, elementQuads, modelQuads
  src/generated.ts    item/generated extrusion
  src/properties.ts   condition/select/range_dispatch properties
  src/evaluator.ts    evaluateItem (items/*.json)
  src/tints.ts        resolveTint
  src/render.ts       renderItem → ItemMesh
  src/index.ts        public exports
  test/helpers.ts, test/vanilla.ts, test/*.test.ts
packages/server/
  src/config.ts, src/registry.ts, src/wire.ts, src/app.ts, src/main.ts
  test/fixture.ts, test/app.test.ts
packages/viewer/
  vite.config.ts, embed/index.html, api/index.html
  src/scene/item-object.ts, src/scene/display.ts, src/scene/glint.ts, src/scene/view.ts
  src/embed/params.ts, src/embed/protocol.ts, src/embed/main.ts
  src/api/main.ts, src/api/style.css
  test/*.test.ts
```

---

### Task 1: Monorepo scaffold, errors and packs

**Files:**
- Create: `package.json`, `pnpm-workspace.yaml`, `tsconfig.base.json`, `.gitignore`
- Create: `packages/core/package.json`, `packages/core/tsconfig.json`
- Create: `packages/core/src/types.ts`, `src/errors.ts`, `src/pack.ts`, `src/node.ts`, `src/index.ts`
- Test: `packages/core/test/helpers.ts`, `packages/core/test/pack.test.ts`

**Interfaces:**
- Produces:
  - `type ErrorCode = 'UNKNOWN_ITEM'|'BAD_COMPONENTS'|'PACK_NOT_FOUND'|'UNSUPPORTED_SPECIAL'|'INTERNAL'`
  - `class RenderError extends Error { code: ErrorCode }`
  - `interface Pack { id: string; hash: string; read(path): Uint8Array|undefined; list(prefix): string[] }`
  - `class MemoryPack(id, files: Map<string,Uint8Array>, hash)`, `class LayeredPack(id, layers: Pack[])`
  - `readJson(pack, path): unknown | undefined` (throws `RenderError('INTERNAL')` on invalid JSON)
  - `loadPackFromPath(id, path): Pack` from `@mcr/core/node`
  - test helpers `fixturePack(files: Record<string, unknown>, id?)`, `makePng(w, h, pixel)`

- [ ] **Step 1: Root scaffold**

`package.json`:
```json
{
  "name": "player-renderer",
  "private": true,
  "type": "module",
  "packageManager": "pnpm@9.15.0",
  "scripts": {
    "test": "pnpm -r --if-present test",
    "typecheck": "pnpm -r --if-present typecheck",
    "fetch-vanilla": "tsx scripts/fetch-vanilla.ts",
    "build": "pnpm --filter @mcr/viewer build",
    "start": "pnpm --filter @mcr/server start",
    "e2e": "playwright test"
  },
  "devDependencies": {
    "@playwright/test": "^1.49.0",
    "@types/node": "^22.10.0",
    "fflate": "^0.8.2",
    "tsx": "^4.19.0",
    "typescript": "^5.7.0"
  }
}
```

`pnpm-workspace.yaml`:
```yaml
packages:
  - "packages/*"
```

`tsconfig.base.json`:
```json
{
  "compilerOptions": {
    "target": "ES2022",
    "module": "ESNext",
    "moduleResolution": "Bundler",
    "lib": ["ES2022", "DOM"],
    "strict": true,
    "noEmit": true,
    "esModuleInterop": true,
    "skipLibCheck": true,
    "resolveJsonModule": true,
    "isolatedModules": true,
    "types": ["node"]
  }
}
```

`.gitignore`:
```
node_modules/
dist/
.cache/
test-results/
playwright-report/
```

`packages/core/package.json`:
```json
{
  "name": "@mcr/core",
  "private": true,
  "type": "module",
  "exports": {
    ".": "./src/index.ts",
    "./node": "./src/node.ts",
    "./wire": "./src/wire.ts"
  },
  "scripts": { "test": "vitest run", "typecheck": "tsc -p ." },
  "dependencies": { "fflate": "^0.8.2", "pngjs": "^7.0.0" },
  "devDependencies": { "@types/pngjs": "^6.0.5", "vitest": "^3.0.0", "typescript": "^5.7.0", "@types/node": "^22.10.0" }
}
```

`packages/core/tsconfig.json`:
```json
{ "extends": "../../tsconfig.base.json", "include": ["src", "test"] }
```

Run: `pnpm install`
Expected: lockfile created, no errors.

- [ ] **Step 2: Shared types and errors**

`packages/core/src/types.ts` (no imports — the viewer imports this transitively):
```ts
export type ErrorCode = 'UNKNOWN_ITEM' | 'BAD_COMPONENTS' | 'PACK_NOT_FOUND' | 'UNSUPPORTED_SPECIAL' | 'INTERNAL';
export type WarningCode = 'UNSUPPORTED_SPECIAL' | 'MISSING_MODEL' | 'MISSING_TEXTURE' | 'UNSUPPORTED_PROPERTY';
export interface Warning { code: WarningCode; message: string }

export type Vec3 = [number, number, number];
export type FaceName = 'down' | 'up' | 'north' | 'south' | 'west' | 'east';
export const FACE_NAMES: FaceName[] = ['down', 'up', 'north', 'south', 'west', 'east'];

export interface ModelFace { uv?: [number, number, number, number]; texture: string; rotation?: number; tintindex?: number }
export interface ElementRotation { origin: Vec3; axis: 'x' | 'y' | 'z'; angle: number; rescale?: boolean }
export interface ModelElement { from: Vec3; to: Vec3; rotation?: ElementRotation; shade?: boolean; faces: Partial<Record<FaceName, ModelFace>> }

export interface Transform { rotation: Vec3; translation: Vec3; scale: Vec3 }
export const DISPLAY_CONTEXTS = [
  'thirdperson_righthand', 'thirdperson_lefthand', 'firstperson_righthand', 'firstperson_lefthand',
  'gui', 'head', 'ground', 'fixed', 'on_shelf',
] as const;
export type DisplayContext = (typeof DISPLAY_CONTEXTS)[number];

export interface ResolvedModel {
  id: string;
  generated: boolean;
  elements: ModelElement[];
  textures: Record<string, string>;
  display: Partial<Record<DisplayContext, Transform>>;
  guiLight: 'front' | 'side';
}

/** One quad in model units (0–16). positions: 4 corners × xyz (TL, TR, BR, BL seen from outside). uvs: 4 × uv in atlas space. */
export interface MeshQuad { positions: number[]; uvs: number[]; normal: Vec3; tint: number; shade: boolean }
```

`packages/core/src/errors.ts`:
```ts
import type { ErrorCode } from './types';

export class RenderError extends Error {
  constructor(readonly code: ErrorCode, message: string) {
    super(message);
    this.name = 'RenderError';
  }
}
```

- [ ] **Step 3: Write the failing pack tests**

`packages/core/test/helpers.ts`:
```ts
import pngjs from 'pngjs';
import { MemoryPack } from '../src/pack';

const { PNG } = pngjs;
const encoder = new TextEncoder();

/** Values that are Uint8Array are stored raw; anything else is JSON-encoded. */
export function fixturePack(files: Record<string, unknown>, id = 'fixture'): MemoryPack {
  const map = new Map<string, Uint8Array>();
  for (const [path, value] of Object.entries(files)) {
    map.set(path, value instanceof Uint8Array ? value : encoder.encode(JSON.stringify(value)));
  }
  return new MemoryPack(id, map, id);
}

export type Rgba = [number, number, number, number];

export function makePng(width: number, height: number, pixel: (x: number, y: number) => Rgba): Uint8Array {
  const png = new PNG({ width, height });
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) png.data.set(pixel(x, y), (y * width + x) * 4);
  }
  return new Uint8Array(PNG.sync.write(png));
}
```

`packages/core/test/pack.test.ts`:
```ts
import { describe, it, expect } from 'vitest';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { zipSync, strToU8 } from 'fflate';
import { LayeredPack, readJson } from '../src/pack';
import { loadPackFromPath } from '../src/node';
import { RenderError } from '../src/errors';
import { fixturePack } from './helpers';

describe('MemoryPack', () => {
  it('reads and lists files', () => {
    const pack = fixturePack({ 'assets/minecraft/items/a.json': { x: 1 }, 'assets/minecraft/items/b.json': {}, 'other.txt': 'hi' });
    expect(readJson(pack, 'assets/minecraft/items/a.json')).toEqual({ x: 1 });
    expect(pack.read('missing')).toBeUndefined();
    expect(pack.list('assets/minecraft/items/')).toEqual(['assets/minecraft/items/a.json', 'assets/minecraft/items/b.json']);
  });

  it('throws INTERNAL on invalid JSON', () => {
    const pack = fixturePack({ 'bad.json': new TextEncoder().encode('{nope') });
    expect(() => readJson(pack, 'bad.json')).toThrow(RenderError);
  });
});

describe('LayeredPack', () => {
  it('reads from the first layer that has the file and unions listings', () => {
    const top = fixturePack({ 'a.json': { from: 'top' } }, 'top');
    const bottom = fixturePack({ 'a.json': { from: 'bottom' }, 'b.json': {} }, 'bottom');
    const pack = new LayeredPack('layered', [top, bottom]);
    expect(readJson(pack, 'a.json')).toEqual({ from: 'top' });
    expect(readJson(pack, 'b.json')).toEqual({});
    expect(pack.list('')).toEqual(['a.json', 'b.json']);
    expect(pack.hash).toBe('top+bottom');
  });
});

describe('loadPackFromPath', () => {
  it('loads a directory with forward-slash paths', () => {
    const dir = mkdtempSync(join(tmpdir(), 'mcr-'));
    mkdirSync(join(dir, 'assets', 'minecraft'), { recursive: true });
    writeFileSync(join(dir, 'assets', 'minecraft', 'x.json'), '{"ok":true}');
    const pack = loadPackFromPath('dir', dir);
    expect(readJson(pack, 'assets/minecraft/x.json')).toEqual({ ok: true });
    expect(pack.hash).toMatch(/^[0-9a-f]{12}$/);
  });

  it('loads a zip and the hash changes with content', () => {
    const dir = mkdtempSync(join(tmpdir(), 'mcr-'));
    const zipA = join(dir, 'a.zip');
    const zipB = join(dir, 'b.zip');
    writeFileSync(zipA, zipSync({ 'assets/minecraft/x.json': strToU8('{"v":1}') }));
    writeFileSync(zipB, zipSync({ 'assets/minecraft/x.json': strToU8('{"v":2}') }));
    const a = loadPackFromPath('a', zipA);
    expect(readJson(a, 'assets/minecraft/x.json')).toEqual({ v: 1 });
    expect(a.hash).not.toBe(loadPackFromPath('b', zipB).hash);
  });
});
```

- [ ] **Step 4: Run tests to verify they fail**

Run: `pnpm --filter @mcr/core test`
Expected: FAIL — cannot resolve `../src/pack` / `../src/node`.

- [ ] **Step 5: Implement packs**

`packages/core/src/pack.ts`:
```ts
import { RenderError } from './errors';

export interface Pack {
  readonly id: string;
  /** Changes whenever the pack's content changes; part of every cache key. */
  readonly hash: string;
  read(path: string): Uint8Array | undefined;
  list(prefix: string): string[];
}

export class MemoryPack implements Pack {
  constructor(
    readonly id: string,
    private readonly files: Map<string, Uint8Array>,
    readonly hash: string,
  ) {}

  read(path: string): Uint8Array | undefined {
    return this.files.get(path);
  }

  list(prefix: string): string[] {
    return [...this.files.keys()].filter((p) => p.startsWith(prefix)).sort();
  }
}

/** Minecraft-style resource pack stack: earlier layers override later ones. */
export class LayeredPack implements Pack {
  readonly hash: string;

  constructor(readonly id: string, private readonly layers: Pack[]) {
    this.hash = layers.map((l) => l.hash).join('+');
  }

  read(path: string): Uint8Array | undefined {
    for (const layer of this.layers) {
      const data = layer.read(path);
      if (data) return data;
    }
    return undefined;
  }

  list(prefix: string): string[] {
    const all = new Set<string>();
    for (const layer of this.layers) for (const p of layer.list(prefix)) all.add(p);
    return [...all].sort();
  }
}

const decoder = new TextDecoder();

export function readJson(pack: Pack, path: string): unknown | undefined {
  const data = pack.read(path);
  if (!data) return undefined;
  try {
    return JSON.parse(decoder.decode(data));
  } catch (e) {
    throw new RenderError('INTERNAL', `invalid JSON in ${pack.id}:${path}: ${(e as Error).message}`);
  }
}
```

`packages/core/src/node.ts`:
```ts
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { createHash } from 'node:crypto';
import { unzipSync } from 'fflate';
import { MemoryPack, type Pack } from './pack';

/** Loads a resource pack (directory or .zip) fully into memory. */
export function loadPackFromPath(id: string, path: string): Pack {
  const files = new Map<string, Uint8Array>();
  if (path.toLowerCase().endsWith('.zip')) {
    const entries = unzipSync(new Uint8Array(readFileSync(path)));
    for (const [name, data] of Object.entries(entries)) if (!name.endsWith('/')) files.set(name, data);
  } else {
    walk(path, (file) => files.set(relative(path, file).split(sep).join('/'), new Uint8Array(readFileSync(file))));
  }
  return new MemoryPack(id, files, hashFiles(files));
}

function walk(dir: string, visit: (file: string) => void): void {
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) walk(full, visit);
    else visit(full);
  }
}

function hashFiles(files: Map<string, Uint8Array>): string {
  const hash = createHash('sha1');
  for (const key of [...files.keys()].sort()) {
    hash.update(key);
    hash.update(files.get(key)!);
  }
  return hash.digest('hex').slice(0, 12);
}
```

`packages/core/src/index.ts`:
```ts
export * from './types';
export * from './errors';
export * from './pack';
```

- [ ] **Step 6: Run tests to verify they pass**

Run: `pnpm --filter @mcr/core test && pnpm --filter @mcr/core typecheck`
Expected: PASS (5 tests), no type errors.

- [ ] **Step 7: Commit**

```bash
git add package.json pnpm-workspace.yaml pnpm-lock.yaml tsconfig.base.json .gitignore packages/core
git commit -m "feat(core): monorepo scaffold, RenderError and resource packs"
```

---

### Task 2: Vanilla asset fetch script and vanilla test helper

**Files:**
- Create: `scripts/fetch-vanilla.ts`
- Create: `packages/core/test/vanilla.ts`
- Test: `packages/core/test/vanilla.test.ts`

**Interfaces:**
- Consumes: `loadPackFromPath` (Task 1)
- Produces: `.cache/vanilla-1.21.11/assets/minecraft/{items,models,textures}/…`; test helper exports `hasVanilla: boolean`, `vanillaPack(): Pack`, `VANILLA_DIR: string`

- [ ] **Step 1: Write the vanilla test helper and failing test**

`packages/core/test/vanilla.ts`:
```ts
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { loadPackFromPath } from '../src/node';
import type { Pack } from '../src/pack';

export const VANILLA_DIR =
  process.env.VANILLA_DIR ?? fileURLToPath(new URL('../../../.cache/vanilla-1.21.11', import.meta.url));
export const hasVanilla = existsSync(`${VANILLA_DIR}/assets/minecraft/items`);

if (!hasVanilla) console.warn('[vanilla] 1.21.11 assets missing — run `pnpm fetch-vanilla` to enable vanilla tests');

let cached: Pack | undefined;
export function vanillaPack(): Pack {
  return (cached ??= loadPackFromPath('vanilla', VANILLA_DIR));
}
```

`packages/core/test/vanilla.test.ts`:
```ts
import { describe, it, expect } from 'vitest';
import { hasVanilla, vanillaPack } from './vanilla';

describe.skipIf(!hasVanilla)('vanilla 1.21.11 assets', () => {
  it('contains item definitions, models and textures', () => {
    const pack = vanillaPack();
    expect(pack.read('assets/minecraft/items/diamond_sword.json')).toBeDefined();
    expect(pack.read('assets/minecraft/models/item/generated.json')).toBeDefined();
    expect(pack.read('assets/minecraft/textures/item/diamond_sword.png')).toBeDefined();
    expect(pack.read('assets/minecraft/textures/misc/enchanted_glint_item.png')).toBeDefined();
  });
});
```

- [ ] **Step 2: Run to verify it is skipped (assets absent)**

Run: `pnpm --filter @mcr/core test`
Expected: the vanilla suite is reported as skipped, with the `[vanilla] … missing` warning.

- [ ] **Step 3: Write the fetch script**

`scripts/fetch-vanilla.ts`:
```ts
import { createHash } from 'node:crypto';
import { mkdirSync, writeFileSync, existsSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { unzipSync } from 'fflate';

const VERSION = '1.21.11';
const MANIFEST = 'https://piston-meta.mojang.com/mc/game/version_manifest_v2.json';
const ROOT = fileURLToPath(new URL('..', import.meta.url));
const OUT = join(ROOT, '.cache', `vanilla-${VERSION}`);
const KEEP = /^assets\/minecraft\/(items|models|textures)\/.+[^/]$/;

async function getJson<T>(url: string): Promise<T> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`GET ${url} → ${res.status}`);
  return (await res.json()) as T;
}

async function main(): Promise<void> {
  const marker = join(OUT, '.complete');
  if (existsSync(marker) && !process.argv.includes('--force')) {
    console.log(`vanilla ${VERSION} already present at ${OUT} (use --force to refetch)`);
    return;
  }
  const manifest = await getJson<{ versions: { id: string; url: string }[] }>(MANIFEST);
  const entry = manifest.versions.find((v) => v.id === VERSION);
  if (!entry) throw new Error(`version ${VERSION} not in Mojang manifest`);
  const version = await getJson<{ downloads: { client: { url: string; sha1: string } } }>(entry.url);
  const { url, sha1 } = version.downloads.client;

  console.log(`downloading client ${VERSION}…`);
  const res = await fetch(url);
  if (!res.ok) throw new Error(`GET ${url} → ${res.status}`);
  const jar = new Uint8Array(await res.arrayBuffer());
  const actual = createHash('sha1').update(jar).digest('hex');
  if (actual !== sha1) throw new Error(`client jar sha1 mismatch: ${actual} != ${sha1}`);

  rmSync(OUT, { recursive: true, force: true });
  const files = unzipSync(jar, { filter: (f) => KEEP.test(f.name) });
  for (const [name, data] of Object.entries(files)) {
    const target = join(OUT, name);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, data);
  }
  writeFileSync(marker, `${VERSION}\n`);
  console.log(`extracted ${Object.keys(files).length} files to ${OUT}`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
```

- [ ] **Step 4: Run the script, then the test**

Run: `pnpm fetch-vanilla`
Expected: `extracted N files to …/.cache/vanilla-1.21.11` (N in the thousands).

Run: `pnpm --filter @mcr/core test`
Expected: vanilla suite PASS.

- [ ] **Step 5: Commit**

```bash
git add scripts/fetch-vanilla.ts packages/core/test/vanilla.ts packages/core/test/vanilla.test.ts
git commit -m "feat: fetch vanilla 1.21.11 assets from Mojang; vanilla test helper"
```

---

### Task 3: IDs, colours, SNBT and component parsing

**Files:**
- Create: `packages/core/src/ids.ts`, `src/colors.ts`, `src/snbt.ts`, `src/components.ts`
- Modify: `packages/core/src/index.ts`
- Test: `packages/core/test/components.test.ts`

**Interfaces:**
- Consumes: `RenderError` (Task 1)
- Produces:
  - `withNs(id): string`, `stripNs(id): string`, `assetPath(id, kind: 'items'|'models'|'textures', ext): string`, `ITEM_ID_RE: RegExp`
  - `parseColor(v: unknown): number | undefined` (0xRRGGBB)
  - `parseSnbt(src: string): unknown`
  - `interface CustomModelData { floats: number[]; flags: boolean[]; strings: string[]; colors: number[] }`
  - `interface Components { dyed_color?; custom_model_data?; item_model?; trim?: {material; pattern}; damage?; max_damage?; potion_contents?: {potion?; custom_color?}; charged_projectiles?: string[]; enchantments?: Record<string, number>; enchantment_glint_override?: boolean }`
  - `parseComponents(raw: string | undefined): Components`, `normalizeComponents(v: unknown): Components`, `canonicalKey(v: unknown): string`, `MAX_COMPONENTS_LENGTH = 8192`

- [ ] **Step 1: Write the failing tests**

`packages/core/test/components.test.ts`:
```ts
import { describe, it, expect } from 'vitest';
import { parseSnbt } from '../src/snbt';
import { parseComponents, canonicalKey, MAX_COMPONENTS_LENGTH } from '../src/components';
import { parseColor } from '../src/colors';
import { assetPath, withNs, stripNs } from '../src/ids';
import { RenderError } from '../src/errors';

describe('ids', () => {
  it('adds and strips the minecraft namespace and builds asset paths', () => {
    expect(withNs('stick')).toBe('minecraft:stick');
    expect(withNs('mod:thing')).toBe('mod:thing');
    expect(stripNs('minecraft:stick')).toBe('stick');
    expect(assetPath('item/stick', 'models', '.json')).toBe('assets/minecraft/models/item/stick.json');
    expect(assetPath('mod:block/x', 'textures', '.png')).toBe('assets/mod/textures/block/x.png');
  });
});

describe('parseColor', () => {
  it('handles signed ARGB ints and float triples', () => {
    expect(parseColor(-6265536)).toBe(0xa06540);
    expect(parseColor(0xff0000)).toBe(0xff0000);
    expect(parseColor([1, 0, 0.5])).toBe(0xff0080);
    expect(parseColor('red')).toBeUndefined();
  });
});

describe('parseSnbt', () => {
  it('parses compounds, lists, typed arrays, quoted strings and suffixed numbers', () => {
    expect(parseSnbt(`{a:1b, b:2.5f, c:"x y", 'd':[1,2], e:[I;1,2], f:true, g:minecraft:quartz}`)).toEqual({
      a: 1, b: 2.5, c: 'x y', d: [1, 2], e: [1, 2], f: true, g: 'minecraft:quartz',
    });
    expect(parseSnbt(`{"minecraft:dyed_color":5}`)).toEqual({ 'minecraft:dyed_color': 5 });
  });

  it('throws on malformed input', () => {
    expect(() => parseSnbt('{a:1')).toThrow();
    expect(() => parseSnbt('{a:1} trailing')).toThrow();
  });
});

describe('parseComponents', () => {
  it('accepts JSON and strips namespaces from keys', () => {
    expect(parseComponents('{"minecraft:dyed_color":16711680,"damage":3,"max_damage":10}')).toEqual({
      dyed_color: 16711680, damage: 3, max_damage: 10,
    });
  });

  it('accepts SNBT and normalizes ids', () => {
    expect(parseComponents('{trim:{material:quartz,pattern:"minecraft:sentry"},enchantments:{sharpness:5},charged_projectiles:[{id:firework_rocket}]}')).toEqual({
      trim: { material: 'minecraft:quartz', pattern: 'minecraft:sentry' },
      enchantments: { 'minecraft:sharpness': 5 },
      charged_projectiles: ['minecraft:firework_rocket'],
    });
  });

  it('accepts legacy shapes', () => {
    expect(parseComponents('{dyed_color:{rgb:255},enchantments:{levels:{"minecraft:unbreaking":3}},custom_model_data:7,potion_contents:"healing",enchantment_glint_override:1b}')).toEqual({
      dyed_color: 255,
      enchantments: { 'minecraft:unbreaking': 3 },
      custom_model_data: { floats: [7], flags: [], strings: [], colors: [] },
      potion_contents: { potion: 'minecraft:healing' },
      enchantment_glint_override: true,
    });
  });

  it('parses full custom_model_data and drops unknown components', () => {
    expect(parseComponents('{custom_model_data:{floats:[1.5],flags:[1b,false],strings:["a"],colors:[16711680]},lore:["x"]}')).toEqual({
      custom_model_data: { floats: [1.5], flags: [true, false], strings: ['a'], colors: [0xff0000] },
    });
  });

  it('returns {} for empty input', () => {
    expect(parseComponents(undefined)).toEqual({});
    expect(parseComponents('  ')).toEqual({});
  });

  it('rejects oversized, malformed and mistyped input with BAD_COMPONENTS', () => {
    const cases = ['x'.repeat(MAX_COMPONENTS_LENGTH + 1), '{nope', '[1,2]', '{damage:"a"}'];
    for (const raw of cases) {
      try {
        parseComponents(raw);
        expect.unreachable(`should throw for ${raw.slice(0, 20)}`);
      } catch (e) {
        expect(e).toBeInstanceOf(RenderError);
        expect((e as RenderError).code).toBe('BAD_COMPONENTS');
      }
    }
  });
});

describe('canonicalKey', () => {
  it('ignores key order', () => {
    expect(canonicalKey({ b: 1, a: { d: [1], c: 2 } })).toBe(canonicalKey({ a: { c: 2, d: [1] }, b: 1 }));
  });
});
```

- [ ] **Step 2: Run to verify failure**

Run: `pnpm --filter @mcr/core test -- components`
Expected: FAIL — modules not found.

- [ ] **Step 3: Implement**

`packages/core/src/ids.ts`:
```ts
export const ITEM_ID_RE = /^[a-z0-9_.-]+:[a-z0-9_./-]+$/;

export function withNs(id: string): string {
  return id.includes(':') ? id : `minecraft:${id}`;
}

export function stripNs(id: string): string {
  return id.startsWith('minecraft:') ? id.slice('minecraft:'.length) : id;
}

export function assetPath(id: string, kind: 'items' | 'models' | 'textures', ext: string): string {
  const full = withNs(id);
  const colon = full.indexOf(':');
  return `assets/${full.slice(0, colon)}/${kind}/${full.slice(colon + 1)}${ext}`;
}
```

`packages/core/src/colors.ts`:
```ts
/** Minecraft colours: signed/unsigned ARGB int, or [r, g, b] floats 0–1. Returns 0xRRGGBB. */
export function parseColor(value: unknown): number | undefined {
  if (typeof value === 'number' && Number.isFinite(value)) return (value >>> 0) & 0xffffff;
  if (Array.isArray(value) && value.length >= 3 && value.every((n) => typeof n === 'number')) {
    const [r, g, b] = value.slice(0, 3).map((n: number) => Math.round(Math.min(1, Math.max(0, n)) * 255));
    return (r << 16) | (g << 8) | b;
  }
  return undefined;
}
```

`packages/core/src/snbt.ts`:
```ts
/** Lenient SNBT parser: compounds, lists, typed arrays, quoted/bare strings, numbers with b/s/l/f/d suffixes, booleans. */
export function parseSnbt(src: string): unknown {
  let i = 0;
  const fail = (msg: string): never => {
    throw new SyntaxError(`SNBT: ${msg} at position ${i}`);
  };
  const ws = () => {
    while (i < src.length && /\s/.test(src[i])) i++;
  };
  const take = (re: RegExp) => {
    const start = i;
    while (i < src.length && re.test(src[i])) i++;
    return src.slice(start, i);
  };

  function quoted(): string {
    const q = src[i++];
    let out = '';
    while (i < src.length && src[i] !== q) {
      if (src[i] === '\\') i++;
      out += src[i++];
    }
    if (src[i] !== q) fail('unterminated string');
    i++;
    return out;
  }

  function compound(): Record<string, unknown> {
    i++;
    const out: Record<string, unknown> = {};
    ws();
    if (src[i] === '}') {
      i++;
      return out;
    }
    for (;;) {
      ws();
      const key = src[i] === '"' || src[i] === "'" ? quoted() : take(/[A-Za-z0-9_\-.+]/);
      if (!key) fail('expected key');
      ws();
      if (src[i] !== ':') fail("expected ':'");
      i++;
      out[key] = value();
      ws();
      if (src[i] === ',') { i++; continue; }
      if (src[i] === '}') { i++; return out; }
      fail("expected ',' or '}'");
    }
  }

  function list(): unknown[] {
    i++;
    ws();
    if (/[BIL]/.test(src[i] ?? '') && src[i + 1] === ';') i += 2;
    const out: unknown[] = [];
    ws();
    if (src[i] === ']') {
      i++;
      return out;
    }
    for (;;) {
      out.push(value());
      ws();
      if (src[i] === ',') { i++; continue; }
      if (src[i] === ']') { i++; return out; }
      fail("expected ',' or ']'");
    }
  }

  function scalar(): unknown {
    const token = take(/[A-Za-z0-9_\-.+:/]/);
    if (!token) fail('unexpected character');
    if (token === 'true') return true;
    if (token === 'false') return false;
    const m = /^([+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?)[bBsSlLfFdD]?$/.exec(token);
    return m ? Number(m[1]) : token;
  }

  function value(): unknown {
    ws();
    const c = src[i];
    if (c === '{') return compound();
    if (c === '[') return list();
    if (c === '"' || c === "'") return quoted();
    return scalar();
  }

  const result = value();
  ws();
  if (i !== src.length) fail('trailing characters');
  return result;
}
```

`packages/core/src/components.ts`:
```ts
import { RenderError } from './errors';
import { stripNs, withNs } from './ids';
import { parseColor } from './colors';
import { parseSnbt } from './snbt';

export const MAX_COMPONENTS_LENGTH = 8192;

export interface CustomModelData { floats: number[]; flags: boolean[]; strings: string[]; colors: number[] }

export interface Components {
  dyed_color?: number;
  custom_model_data?: CustomModelData;
  item_model?: string;
  trim?: { material: string; pattern: string };
  damage?: number;
  max_damage?: number;
  potion_contents?: { potion?: string; custom_color?: number };
  charged_projectiles?: string[];
  enchantments?: Record<string, number>;
  enchantment_glint_override?: boolean;
}

type Obj = Record<string, unknown>;
const isObject = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);
const bad = (msg: string): never => {
  throw new RenderError('BAD_COMPONENTS', msg);
};
const num = (v: unknown, at: string): number => (typeof v === 'number' && Number.isFinite(v) ? v : bad(`${at}: expected a number`));
const str = (v: unknown, at: string): string => (typeof v === 'string' && v.length > 0 ? v : bad(`${at}: expected a string`));
const bool = (v: unknown, at: string): boolean => (typeof v === 'boolean' ? v : num(v, at) !== 0);
const color = (v: unknown, at: string): number => parseColor(v) ?? bad(`${at}: expected a colour`);
const arr = (v: unknown, at: string): unknown[] => (v === undefined ? [] : Array.isArray(v) ? v : bad(`${at}: expected a list`));

export function parseComponents(raw: string | undefined): Components {
  if (!raw || !raw.trim()) return {};
  if (raw.length > MAX_COMPONENTS_LENGTH) bad(`components longer than ${MAX_COMPONENTS_LENGTH} characters`);
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    try {
      parsed = parseSnbt(raw);
    } catch (e) {
      bad((e as Error).message);
    }
  }
  return normalizeComponents(parsed);
}

export function normalizeComponents(input: unknown): Components {
  if (!isObject(input)) bad('components must be an object');
  const out: Components = {};
  for (const [rawKey, v] of Object.entries(input as Obj)) {
    const key = stripNs(rawKey);
    switch (key) {
      case 'dyed_color':
        out.dyed_color = color(isObject(v) ? v.rgb : v, key);
        break;
      case 'custom_model_data':
        out.custom_model_data = customModelData(v);
        break;
      case 'item_model':
        out.item_model = withNs(str(v, key));
        break;
      case 'trim':
        if (!isObject(v)) bad('trim: expected an object');
        out.trim = { material: withNs(str((v as Obj).material, 'trim.material')), pattern: withNs(str((v as Obj).pattern, 'trim.pattern')) };
        break;
      case 'damage':
      case 'max_damage':
        out[key] = num(v, key);
        break;
      case 'potion_contents':
        if (typeof v === 'string') out.potion_contents = { potion: withNs(v) };
        else if (isObject(v)) {
          out.potion_contents = {};
          if (v.potion !== undefined) out.potion_contents.potion = withNs(str(v.potion, 'potion_contents.potion'));
          if (v.custom_color !== undefined) out.potion_contents.custom_color = color(v.custom_color, 'potion_contents.custom_color');
        } else bad('potion_contents: expected a string or object');
        break;
      case 'charged_projectiles':
        out.charged_projectiles = arr(v, key).map((p, i) =>
          withNs(typeof p === 'string' ? p : str(isObject(p) ? p.id : undefined, `charged_projectiles[${i}].id`)),
        );
        break;
      case 'enchantments': {
        if (!isObject(v)) bad('enchantments: expected an object');
        const levels = isObject((v as Obj).levels) ? ((v as Obj).levels as Obj) : (v as Obj);
        out.enchantments = Object.fromEntries(Object.entries(levels).map(([k, l]) => [withNs(k), num(l, `enchantments.${k}`)]));
        break;
      }
      case 'enchantment_glint_override':
        out.enchantment_glint_override = bool(v, key);
        break;
      default:
        break; // not render-relevant
    }
  }
  return out;
}

function customModelData(v: unknown): CustomModelData {
  if (typeof v === 'number') return { floats: [v], flags: [], strings: [], colors: [] };
  if (!isObject(v)) return bad('custom_model_data: expected an object or number');
  return {
    floats: arr(v.floats, 'custom_model_data.floats').map((n, i) => num(n, `custom_model_data.floats[${i}]`)),
    flags: arr(v.flags, 'custom_model_data.flags').map((n, i) => bool(n, `custom_model_data.flags[${i}]`)),
    strings: arr(v.strings, 'custom_model_data.strings').map((n, i) => str(n, `custom_model_data.strings[${i}]`)),
    colors: arr(v.colors, 'custom_model_data.colors').map((n, i) => color(n, `custom_model_data.colors[${i}]`)),
  };
}

/** Stable JSON: object keys sorted recursively. */
export function canonicalKey(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalKey).join(',')}]`;
  if (isObject(value)) {
    return `{${Object.keys(value)
      .sort()
      .filter((k) => value[k] !== undefined)
      .map((k) => `${JSON.stringify(k)}:${canonicalKey(value[k])}`)
      .join(',')}}`;
  }
  return JSON.stringify(value);
}
```

Append to `packages/core/src/index.ts`:
```ts
export * from './ids';
export * from './colors';
export * from './snbt';
export * from './components';
```

- [ ] **Step 4: Run tests**

Run: `pnpm --filter @mcr/core test && pnpm --filter @mcr/core typecheck`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add packages/core
git commit -m "feat(core): SNBT parser and render-relevant component normalization"
```

---

### Task 4: ModelResolver

**Files:**
- Create: `packages/core/src/textures.ts` (only the `MISSING_TEXTURE` constant in this task; filled in Task 5)
- Create: `packages/core/src/resolver.ts`
- Modify: `packages/core/src/index.ts`
- Test: `packages/core/test/resolver.test.ts`

**Interfaces:**
- Consumes: `Pack`, `readJson`, `RenderError`, `withNs`, `assetPath`, types from Task 1/3
- Produces: `MISSING_TEXTURE = 'minecraft:missingno'`; `class ModelResolver(pack) { resolve(id: string): ResolvedModel | undefined }` — faces' `texture` are concrete namespaced ids (`#refs` resolved; unresolvable → `MISSING_TEXTURE`); display transforms normalized with defaults and clamps.

- [ ] **Step 1: Write the failing tests**

`packages/core/test/resolver.test.ts`:
```ts
import { describe, it, expect } from 'vitest';
import { ModelResolver } from '../src/resolver';
import { MISSING_TEXTURE } from '../src/textures';
import { RenderError } from '../src/errors';
import { fixturePack } from './helpers';
import { hasVanilla, vanillaPack } from './vanilla';

const M = 'assets/minecraft/models/';
const cube = {
  elements: [{
    from: [0, 0, 0], to: [16, 16, 16],
    faces: { north: { texture: '#north' }, south: { texture: '#south' }, up: { texture: '#missing_ref' } },
  }],
};

describe('ModelResolver', () => {
  it('merges parent chains and resolves texture references', () => {
    const pack = fixturePack({
      [`${M}block/cube.json`]: { ...cube, display: { gui: { rotation: [30, 225, 0], scale: [0.625, 0.625, 0.625] } } },
      [`${M}block/cube_all.json`]: { parent: 'block/cube', textures: { north: '#all', south: '#all' } },
      [`${M}block/stone.json`]: { parent: 'minecraft:block/cube_all', textures: { all: 'block/stone' } },
    });
    const model = new ModelResolver(pack).resolve('block/stone')!;
    expect(model.id).toBe('minecraft:block/stone');
    expect(model.generated).toBe(false);
    expect(model.elements[0].faces.north!.texture).toBe('minecraft:block/stone');
    expect(model.elements[0].faces.up!.texture).toBe(MISSING_TEXTURE);
    expect(model.display.gui).toEqual({ rotation: [30, 225, 0], translation: [0, 0, 0], scale: [0.625, 0.625, 0.625] });
    expect(model.guiLight).toBe('side');
  });

  it('detects builtin/generated', () => {
    const pack = fixturePack({
      [`${M}item/generated.json`]: { parent: 'builtin/generated', gui_light: 'front' },
      [`${M}item/stick.json`]: { parent: 'item/generated', textures: { layer0: 'item/stick' } },
    });
    const model = new ModelResolver(pack).resolve('minecraft:item/stick')!;
    expect(model.generated).toBe(true);
    expect(model.textures.layer0).toBe('minecraft:item/stick');
    expect(model.guiLight).toBe('front');
  });

  it('accepts texture objects with a sprite field', () => {
    const pack = fixturePack({ [`${M}item/x.json`]: { textures: { layer0: { sprite: 'item/x', force_translucent: true } } } });
    expect(new ModelResolver(pack).resolve('item/x')!.textures.layer0).toBe('minecraft:item/x');
  });

  it('clamps display translation and scale', () => {
    const pack = fixturePack({ [`${M}item/x.json`]: { display: { head: { translation: [100, -100, 0], scale: [9, 1, 1] } } } });
    expect(new ModelResolver(pack).resolve('item/x')!.display.head).toEqual({ rotation: [0, 0, 0], translation: [80, -80, 0], scale: [4, 1, 1] });
  });

  it('returns undefined for a missing model and tolerates a missing parent', () => {
    const pack = fixturePack({ [`${M}item/orphan.json`]: { parent: 'item/nope', textures: { layer0: 'item/a' } } });
    const resolver = new ModelResolver(pack);
    expect(resolver.resolve('item/absent')).toBeUndefined();
    expect(resolver.resolve('item/orphan')!.textures.layer0).toBe('minecraft:item/a');
  });

  it('throws INTERNAL on parent cycles', () => {
    const pack = fixturePack({ [`${M}a.json`]: { parent: 'b' }, [`${M}b.json`]: { parent: 'a' } });
    expect(() => new ModelResolver(pack).resolve('a')).toThrow(RenderError);
  });
});

describe.skipIf(!hasVanilla)('ModelResolver (vanilla)', () => {
  it('resolves an item model and a block model', () => {
    const resolver = new ModelResolver(vanillaPack());
    const sword = resolver.resolve('item/diamond_sword')!;
    expect(sword.generated).toBe(true);
    expect(sword.textures.layer0).toBe('minecraft:item/diamond_sword');
    const stone = resolver.resolve('block/stone')!;
    expect(stone.elements).toHaveLength(1);
    expect(stone.elements[0].faces.north!.texture).toBe('minecraft:block/stone');
    expect(stone.display.gui).toBeDefined();
  });
});
```

- [ ] **Step 2: Run to verify failure**

Run: `pnpm --filter @mcr/core test -- resolver`
Expected: FAIL — modules not found.

- [ ] **Step 3: Implement**

`packages/core/src/textures.ts` (initial content):
```ts
export const MISSING_TEXTURE = 'minecraft:missingno';
```

`packages/core/src/resolver.ts`:
```ts
import { readJson, type Pack } from './pack';
import { assetPath, withNs } from './ids';
import { RenderError } from './errors';
import { MISSING_TEXTURE } from './textures';
import type { DisplayContext, ModelElement, ModelFace, ResolvedModel, Transform, Vec3 } from './types';

const MAX_DEPTH = 32;
const GENERATED = 'minecraft:builtin/generated';

type TextureValue = string | { sprite: string };
interface RawModel {
  parent?: string;
  textures?: Record<string, TextureValue>;
  elements?: ModelElement[];
  display?: Record<string, Partial<Transform>>;
  gui_light?: 'front' | 'side';
}

const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));
const vec = (v: unknown, fallback: Vec3): Vec3 =>
  Array.isArray(v) && v.length === 3 && v.every((n) => typeof n === 'number') ? (v as Vec3) : fallback;

export function normalizeTransform(t: Partial<Transform>): Transform {
  return {
    rotation: vec(t.rotation, [0, 0, 0]),
    translation: vec(t.translation, [0, 0, 0]).map((n) => clamp(n, -80, 80)) as Vec3,
    scale: vec(t.scale, [1, 1, 1]).map((n) => clamp(n, -4, 4)) as Vec3,
  };
}

export class ModelResolver {
  private readonly cache = new Map<string, ResolvedModel | undefined>();

  constructor(private readonly pack: Pack) {}

  resolve(id: string): ResolvedModel | undefined {
    const key = withNs(id);
    if (!this.cache.has(key)) this.cache.set(key, this.load(key));
    return this.cache.get(key);
  }

  private load(id: string): ResolvedModel | undefined {
    const chain: RawModel[] = [];
    const seen = new Set<string>();
    let generated = false;
    let current: string | undefined = id;
    while (current) {
      if (current === GENERATED) {
        generated = true;
        break;
      }
      if (seen.has(current)) throw new RenderError('INTERNAL', `model parent cycle at ${current} (resolving ${id})`);
      if (seen.size >= MAX_DEPTH) throw new RenderError('INTERNAL', `model parent chain deeper than ${MAX_DEPTH} (resolving ${id})`);
      seen.add(current);
      const raw = readJson(this.pack, assetPath(current, 'models', '.json')) as RawModel | undefined;
      if (!raw) {
        if (chain.length === 0) return undefined;
        break; // missing parent: use what we have
      }
      chain.push(raw);
      current = raw.parent ? withNs(raw.parent) : undefined;
    }

    const textures: Record<string, string> = {};
    let elements: ModelElement[] = [];
    const display: Partial<Record<DisplayContext, Transform>> = {};
    let guiLight: 'front' | 'side' = 'side';
    for (const raw of [...chain].reverse()) {
      for (const [k, v] of Object.entries(raw.textures ?? {})) textures[k] = typeof v === 'string' ? v : v.sprite;
      if (raw.elements) elements = raw.elements;
      for (const [ctx, t] of Object.entries(raw.display ?? {})) display[ctx as DisplayContext] = normalizeTransform(t);
      if (raw.gui_light) guiLight = raw.gui_light;
    }

    const resolveRef = (ref: string): string => {
      let cur = ref;
      for (let i = 0; i < MAX_DEPTH && cur.startsWith('#'); i++) cur = textures[cur.slice(1)] ?? MISSING_TEXTURE;
      return cur.startsWith('#') ? MISSING_TEXTURE : withNs(cur);
    };

    return {
      id,
      generated: generated && elements.length === 0,
      textures: Object.fromEntries(Object.entries(textures).map(([k, v]) => [k, resolveRef(v)])),
      elements: elements.map((el) => ({
        ...el,
        faces: Object.fromEntries(
          Object.entries(el.faces ?? {}).map(([name, face]) => [name, { ...(face as ModelFace), texture: resolveRef((face as ModelFace).texture) }]),
        ),
      })),
      display,
      guiLight,
    };
  }
}
```

Append to `packages/core/src/index.ts`:
```ts
export * from './textures';
export * from './resolver';
```

- [ ] **Step 4: Run tests**

Run: `pnpm --filter @mcr/core test && pnpm --filter @mcr/core typecheck`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add packages/core
git commit -m "feat(core): model resolver with parent chains and texture refs"
```

---

### Task 5: Textures and atlas

**Files:**
- Modify: `packages/core/src/textures.ts`
- Create: `packages/core/src/atlas.ts`
- Modify: `packages/core/src/index.ts`
- Test: `packages/core/test/textures.test.ts`

**Interfaces:**
- Consumes: `Pack`, `assetPath`
- Produces:
  - `interface RGBAImage { width: number; height: number; data: Uint8Array }`
  - `missingImage(): RGBAImage`, `decodePng(bytes): RGBAImage`, `encodePng(img): Uint8Array`
  - `loadTexture(pack, id): { image: RGBAImage; missing: boolean }` (`MISSING_TEXTURE` → checkerboard, `missing: false`)
  - `interface AtlasRect { u0; v0; u1; v1 }` (normalized), `interface Atlas { png: Uint8Array; width; height; rects: Map<string, AtlasRect> }`, `buildAtlas(images: Map<string, RGBAImage>): Atlas`

- [ ] **Step 1: Write the failing tests**

`packages/core/test/textures.test.ts`:
```ts
import { describe, it, expect } from 'vitest';
import { decodePng, loadTexture, missingImage, MISSING_TEXTURE } from '../src/textures';
import { buildAtlas } from '../src/atlas';
import { fixturePack, makePng } from './helpers';

const T = 'assets/minecraft/textures/';
const px = (img: { width: number; data: Uint8Array }, x: number, y: number) => [...img.data.subarray((y * img.width + x) * 4, (y * img.width + x) * 4 + 4)];

describe('textures', () => {
  it('builds the magenta/black missing texture', () => {
    const img = missingImage();
    expect([img.width, img.height]).toEqual([16, 16]);
    expect(px(img, 0, 0)).toEqual([248, 0, 248, 255]);
    expect(px(img, 8, 0)).toEqual([0, 0, 0, 255]);
    expect(px(img, 8, 8)).toEqual([248, 0, 248, 255]);
  });

  it('loads a texture and flags missing ones', () => {
    const pack = fixturePack({ [`${T}item/a.png`]: makePng(2, 2, () => [10, 20, 30, 255]) });
    const a = loadTexture(pack, 'item/a');
    expect(a.missing).toBe(false);
    expect(px(a.image, 1, 1)).toEqual([10, 20, 30, 255]);
    const b = loadTexture(pack, 'item/b');
    expect(b.missing).toBe(true);
    expect(b.image.width).toBe(16);
    expect(loadTexture(pack, MISSING_TEXTURE).missing).toBe(false);
  });

  it('crops animated textures to frame 0', () => {
    const pack = fixturePack({
      [`${T}item/anim.png`]: makePng(2, 4, (_x, y) => (y < 2 ? [255, 0, 0, 255] : [0, 255, 0, 255])),
      [`${T}item/anim.png.mcmeta`]: { animation: {} },
    });
    const { image } = loadTexture(pack, 'item/anim');
    expect([image.width, image.height]).toEqual([2, 2]);
    expect(px(image, 0, 1)).toEqual([255, 0, 0, 255]);
  });
});

describe('buildAtlas', () => {
  it('stacks images vertically and returns normalized rects', () => {
    const a = { width: 2, height: 2, data: new Uint8Array(16).fill(255) };
    const b = { width: 4, height: 4, data: new Uint8Array(64).fill(128) };
    const atlas = buildAtlas(new Map([['b', b], ['a', a]]));
    expect([atlas.width, atlas.height]).toEqual([4, 6]);
    expect(atlas.rects.get('a')).toEqual({ u0: 0, v0: 0, u1: 0.5, v1: 2 / 6 });
    expect(atlas.rects.get('b')).toEqual({ u0: 0, v0: 2 / 6, u1: 1, v1: 1 });
    const decoded = decodePng(atlas.png);
    expect(px(decoded, 0, 0)).toEqual([255, 255, 255, 255]);
    expect(px(decoded, 3, 5)).toEqual([128, 128, 128, 128]);
  });
});
```

- [ ] **Step 2: Run to verify failure**

Run: `pnpm --filter @mcr/core test -- textures`
Expected: FAIL — `missingImage`/`buildAtlas` not exported.

- [ ] **Step 3: Implement**

`packages/core/src/textures.ts` (replace):
```ts
import pngjs from 'pngjs';
import type { Pack } from './pack';
import { assetPath } from './ids';

const { PNG } = pngjs;

export const MISSING_TEXTURE = 'minecraft:missingno';

export interface RGBAImage { width: number; height: number; data: Uint8Array }

export function missingImage(): RGBAImage {
  const data = new Uint8Array(16 * 16 * 4);
  for (let y = 0; y < 16; y++) {
    for (let x = 0; x < 16; x++) {
      const magenta = (x < 8) === (y < 8);
      data.set(magenta ? [248, 0, 248, 255] : [0, 0, 0, 255], (y * 16 + x) * 4);
    }
  }
  return { width: 16, height: 16, data };
}

export function decodePng(bytes: Uint8Array): RGBAImage {
  const png = PNG.sync.read(Buffer.from(bytes));
  return { width: png.width, height: png.height, data: new Uint8Array(png.data) };
}

export function encodePng(image: RGBAImage): Uint8Array {
  const png = new PNG({ width: image.width, height: image.height });
  png.data.set(image.data);
  return new Uint8Array(PNG.sync.write(png));
}

function cropTop(image: RGBAImage, height: number): RGBAImage {
  return { width: image.width, height, data: image.data.slice(0, image.width * height * 4) };
}

export function loadTexture(pack: Pack, id: string): { image: RGBAImage; missing: boolean } {
  if (id === MISSING_TEXTURE) return { image: missingImage(), missing: false };
  const path = assetPath(id, 'textures', '.png');
  const bytes = pack.read(path);
  if (!bytes) return { image: missingImage(), missing: true };
  let image: RGBAImage;
  try {
    image = decodePng(bytes);
  } catch {
    return { image: missingImage(), missing: true };
  }
  if (pack.read(`${path}.mcmeta`) && image.height > image.width) image = cropTop(image, image.width);
  return { image, missing: false };
}
```

`packages/core/src/atlas.ts`:
```ts
import { encodePng, type RGBAImage } from './textures';

export interface AtlasRect { u0: number; v0: number; u1: number; v1: number }
export interface Atlas { png: Uint8Array; width: number; height: number; rects: Map<string, AtlasRect> }

/** Stacks images vertically (sorted by id for determinism). Items use few textures, so packing efficiency is irrelevant. */
export function buildAtlas(images: Map<string, RGBAImage>): Atlas {
  const ids = [...images.keys()].sort();
  const width = Math.max(1, ...ids.map((id) => images.get(id)!.width));
  const height = Math.max(1, ids.reduce((sum, id) => sum + images.get(id)!.height, 0));
  const data = new Uint8Array(width * height * 4);
  const rects = new Map<string, AtlasRect>();
  let y = 0;
  for (const id of ids) {
    const img = images.get(id)!;
    for (let row = 0; row < img.height; row++) {
      data.set(img.data.subarray(row * img.width * 4, (row + 1) * img.width * 4), (y + row) * width * 4);
    }
    rects.set(id, { u0: 0, v0: y / height, u1: img.width / width, v1: (y + img.height) / height });
    y += img.height;
  }
  return { png: encodePng({ width, height, data }), width, height, rects };
}
```

Append to `packages/core/src/index.ts`:
```ts
export * from './atlas';
```

- [ ] **Step 4: Run tests**

Run: `pnpm --filter @mcr/core test && pnpm --filter @mcr/core typecheck`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add packages/core
git commit -m "feat(core): texture loading, missing texture, animated crop, atlas"
```

---

### Task 6: Element geometry

**Files:**
- Create: `packages/core/src/geometry.ts`
- Modify: `packages/core/src/index.ts`
- Test: `packages/core/test/geometry.test.ts`

**Interfaces:**
- Consumes: `ModelElement`, `ResolvedModel`, `FaceName`, `Vec3`, `FACE_NAMES`
- Produces:
  - `type UV = [number, number]`
  - `interface Quad { positions: [Vec3,Vec3,Vec3,Vec3]; uvs: [UV,UV,UV,UV]; normal: Vec3; texture: string; tint: number; shade: boolean }` — positions in model units 0–16, corners TL,TR,BR,BL as seen from outside; uvs 0–1 within the texture
  - `WHITE = 0xffffff`
  - `faceCorners(face, from, to)`, `defaultUv(face, from, to): [u1,v1,u2,v2]` (0–16 units)
  - `makeQuad(face, from, to, uvRect01: [u1,v1,u2,v2], texture, tint, shade, rotation = 0): Quad`
  - `elementQuads(el: ModelElement, tints: number[]): Quad[]`, `modelQuads(model: ResolvedModel, tints: number[]): Quad[]`

- [ ] **Step 1: Write the failing tests**

`packages/core/test/geometry.test.ts`:
```ts
import { describe, it, expect } from 'vitest';
import { defaultUv, elementQuads, faceCorners, WHITE } from '../src/geometry';
import type { ModelElement, Vec3 } from '../src/types';

const allFaces = (texture: string) =>
  Object.fromEntries(['down', 'up', 'north', 'south', 'west', 'east'].map((f) => [f, { texture }]));
const close = (a: Vec3, b: Vec3) => a.forEach((n, i) => expect(n).toBeCloseTo(b[i], 5));

describe('faceCorners / defaultUv', () => {
  it('orders south corners TL, TR, BR, BL', () => {
    expect(faceCorners('south', [0, 0, 0], [16, 16, 16])).toEqual([[0, 16, 16], [16, 16, 16], [16, 0, 16], [0, 0, 16]]);
  });

  it('computes default UVs from element bounds', () => {
    expect(defaultUv('north', [2, 3, 4], [10, 11, 12])).toEqual([6, 5, 14, 13]);
    expect(defaultUv('up', [2, 3, 4], [10, 11, 12])).toEqual([2, 4, 10, 12]);
    expect(defaultUv('down', [2, 3, 4], [10, 11, 12])).toEqual([2, 4, 10, 12]);
  });
});

describe('elementQuads', () => {
  it('emits one quad per defined face with normalized UVs', () => {
    const el: ModelElement = { from: [0, 0, 0], to: [16, 16, 16], faces: allFaces('minecraft:block/stone') };
    const quads = elementQuads(el, []);
    expect(quads).toHaveLength(6);
    const south = quads.find((q) => q.normal[2] === 1)!;
    expect(south.uvs).toEqual([[0, 0], [1, 0], [1, 1], [0, 1]]);
    expect(south.tint).toBe(WHITE);
    expect(south.shade).toBe(true);
  });

  it('applies tintindex, explicit uv and face rotation', () => {
    const el: ModelElement = {
      from: [0, 0, 0], to: [16, 16, 16], shade: false,
      faces: { south: { texture: 't', uv: [0, 0, 8, 8], rotation: 90, tintindex: 1 } },
    };
    const [q] = elementQuads(el, [0x111111, 0x222222]);
    expect(q.tint).toBe(0x222222);
    expect(q.shade).toBe(false);
    // rotated 90° clockwise: TL vertex shows the texture's BL corner
    expect(q.uvs).toEqual([[0, 0.5], [0, 0], [0.5, 0], [0.5, 0.5]]);
  });

  it('rotates elements around their origin', () => {
    const el: ModelElement = {
      from: [8, 0, 8], to: [16, 16, 8],
      rotation: { origin: [8, 8, 8], axis: 'y', angle: 90 },
      faces: { south: { texture: 't' } },
    };
    const [q] = elementQuads(el, []);
    close(q.positions[1], [8, 16, 0]); // TR was (16,16,8)
    close(q.normal, [1, 0, 0]);
  });

  it('rescales across the rotation axis', () => {
    const el: ModelElement = {
      from: [0, 0, 8], to: [16, 16, 8],
      rotation: { origin: [8, 8, 8], axis: 'y', angle: 45, rescale: true },
      faces: { south: { texture: 't' } },
    };
    const [q] = elementQuads(el, []);
    // (16,_,8) → rotated to (8+5.657, _, 8-5.657), rescaled by √2 → (16, _, 0)
    close(q.positions[1], [16, 16, 0]);
  });
});
```

- [ ] **Step 2: Run to verify failure**

Run: `pnpm --filter @mcr/core test -- geometry`
Expected: FAIL — module not found.

- [ ] **Step 3: Implement**

`packages/core/src/geometry.ts`:
```ts
import { FACE_NAMES, type ElementRotation, type FaceName, type ModelElement, type ResolvedModel, type Vec3 } from './types';

export type UV = [number, number];
export interface Quad {
  positions: [Vec3, Vec3, Vec3, Vec3];
  uvs: [UV, UV, UV, UV];
  normal: Vec3;
  texture: string;
  tint: number;
  shade: boolean;
}

export const WHITE = 0xffffff;

const NORMALS: Record<FaceName, Vec3> = {
  down: [0, -1, 0], up: [0, 1, 0], north: [0, 0, -1], south: [0, 0, 1], west: [-1, 0, 0], east: [1, 0, 0],
};

/** Corners TL, TR, BR, BL as seen from outside the face (Minecraft texture orientation). */
export function faceCorners(face: FaceName, from: Vec3, to: Vec3): [Vec3, Vec3, Vec3, Vec3] {
  const [x1, y1, z1] = from;
  const [x2, y2, z2] = to;
  switch (face) {
    case 'north': return [[x2, y2, z1], [x1, y2, z1], [x1, y1, z1], [x2, y1, z1]];
    case 'south': return [[x1, y2, z2], [x2, y2, z2], [x2, y1, z2], [x1, y1, z2]];
    case 'west': return [[x1, y2, z1], [x1, y2, z2], [x1, y1, z2], [x1, y1, z1]];
    case 'east': return [[x2, y2, z2], [x2, y2, z1], [x2, y1, z1], [x2, y1, z2]];
    case 'up': return [[x1, y2, z1], [x2, y2, z1], [x2, y2, z2], [x1, y2, z2]];
    case 'down': return [[x1, y1, z2], [x2, y1, z2], [x2, y1, z1], [x1, y1, z1]];
  }
}

/** Minecraft's automatic UVs (0–16 units) for a face without an explicit "uv". */
export function defaultUv(face: FaceName, from: Vec3, to: Vec3): [number, number, number, number] {
  const [x1, y1, z1] = from;
  const [x2, y2, z2] = to;
  switch (face) {
    case 'down': return [x1, 16 - z2, x2, 16 - z1];
    case 'up': return [x1, z1, x2, z2];
    case 'north': return [16 - x2, 16 - y2, 16 - x1, 16 - y1];
    case 'south': return [x1, 16 - y2, x2, 16 - y1];
    case 'west': return [z1, 16 - y2, z2, 16 - y1];
    case 'east': return [16 - z2, 16 - y2, 16 - z1, 16 - y1];
  }
}

export function makeQuad(
  face: FaceName, from: Vec3, to: Vec3, uvRect: [number, number, number, number],
  texture: string, tint: number, shade: boolean, rotation = 0,
): Quad {
  const [u1, v1, u2, v2] = uvRect;
  const base: UV[] = [[u1, v1], [u2, v1], [u2, v2], [u1, v2]];
  const steps = ((Math.round(rotation / 90) % 4) + 4) % 4;
  const uvs = [0, 1, 2, 3].map((i) => base[(i - steps + 4) % 4]) as Quad['uvs'];
  return { positions: faceCorners(face, from, to), uvs, normal: NORMALS[face], texture, tint, shade };
}

function rotate(p: Vec3, axis: 'x' | 'y' | 'z', rad: number): Vec3 {
  const c = Math.cos(rad);
  const s = Math.sin(rad);
  const [x, y, z] = p;
  if (axis === 'x') return [x, y * c - z * s, y * s + z * c];
  if (axis === 'y') return [x * c + z * s, y, -x * s + z * c];
  return [x * c - y * s, x * s + y * c, z];
}

function rotatePoint(p: Vec3, r: ElementRotation): Vec3 {
  const rad = (r.angle * Math.PI) / 180;
  const local: Vec3 = [p[0] - r.origin[0], p[1] - r.origin[1], p[2] - r.origin[2]];
  const out = rotate(local, r.axis, rad);
  if (r.rescale) {
    const k = 1 / Math.cos(Math.abs(rad));
    const axisIndex = { x: 0, y: 1, z: 2 }[r.axis];
    for (let i = 0; i < 3; i++) if (i !== axisIndex) out[i] *= k;
  }
  return [out[0] + r.origin[0], out[1] + r.origin[1], out[2] + r.origin[2]];
}

export function elementQuads(el: ModelElement, tints: number[]): Quad[] {
  const quads: Quad[] = [];
  for (const face of FACE_NAMES) {
    const f = el.faces[face];
    if (!f) continue;
    const uv = (f.uv ?? defaultUv(face, el.from, el.to)).map((n) => n / 16) as [number, number, number, number];
    const tint = f.tintindex !== undefined && f.tintindex >= 0 ? tints[f.tintindex] ?? WHITE : WHITE;
    const quad = makeQuad(face, el.from, el.to, uv, f.texture, tint, el.shade ?? true, f.rotation ?? 0);
    if (el.rotation) {
      const r = el.rotation;
      quad.positions = quad.positions.map((p) => rotatePoint(p, r)) as Quad['positions'];
      quad.normal = rotate(quad.normal, r.axis, (r.angle * Math.PI) / 180);
    }
    quads.push(quad);
  }
  return quads;
}

export function modelQuads(model: ResolvedModel, tints: number[]): Quad[] {
  return model.elements.flatMap((el) => elementQuads(el, tints));
}
```

Append to `packages/core/src/index.ts`:
```ts
export * from './geometry';
```

- [ ] **Step 4: Run tests**

Run: `pnpm --filter @mcr/core test && pnpm --filter @mcr/core typecheck`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add packages/core
git commit -m "feat(core): element geometry with UVs, face rotation and element rotation"
```

---

### Task 7: item/generated extrusion

**Files:**
- Create: `packages/core/src/generated.ts`
- Modify: `packages/core/src/index.ts`
- Test: `packages/core/test/generated.test.ts`

**Interfaces:**
- Consumes: `makeQuad`, `Quad`, `RGBAImage`
- Produces: `interface GeneratedLayer { texture: string; image: RGBAImage; tint: number }`, `generatedQuads(layers: GeneratedLayer[]): Quad[]` — per layer: a south (front) and north (back) quad over 0–16 at z 7.5–8.5 (pushed out by 0.01 per layer index), plus one edge quad for every opaque pixel side whose neighbour is transparent or out of bounds.

- [ ] **Step 1: Write the failing tests**

`packages/core/test/generated.test.ts`:
```ts
import { describe, it, expect } from 'vitest';
import { generatedQuads } from '../src/generated';
import { decodePng, loadTexture } from '../src/textures';
import { makePng, type Rgba } from './helpers';
import { hasVanilla, vanillaPack } from './vanilla';

const image = (w: number, h: number, pixel: (x: number, y: number) => Rgba) => decodePng(makePng(w, h, pixel));
const OPAQUE: Rgba = [255, 255, 255, 255];
const CLEAR: Rgba = [0, 0, 0, 0];

describe('generatedQuads', () => {
  it('one opaque pixel → front, back and four edges', () => {
    const img = image(2, 2, (x, y) => (x === 0 && y === 0 ? OPAQUE : CLEAR));
    const quads = generatedQuads([{ texture: 't', image: img, tint: 0x123456 }]);
    expect(quads).toHaveLength(6);
    expect(quads.every((q) => q.tint === 0x123456 && q.texture === 't')).toBe(true);
    const up = quads.find((q) => q.normal[1] === 1)!;
    expect(up.positions.every((p) => p[1] === 16)).toBe(true);
    expect(up.positions.every((p) => p[0] >= 0 && p[0] <= 8)).toBe(true);
  });

  it('fully opaque 2x2 → 2 faces + 8 outer edges, no inner edges', () => {
    const quads = generatedQuads([{ texture: 't', image: image(2, 2, () => OPAQUE), tint: 0xffffff }]);
    expect(quads).toHaveLength(10);
  });

  it('back face mirrors U so the texture lines up through the item', () => {
    const [front, back] = generatedQuads([{ texture: 't', image: image(1, 1, () => OPAQUE), tint: 0xffffff }]);
    expect(front.normal).toEqual([0, 0, 1]);
    expect(back.normal).toEqual([0, 0, -1]);
    expect(back.uvs[0]).toEqual([1, 0]); // TL of the back face sits at x=16
  });

  it('offsets later layers outward', () => {
    const img = image(1, 1, () => OPAQUE);
    const quads = generatedQuads([{ texture: 'a', image: img, tint: 0xffffff }, { texture: 'b', image: img, tint: 0xffffff }]);
    const frontB = quads.find((q) => q.texture === 'b' && q.normal[2] === 1)!;
    expect(frontB.positions[0][2]).toBeCloseTo(8.51);
  });
});

describe.skipIf(!hasVanilla)('generatedQuads (vanilla)', () => {
  it('extrudes the stick with in-bounds geometry', () => {
    const { image: img } = loadTexture(vanillaPack(), 'item/stick');
    const quads = generatedQuads([{ texture: 'minecraft:item/stick', image: img, tint: 0xffffff }]);
    let expected = 2;
    const opaque = (x: number, y: number) => x >= 0 && y >= 0 && x < img.width && y < img.height && img.data[(y * img.width + x) * 4 + 3] > 0;
    for (let y = 0; y < img.height; y++)
      for (let x = 0; x < img.width; x++)
        if (opaque(x, y)) expected += [opaque(x, y - 1), opaque(x, y + 1), opaque(x - 1, y), opaque(x + 1, y)].filter((n) => !n).length;
    expect(quads).toHaveLength(expected);
    expect(quads.flatMap((q) => q.positions.flat()).every((n) => n >= 0 && n <= 16)).toBe(true);
  });
});
```

- [ ] **Step 2: Run to verify failure**

Run: `pnpm --filter @mcr/core test -- generated`
Expected: FAIL — module not found.

- [ ] **Step 3: Implement**

`packages/core/src/generated.ts`:
```ts
import { makeQuad, type Quad } from './geometry';
import type { RGBAImage } from './textures';

export interface GeneratedLayer { texture: string; image: RGBAImage; tint: number }

/** Inset (in texels) so nearest sampling of one-pixel edge faces never bleeds into neighbours. */
const INSET = 0.01;

export function generatedQuads(layers: GeneratedLayer[]): Quad[] {
  const quads: Quad[] = [];
  layers.forEach((layer, index) => {
    const { width: w, height: h, data } = layer.image;
    const sx = 16 / w;
    const sy = 16 / h;
    const z1 = 7.5 - index * 0.01;
    const z2 = 8.5 + index * 0.01;
    const opaque = (x: number, y: number) => x >= 0 && y >= 0 && x < w && y < h && data[(y * w + x) * 4 + 3] > 0;
    const quad = (face: Parameters<typeof makeQuad>[0], from: [number, number, number], to: [number, number, number], uv: [number, number, number, number]) =>
      quads.push(makeQuad(face, from, to, uv, layer.texture, layer.tint, true));

    quad('south', [0, 0, z1], [16, 16, z2], [0, 0, 1, 1]);
    quad('north', [0, 0, z1], [16, 16, z2], [1, 0, 0, 1]);

    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        if (!opaque(x, y)) continue;
        const from: [number, number, number] = [x * sx, 16 - (y + 1) * sy, z1];
        const to: [number, number, number] = [(x + 1) * sx, 16 - y * sy, z2];
        const uv: [number, number, number, number] = [(x + INSET) / w, (y + INSET) / h, (x + 1 - INSET) / w, (y + 1 - INSET) / h];
        if (!opaque(x, y - 1)) quad('up', from, to, uv);
        if (!opaque(x, y + 1)) quad('down', from, to, uv);
        if (!opaque(x - 1, y)) quad('west', from, to, uv);
        if (!opaque(x + 1, y)) quad('east', from, to, uv);
      }
    }
  });
  return quads;
}
```

Append to `packages/core/src/index.ts`:
```ts
export * from './generated';
```

- [ ] **Step 4: Run tests**

Run: `pnpm --filter @mcr/core test && pnpm --filter @mcr/core typecheck`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add packages/core
git commit -m "feat(core): item/generated layer extrusion"
```

---

### Task 8: Item definition evaluator

**Files:**
- Create: `packages/core/src/properties.ts`, `packages/core/src/evaluator.ts`
- Modify: `packages/core/src/index.ts`
- Test: `packages/core/test/evaluator.test.ts`

**Interfaces:**
- Consumes: `Components`, `withNs`, `stripNs`, `assetPath`, `ITEM_ID_RE`, `readJson`, `RenderError`, `Warning`, `DisplayContext`
- Produces:
  - `interface EvalContext { components: Components; display: DisplayContext; use: number /* 0–1 */ }`
  - `interface TintSource { type: string; [key: string]: unknown }`
  - `type ResolvedPart = { kind: 'model'; model: string; tints: TintSource[] } | { kind: 'placeholder'; reason: 'special' | 'missing' }`
  - `evaluateItem(pack, itemId, ctx): { parts: ResolvedPart[]; warnings: Warning[] }` — throws `RenderError('UNKNOWN_ITEM')`
  - `conditionProperty`, `selectProperty`, `rangeProperty` (node, ctx, warnings)

- [ ] **Step 1: Write the failing tests**

`packages/core/test/evaluator.test.ts`:
```ts
import { describe, it, expect } from 'vitest';
import { evaluateItem, type EvalContext } from '../src/evaluator';
import { RenderError } from '../src/errors';
import type { Components } from '../src/components';
import { fixturePack } from './helpers';
import { hasVanilla, vanillaPack } from './vanilla';

const I = 'assets/minecraft/items/';
const ctx = (components: Components = {}, extra: Partial<EvalContext> = {}): EvalContext => ({ components, display: 'gui', use: 0, ...extra });
const model = (m: string, tints: unknown[] = []) => ({ type: 'minecraft:model', model: m, tints });
const models = (r: ReturnType<typeof evaluateItem>) => r.parts.map((p) => (p.kind === 'model' ? p.model : `<${p.reason}>`));

const pack = fixturePack({
  [`${I}plain.json`]: { model: model('item/plain', [{ type: 'minecraft:dye', default: -1 }]) },
  [`${I}combo.json`]: { model: { type: 'minecraft:composite', models: [model('item/a'), { type: 'minecraft:empty' }, model('item/b')] } },
  [`${I}cond.json`]: { model: { type: 'minecraft:condition', property: 'minecraft:broken', on_true: model('item/broken'), on_false: model('item/ok') } },
  [`${I}sel.json`]: {
    model: {
      type: 'minecraft:select', property: 'minecraft:trim_material',
      cases: [{ when: ['minecraft:gold', 'minecraft:quartz'], model: model('item/trimmed') }],
      fallback: model('item/untrimmed'),
    },
  },
  [`${I}ctx.json`]: { model: { type: 'select', property: 'display_context', cases: [{ when: 'gui', model: model('item/gui') }], fallback: model('item/hand') } },
  [`${I}range.json`]: {
    model: {
      type: 'minecraft:range_dispatch', property: 'minecraft:custom_model_data', scale: 2,
      entries: [{ threshold: 1, model: model('item/one') }, { threshold: 3, model: model('item/three') }],
      fallback: model('item/zero'),
    },
  },
  [`${I}nofallback.json`]: { model: { type: 'minecraft:select', property: 'minecraft:charge_type', cases: [] } },
  [`${I}special.json`]: { model: { type: 'minecraft:special', base: 'item/x', model: { type: 'minecraft:head' } } },
  [`${I}weird.json`]: { model: { type: 'minecraft:condition', property: 'mod:unknown', on_true: model('item/t'), on_false: model('item/f') } },
});

describe('evaluateItem', () => {
  it('resolves a plain model with tints', () => {
    const r = evaluateItem(pack, 'plain', ctx());
    expect(r.parts).toEqual([{ kind: 'model', model: 'minecraft:item/plain', tints: [{ type: 'minecraft:dye', default: -1 }] }]);
    expect(r.warnings).toEqual([]);
  });

  it('flattens composites and skips empty', () => {
    expect(models(evaluateItem(pack, 'minecraft:combo', ctx()))).toEqual(['minecraft:item/a', 'minecraft:item/b']);
  });

  it('evaluates broken from damage/max_damage', () => {
    expect(models(evaluateItem(pack, 'cond', ctx({ damage: 9, max_damage: 10 })))).toEqual(['minecraft:item/broken']);
    expect(models(evaluateItem(pack, 'cond', ctx({ damage: 1, max_damage: 10 })))).toEqual(['minecraft:item/ok']);
  });

  it('selects on trim material with list cases and fallback', () => {
    const trim = (material: string) => ({ trim: { material, pattern: 'minecraft:sentry' } });
    expect(models(evaluateItem(pack, 'sel', ctx(trim('minecraft:quartz'))))).toEqual(['minecraft:item/trimmed']);
    expect(models(evaluateItem(pack, 'sel', ctx(trim('minecraft:iron'))))).toEqual(['minecraft:item/untrimmed']);
    expect(models(evaluateItem(pack, 'sel', ctx()))).toEqual(['minecraft:item/untrimmed']);
  });

  it('selects on display context', () => {
    expect(models(evaluateItem(pack, 'ctx', ctx()))).toEqual(['minecraft:item/gui']);
    expect(models(evaluateItem(pack, 'ctx', ctx({}, { display: 'ground' })))).toEqual(['minecraft:item/hand']);
  });

  it('range_dispatch picks the highest threshold ≤ value × scale', () => {
    const cmd = (f: number) => ({ custom_model_data: { floats: [f], flags: [], strings: [], colors: [] } });
    expect(models(evaluateItem(pack, 'range', ctx()))).toEqual(['minecraft:item/zero']);
    expect(models(evaluateItem(pack, 'range', ctx(cmd(0.5))))).toEqual(['minecraft:item/one']);
    expect(models(evaluateItem(pack, 'range', ctx(cmd(2))))).toEqual(['minecraft:item/three']);
  });

  it('missing fallback → missing placeholder + warning', () => {
    const r = evaluateItem(pack, 'nofallback', ctx());
    expect(models(r)).toEqual(['<missing>']);
    expect(r.warnings.map((w) => w.code)).toEqual(['MISSING_MODEL']);
  });

  it('special → placeholder + UNSUPPORTED_SPECIAL', () => {
    const r = evaluateItem(pack, 'special', ctx());
    expect(models(r)).toEqual(['<special>']);
    expect(r.warnings[0].code).toBe('UNSUPPORTED_SPECIAL');
  });

  it('unknown property → false + UNSUPPORTED_PROPERTY', () => {
    const r = evaluateItem(pack, 'weird', ctx());
    expect(models(r)).toEqual(['minecraft:item/f']);
    expect(r.warnings[0].code).toBe('UNSUPPORTED_PROPERTY');
  });

  it('item_model component overrides the definition lookup', () => {
    expect(models(evaluateItem(pack, 'cond', ctx({ item_model: 'minecraft:plain' })))).toEqual(['minecraft:item/plain']);
  });

  it('throws UNKNOWN_ITEM for unknown or invalid ids', () => {
    for (const id of ['nope', '../secret', 'A:B']) {
      try {
        evaluateItem(pack, id, ctx());
        expect.unreachable();
      } catch (e) {
        expect((e as RenderError).code).toBe('UNKNOWN_ITEM');
      }
    }
  });
});

describe.skipIf(!hasVanilla)('evaluateItem (vanilla 1.21.11)', () => {
  const v = () => vanillaPack();
  it('diamond sword', () => {
    expect(models(evaluateItem(v(), 'diamond_sword', ctx()))).toEqual(['minecraft:item/diamond_sword']);
  });
  it('bow pull stages', () => {
    expect(models(evaluateItem(v(), 'bow', ctx()))).toEqual(['minecraft:item/bow']);
    expect(models(evaluateItem(v(), 'bow', ctx({}, { use: 1 })))).toEqual(['minecraft:item/bow_pulling_2']);
  });
  it('crossbow charge types', () => {
    expect(models(evaluateItem(v(), 'crossbow', ctx({ charged_projectiles: ['minecraft:arrow'] })))).toEqual(['minecraft:item/crossbow_arrow']);
    expect(models(evaluateItem(v(), 'crossbow', ctx({ charged_projectiles: ['minecraft:firework_rocket'] })))).toEqual(['minecraft:item/crossbow_firework']);
  });
  it('leather helmet trims and dye tint', () => {
    const r = evaluateItem(v(), 'leather_helmet', ctx({ trim: { material: 'minecraft:quartz', pattern: 'minecraft:sentry' } }));
    expect(models(r)).toEqual(['minecraft:item/leather_helmet_quartz_trim']);
    const part = r.parts[0];
    expect(part.kind === 'model' && part.tints.some((t) => t.type === 'minecraft:dye')).toBe(true);
  });
});
```

- [ ] **Step 2: Run to verify failure**

Run: `pnpm --filter @mcr/core test -- evaluator`
Expected: FAIL — module not found.

- [ ] **Step 3: Implement properties**

`packages/core/src/properties.ts`:
```ts
import { stripNs } from './ids';
import type { EvalContext } from './evaluator';
import type { Warning } from './types';

type Node = Record<string, unknown>;
const index = (node: Node) => (typeof node.index === 'number' ? node.index : 0);

function unsupported(warnings: Warning[], kind: string, property: unknown): void {
  warnings.push({ code: 'UNSUPPORTED_PROPERTY', message: `${kind} property "${String(property)}" is not supported; using its default` });
}

export function conditionProperty(node: Node, ctx: EvalContext, warnings: Warning[]): boolean {
  const c = ctx.components;
  switch (stripNs(String(node.property))) {
    case 'using_item':
      return ctx.use > 0;
    case 'damaged':
      return (c.damage ?? 0) > 0;
    case 'broken':
      return c.max_damage !== undefined && (c.damage ?? 0) >= c.max_damage - 1;
    case 'has_component':
      return typeof node.component === 'string' && stripNs(node.component) in c;
    case 'custom_model_data':
      return c.custom_model_data?.flags[index(node)] ?? false;
    case 'selected':
    case 'carried':
    case 'extended_view':
    case 'keybind_down':
    case 'fishing_rod/cast':
    case 'bundle/has_selected_item':
    case 'view_entity':
    case 'component':
      return false;
    default:
      unsupported(warnings, 'condition', node.property);
      return false;
  }
}

export function selectProperty(node: Node, ctx: EvalContext, warnings: Warning[]): string | undefined {
  const c = ctx.components;
  switch (stripNs(String(node.property))) {
    case 'display_context':
      return ctx.display;
    case 'main_hand':
      return 'right';
    case 'charge_type': {
      const projectiles = c.charged_projectiles ?? [];
      if (projectiles.length === 0) return 'none';
      return projectiles.includes('minecraft:firework_rocket') ? 'rocket' : 'arrow';
    }
    case 'trim_material':
      return c.trim?.material;
    case 'custom_model_data':
      return c.custom_model_data?.strings[index(node)];
    case 'local_time':
    case 'context_dimension':
    case 'context_entity_type':
    case 'block_state':
    case 'component':
      return undefined;
    default:
      unsupported(warnings, 'select', node.property);
      return undefined;
  }
}

/** Full bow draw = 20 ticks, so `use` (0–1) maps to 0–20 ticks of use_duration. */
export function rangeProperty(node: Node, ctx: EvalContext, warnings: Warning[]): number {
  const c = ctx.components;
  switch (stripNs(String(node.property))) {
    case 'damage': {
      const damage = c.damage ?? 0;
      if (node.normalize === false) return damage;
      return c.max_damage ? Math.min(1, Math.max(0, damage / c.max_damage)) : 0;
    }
    case 'use_duration':
      return ctx.use * 20;
    case 'crossbow/pull':
      return ctx.use;
    case 'custom_model_data':
      return c.custom_model_data?.floats[index(node)] ?? 0;
    case 'count':
      return node.normalize === false ? 1 : 1 / 64;
    case 'time':
    case 'compass':
    case 'cooldown':
    case 'bundle/fullness':
    case 'use_cycle':
      return 0;
    default:
      unsupported(warnings, 'range_dispatch', node.property);
      return 0;
  }
}
```

- [ ] **Step 4: Implement the evaluator**

`packages/core/src/evaluator.ts`:
```ts
import { readJson, type Pack } from './pack';
import { assetPath, ITEM_ID_RE, stripNs, withNs } from './ids';
import { RenderError } from './errors';
import { conditionProperty, rangeProperty, selectProperty } from './properties';
import type { Components } from './components';
import type { DisplayContext, Warning } from './types';

export interface EvalContext { components: Components; display: DisplayContext; use: number }
export interface TintSource { type: string; [key: string]: unknown }
export type ResolvedPart =
  | { kind: 'model'; model: string; tints: TintSource[] }
  | { kind: 'placeholder'; reason: 'special' | 'missing' };

type Node = Record<string, unknown>;
const MAX_NESTING = 64;
const isNode = (v: unknown): v is Node => typeof v === 'object' && v !== null && !Array.isArray(v);
const toArray = (v: unknown): unknown[] => (Array.isArray(v) ? v : [v]);

function sameValue(when: unknown, value: string): boolean {
  if (typeof when !== 'string') return false;
  return when === value || (value.includes(':') && withNs(when) === value);
}

export function evaluateItem(pack: Pack, itemId: string, ctx: EvalContext): { parts: ResolvedPart[]; warnings: Warning[] } {
  const id = ctx.components.item_model ?? withNs(itemId);
  if (!ITEM_ID_RE.test(id) || id.includes('..')) throw new RenderError('UNKNOWN_ITEM', `invalid item id "${itemId}"`);
  const def = readJson(pack, assetPath(id, 'items', '.json'));
  if (!isNode(def) || def.model === undefined) throw new RenderError('UNKNOWN_ITEM', `no item definition for ${id} in pack ${pack.id}`);
  const parts: ResolvedPart[] = [];
  const warnings: Warning[] = [];
  evalNode(def.model, ctx, parts, warnings, 0);
  return { parts, warnings };
}

function evalNode(node: unknown, ctx: EvalContext, parts: ResolvedPart[], warnings: Warning[], depth: number): void {
  if (depth > MAX_NESTING) throw new RenderError('INTERNAL', `item model nested deeper than ${MAX_NESTING}`);
  const next = (n: unknown) => evalNode(n, ctx, parts, warnings, depth + 1);
  if (!isNode(node)) {
    parts.push({ kind: 'placeholder', reason: 'missing' });
    warnings.push({ code: 'MISSING_MODEL', message: 'item model branch has no model (missing fallback)' });
    return;
  }
  switch (stripNs(String(node.type))) {
    case 'model':
      parts.push({ kind: 'model', model: withNs(String(node.model)), tints: Array.isArray(node.tints) ? (node.tints as TintSource[]) : [] });
      return;
    case 'composite':
      for (const child of toArray(node.models ?? [])) next(child);
      return;
    case 'condition':
      next(conditionProperty(node, ctx, warnings) ? node.on_true : node.on_false);
      return;
    case 'select': {
      const value = selectProperty(node, ctx, warnings);
      const cases = Array.isArray(node.cases) ? (node.cases as Node[]) : [];
      const match = value === undefined ? undefined : cases.find((c) => toArray(c.when).some((w) => sameValue(w, value)));
      next(match ? match.model : node.fallback);
      return;
    }
    case 'range_dispatch': {
      const scale = typeof node.scale === 'number' ? node.scale : 1;
      const value = rangeProperty(node, ctx, warnings) * scale;
      const entries = (Array.isArray(node.entries) ? (node.entries as Node[]) : [])
        .filter((e) => typeof e.threshold === 'number')
        .sort((a, b) => (a.threshold as number) - (b.threshold as number));
      let chosen: unknown;
      for (const e of entries) if (value >= (e.threshold as number)) chosen = e.model;
      next(chosen ?? node.fallback);
      return;
    }
    case 'empty':
    case 'bundle/selected_item':
      return;
    case 'special': {
      const special = isNode(node.model) ? String(node.model.type) : 'unknown';
      parts.push({ kind: 'placeholder', reason: 'special' });
      warnings.push({ code: 'UNSUPPORTED_SPECIAL', message: `special model "${special}" is not supported yet` });
      return;
    }
    default:
      parts.push({ kind: 'placeholder', reason: 'missing' });
      warnings.push({ code: 'MISSING_MODEL', message: `unknown item model type "${String(node.type)}"` });
  }
}
```

Append to `packages/core/src/index.ts`:
```ts
export * from './evaluator';
```

- [ ] **Step 5: Run tests**

Run: `pnpm --filter @mcr/core test && pnpm --filter @mcr/core typecheck`
Expected: PASS. If a vanilla assertion fails, open the item's JSON under `.cache/vanilla-1.21.11/assets/minecraft/items/` and fix the **evaluator** (not the test) unless the vanilla model name genuinely differs — in that case update the expected name and note it in the commit message.

- [ ] **Step 6: Commit**

```bash
git add packages/core
git commit -m "feat(core): 1.21.11 item definition evaluator"
```

---

### Task 9: Tint sources

**Files:**
- Create: `packages/core/src/tints.ts`
- Modify: `packages/core/src/index.ts`
- Test: `packages/core/test/tints.test.ts`

**Interfaces:**
- Consumes: `TintSource`, `EvalContext`, `parseColor`, `loadTexture`, `WHITE`, `stripNs`
- Produces: `resolveTint(src: TintSource, ctx: EvalContext, pack: Pack): number` (0xRRGGBB)

- [ ] **Step 1: Write the failing tests**

`packages/core/test/tints.test.ts`:
```ts
import { describe, it, expect } from 'vitest';
import { resolveTint } from '../src/tints';
import type { EvalContext } from '../src/evaluator';
import type { Components } from '../src/components';
import { fixturePack, makePng } from './helpers';

const ctx = (components: Components = {}): EvalContext => ({ components, display: 'gui', use: 0 });
const empty = fixturePack({});

describe('resolveTint', () => {
  it('constant', () => {
    expect(resolveTint({ type: 'minecraft:constant', value: -16777216 + 0x00ff00 }, ctx(), empty)).toBe(0x00ff00);
  });

  it('dye uses dyed_color or default', () => {
    expect(resolveTint({ type: 'minecraft:dye', default: -6265536 }, ctx(), empty)).toBe(0xa06540);
    expect(resolveTint({ type: 'minecraft:dye', default: -6265536 }, ctx({ dyed_color: 0xff0000 }), empty)).toBe(0xff0000);
  });

  it('potion uses custom_color or default', () => {
    expect(resolveTint({ type: 'potion', default: 0x123456 }, ctx({ potion_contents: { custom_color: 0xabcdef } }), empty)).toBe(0xabcdef);
    expect(resolveTint({ type: 'potion', default: 0x123456 }, ctx({ potion_contents: { potion: 'minecraft:healing' } }), empty)).toBe(0x123456);
  });

  it('custom_model_data colours by index', () => {
    const c = ctx({ custom_model_data: { floats: [], flags: [], strings: [], colors: [0x111111, 0x222222] } });
    expect(resolveTint({ type: 'custom_model_data', index: 1, default: 0 }, c, empty)).toBe(0x222222);
    expect(resolveTint({ type: 'custom_model_data', index: 5, default: 0x333333 }, c, empty)).toBe(0x333333);
  });

  it('grass samples the colormap', () => {
    const pack = fixturePack({
      'assets/minecraft/textures/colormap/grass.png': makePng(256, 256, (x, y) => [x, y, 7, 255]),
    });
    // temperature 0.5, downfall 1.0 → x = 0.5*255 = 127, y = (1 - 0.5)*255 = 127
    expect(resolveTint({ type: 'minecraft:grass', temperature: 0.5, downfall: 1 }, ctx(), pack)).toBe((127 << 16) | (127 << 8) | 7);
  });

  it('unsupported sources fall back to default, or white', () => {
    expect(resolveTint({ type: 'minecraft:firework', default: 0x8a8a8a }, ctx(), empty)).toBe(0x8a8a8a);
    expect(resolveTint({ type: 'minecraft:team' }, ctx(), empty)).toBe(0xffffff);
  });
});
```

- [ ] **Step 2: Run to verify failure**

Run: `pnpm --filter @mcr/core test -- tints`
Expected: FAIL — module not found.

- [ ] **Step 3: Implement**

`packages/core/src/tints.ts`:
```ts
import type { Pack } from './pack';
import type { EvalContext, TintSource } from './evaluator';
import { parseColor } from './colors';
import { stripNs } from './ids';
import { loadTexture } from './textures';
import { WHITE } from './geometry';

const clamp01 = (n: number) => Math.min(1, Math.max(0, n));
const num = (v: unknown, fallback: number) => (typeof v === 'number' && Number.isFinite(v) ? v : fallback);

export function resolveTint(src: TintSource, ctx: EvalContext, pack: Pack): number {
  const c = ctx.components;
  const fallback = parseColor(src.default) ?? WHITE;
  switch (stripNs(String(src.type))) {
    case 'constant':
      return parseColor(src.value) ?? WHITE;
    case 'dye':
      return c.dyed_color ?? fallback;
    case 'potion':
      return c.potion_contents?.custom_color ?? fallback;
    case 'custom_model_data':
      return c.custom_model_data?.colors[num(src.index, 0)] ?? fallback;
    case 'grass':
      return grassColor(pack, num(src.temperature, 0.5), num(src.downfall, 1));
    default:
      return fallback; // firework, map_color, team: defaults in v1
  }
}

function grassColor(pack: Pack, temperature: number, downfall: number): number {
  const { image, missing } = loadTexture(pack, 'minecraft:colormap/grass');
  if (missing) return 0x91bd59;
  const t = clamp01(temperature);
  const d = clamp01(downfall) * t;
  const x = Math.floor((1 - t) * (image.width - 1));
  const y = Math.floor((1 - d) * (image.height - 1));
  const i = (y * image.width + x) * 4;
  return (image.data[i] << 16) | (image.data[i + 1] << 8) | image.data[i + 2];
}
```

Append to `packages/core/src/index.ts`:
```ts
export * from './tints';
```

- [ ] **Step 4: Run tests**

Run: `pnpm --filter @mcr/core test && pnpm --filter @mcr/core typecheck`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add packages/core
git commit -m "feat(core): tint sources incl. dye, potion, custom_model_data, grass colormap"
```

---

### Task 10: renderItem → ItemMesh, wire types, vanilla sweep

**Files:**
- Create: `packages/core/src/render.ts`, `packages/core/src/wire.ts`
- Modify: `packages/core/src/index.ts`
- Test: `packages/core/test/render.test.ts`

**Interfaces:**
- Consumes: everything above
- Produces:
  - `interface ItemMesh { item: string; quads: MeshQuad[]; atlas: { png: Uint8Array; width: number; height: number }; glint: boolean; glintTexture?: Uint8Array; display: Partial<Record<DisplayContext, Transform>>; guiLight: 'front'|'side'; resolvedModels: string[]; warnings: Warning[] }`
  - `interface RenderOptions { components?: Components; display?: DisplayContext; use?: number }`
  - `renderItem(pack, itemId, options?): ItemMesh`
  - `@mcr/core/wire`: `interface ItemMeshJson` (same as `ItemMesh` but `atlas.png` and `glintTexture` are base64 strings), `interface ApiError { code: ErrorCode; message: string }`

- [ ] **Step 1: Write the failing tests**

`packages/core/test/render.test.ts`:
```ts
import { describe, it, expect } from 'vitest';
import { renderItem } from '../src/render';
import { decodePng } from '../src/textures';
import { fixturePack, makePng } from './helpers';
import { hasVanilla, vanillaPack } from './vanilla';

const A = 'assets/minecraft/';
const pack = fixturePack({
  [`${A}items/stick.json`]: { model: { type: 'minecraft:model', model: 'item/stick' } },
  [`${A}items/tinted.json`]: { model: { type: 'minecraft:model', model: 'item/stick', tints: [{ type: 'minecraft:dye', default: 0x00ff00 }] } },
  [`${A}items/block.json`]: { model: { type: 'minecraft:model', model: 'block/box' } },
  [`${A}items/head.json`]: { model: { type: 'minecraft:special', base: 'item/x', model: { type: 'minecraft:head' } } },
  [`${A}items/ghost.json`]: { model: { type: 'minecraft:model', model: 'item/ghost' } },
  [`${A}models/item/generated.json`]: { parent: 'builtin/generated', gui_light: 'front' },
  [`${A}models/item/stick.json`]: { parent: 'item/generated', textures: { layer0: 'item/stick' }, display: { gui: { scale: [2, 2, 2] } } },
  [`${A}models/block/box.json`]: { textures: { all: 'block/box' }, elements: [{ from: [0, 0, 0], to: [16, 16, 16], faces: { north: { texture: '#all' }, up: { texture: '#all', tintindex: 0 } } }] },
  [`${A}textures/item/stick.png`]: makePng(2, 2, (x, y) => (x === y ? [200, 100, 0, 255] : [0, 0, 0, 0])),
  [`${A}textures/misc/enchanted_glint_item.png`]: makePng(4, 4, () => [128, 0, 255, 255]),
});

describe('renderItem', () => {
  it('renders a generated item into atlas-space quads', () => {
    const mesh = renderItem(pack, 'stick');
    expect(mesh.item).toBe('minecraft:stick');
    expect(mesh.resolvedModels).toEqual(['minecraft:item/stick']);
    expect(mesh.guiLight).toBe('front');
    expect(mesh.display.gui!.scale).toEqual([2, 2, 2]);
    expect(mesh.quads.length).toBe(2 + 8); // 2 diagonal pixels, each with 4 exposed edges
    for (const q of mesh.quads) {
      expect(q.positions).toHaveLength(12);
      expect(q.uvs).toHaveLength(8);
      expect(q.uvs.every((u) => u >= 0 && u <= 1)).toBe(true);
    }
    expect(decodePng(mesh.atlas.png).width).toBe(mesh.atlas.width);
    expect(mesh.warnings).toEqual([]);
    expect(mesh.glint).toBe(false);
    expect(mesh.glintTexture).toBeDefined();
  });

  it('applies tints per layer', () => {
    expect(new Set(renderItem(pack, 'tinted').quads.map((q) => q.tint))).toEqual(new Set([0x00ff00]));
    expect(new Set(renderItem(pack, 'tinted', { components: { dyed_color: 0xff0000 } }).quads.map((q) => q.tint))).toEqual(new Set([0xff0000]));
  });

  it('renders element models and reports missing textures', () => {
    const mesh = renderItem(pack, 'block');
    expect(mesh.quads).toHaveLength(2);
    expect(mesh.warnings).toEqual([{ code: 'MISSING_TEXTURE', message: 'missing texture minecraft:block/box' }]);
  });

  it('glint from enchantments or override', () => {
    expect(renderItem(pack, 'stick', { components: { enchantments: { 'minecraft:sharpness': 1 } } }).glint).toBe(true);
    expect(renderItem(pack, 'stick', { components: { enchantments: { 'minecraft:sharpness': 1 }, enchantment_glint_override: false } }).glint).toBe(false);
    expect(renderItem(pack, 'stick', { components: { enchantment_glint_override: true } }).glint).toBe(true);
  });

  it('special and missing models render a placeholder cube with a warning', () => {
    const head = renderItem(pack, 'head');
    expect(head.quads).toHaveLength(6);
    expect(head.warnings.map((w) => w.code)).toEqual(['UNSUPPORTED_SPECIAL']);
    const ghost = renderItem(pack, 'ghost');
    expect(ghost.quads).toHaveLength(6);
    expect(ghost.warnings.map((w) => w.code)).toEqual(['MISSING_MODEL']);
  });
});

describe.skipIf(!hasVanilla)('renderItem vanilla sweep', () => {
  it('every 1.21.11 item resolves; every non-special item has geometry', { timeout: 120_000 }, () => {
    const v = vanillaPack();
    const ids = v.list('assets/minecraft/items/').map((p) => `minecraft:${p.slice('assets/minecraft/items/'.length, -'.json'.length)}`);
    expect(ids.length).toBeGreaterThan(1000);
    const empty: string[] = [];
    for (const id of ids) {
      const mesh = renderItem(v, id);
      const special = mesh.warnings.some((w) => w.code === 'UNSUPPORTED_SPECIAL');
      if (!special && mesh.quads.length === 0) empty.push(id);
    }
    expect(empty.filter((id) => id !== 'minecraft:air')).toEqual([]);
  });
});
```

- [ ] **Step 2: Run to verify failure**

Run: `pnpm --filter @mcr/core test -- render`
Expected: FAIL — module not found.

- [ ] **Step 3: Implement**

`packages/core/src/render.ts`:
```ts
import type { Pack } from './pack';
import type { Components } from './components';
import type { DisplayContext, MeshQuad, ResolvedModel, Transform, Warning } from './types';
import { evaluateItem, type EvalContext } from './evaluator';
import { ModelResolver } from './resolver';
import { resolveTint } from './tints';
import { elementQuads, modelQuads, WHITE, type Quad } from './geometry';
import { generatedQuads, type GeneratedLayer } from './generated';
import { loadTexture, MISSING_TEXTURE, type RGBAImage } from './textures';
import { buildAtlas } from './atlas';
import { assetPath, withNs } from './ids';

export interface ItemMesh {
  item: string;
  quads: MeshQuad[];
  atlas: { png: Uint8Array; width: number; height: number };
  glint: boolean;
  glintTexture?: Uint8Array;
  display: Partial<Record<DisplayContext, Transform>>;
  guiLight: 'front' | 'side';
  resolvedModels: string[];
  warnings: Warning[];
}

export interface RenderOptions { components?: Components; display?: DisplayContext; use?: number }

const PLACEHOLDER_FACES = Object.fromEntries(['down', 'up', 'north', 'south', 'west', 'east'].map((f) => [f, { texture: MISSING_TEXTURE }]));

function placeholderQuads(): Quad[] {
  return elementQuads({ from: [4, 4, 4], to: [12, 12, 12], faces: PLACEHOLDER_FACES }, []);
}

export function renderItem(pack: Pack, itemId: string, options: RenderOptions = {}): ItemMesh {
  const ctx: EvalContext = {
    components: options.components ?? {},
    display: options.display ?? 'gui',
    use: Math.min(1, Math.max(0, options.use ?? 0)),
  };
  const { parts, warnings } = evaluateItem(pack, itemId, ctx);
  const resolver = new ModelResolver(pack);
  const images = new Map<string, RGBAImage>();
  const image = (id: string): RGBAImage => {
    let img = images.get(id);
    if (!img) {
      const loaded = loadTexture(pack, id);
      if (loaded.missing) warnings.push({ code: 'MISSING_TEXTURE', message: `missing texture ${id}` });
      img = loaded.image;
      images.set(id, img);
    }
    return img;
  };

  const quads: Quad[] = [];
  const resolvedModels: string[] = [];
  let first: ResolvedModel | undefined;

  for (const part of parts) {
    const model = part.kind === 'model' ? resolver.resolve(part.model) : undefined;
    if (part.kind === 'model' && !model) warnings.push({ code: 'MISSING_MODEL', message: `missing model ${part.model}` });
    if (!model) {
      image(MISSING_TEXTURE);
      quads.push(...placeholderQuads());
      continue;
    }
    first ??= model;
    resolvedModels.push(model.id);
    const tints = part.kind === 'model' ? part.tints.map((t) => resolveTint(t, ctx, pack)) : [];
    if (model.generated) {
      const layers: GeneratedLayer[] = [];
      for (let i = 0; model.textures[`layer${i}`]; i++) {
        const texture = model.textures[`layer${i}`];
        layers.push({ texture, image: image(texture), tint: tints[i] ?? WHITE });
      }
      quads.push(...generatedQuads(layers));
    } else {
      for (const q of modelQuads(model, tints)) {
        image(q.texture);
        quads.push(q);
      }
    }
  }

  const atlas = buildAtlas(images);
  const meshQuads: MeshQuad[] = quads.map((q) => {
    const r = atlas.rects.get(q.texture)!;
    return {
      positions: q.positions.flat(),
      uvs: q.uvs.flatMap(([u, v]) => [r.u0 + u * (r.u1 - r.u0), r.v0 + v * (r.v1 - r.v0)]),
      normal: q.normal,
      tint: q.tint,
      shade: q.shade,
    };
  });

  const c = ctx.components;
  return {
    item: c.item_model ?? withNs(itemId),
    quads: meshQuads,
    atlas: { png: atlas.png, width: atlas.width, height: atlas.height },
    glint: c.enchantment_glint_override ?? Object.keys(c.enchantments ?? {}).length > 0,
    glintTexture: pack.read(assetPath('minecraft:misc/enchanted_glint_item', 'textures', '.png')),
    display: first?.display ?? {},
    guiLight: first?.guiLight ?? 'side',
    resolvedModels,
    warnings,
  };
}
```

`packages/core/src/wire.ts` (type-only; safe for the browser):
```ts
import type { DisplayContext, ErrorCode, MeshQuad, Transform, Warning } from './types';

export type { DisplayContext, ErrorCode, MeshQuad, Transform, Warning } from './types';

/** JSON body of GET /api/item/:id/mesh. Binary fields are base64 PNGs. */
export interface ItemMeshJson {
  item: string;
  quads: MeshQuad[];
  atlas: { png: string; width: number; height: number };
  glint: boolean;
  glintTexture?: string;
  display: Partial<Record<DisplayContext, Transform>>;
  guiLight: 'front' | 'side';
  resolvedModels: string[];
  warnings: Warning[];
}

export interface ApiError { code: ErrorCode; message: string }
```

Append to `packages/core/src/index.ts`:
```ts
export * from './render';
```

- [ ] **Step 4: Run tests**

Run: `pnpm --filter @mcr/core test && pnpm --filter @mcr/core typecheck`
Expected: PASS including the vanilla sweep. If the sweep lists items with no geometry, inspect each item's JSON: fix the evaluator/resolver for real bugs; only extend the `air` allow-list for items whose vanilla definition is genuinely `minecraft:empty`.

- [ ] **Step 5: Commit**

```bash
git add packages/core
git commit -m "feat(core): renderItem produces ItemMesh; vanilla sweep test"
```

---

### Task 11: Server

**Files:**
- Create: `packages/server/package.json`, `packages/server/tsconfig.json`
- Create: `packages/server/src/config.ts`, `src/registry.ts`, `src/wire.ts`, `src/app.ts`, `src/main.ts`
- Create: `packs/packs.json` (empty registry example), `packs/README.md`
- Test: `packages/server/test/fixture.ts`, `packages/server/test/app.test.ts`

**Interfaces:**
- Consumes: `@mcr/core` (`renderItem`, `parseComponents`, `canonicalKey`, `withNs`, `LayeredPack`, `RenderError`, `DISPLAY_CONTEXTS`, `Pack`), `@mcr/core/node` (`loadPackFromPath`), `@mcr/core/wire` (`ItemMeshJson`)
- Produces:
  - `GET /api/item/:id/mesh?components&pack&display&use` → `ItemMeshJson` | `ApiError`
  - `GET /api/items?pack` → `{ pack: string; items: string[] }`
  - `GET /api` → docs page; `GET /embed/` → viewer (when `viewerDir` given)
  - `class PackRegistry(base: Pack) { add(pack, parentId?): void; get(id): Pack; ids(): string[] }`
  - `buildApp({ registry, viewerDir?, cacheSize? }): FastifyInstance`
  - `loadConfig(env?): { port: number; vanillaDir: string; viewerDir: string; packsFile: string; packs: PackConfig[] }`

- [ ] **Step 1: Package setup**

`packages/server/package.json`:
```json
{
  "name": "@mcr/server",
  "private": true,
  "type": "module",
  "scripts": {
    "start": "tsx src/main.ts",
    "dev": "tsx watch src/main.ts",
    "test": "vitest run",
    "typecheck": "tsc -p ."
  },
  "dependencies": {
    "@fastify/static": "^8.0.0",
    "@mcr/core": "workspace:*",
    "fastify": "^5.2.0",
    "lru-cache": "^11.0.0",
    "tsx": "^4.19.0"
  },
  "devDependencies": { "@types/node": "^22.10.0", "pngjs": "^7.0.0", "@types/pngjs": "^6.0.5", "typescript": "^5.7.0", "vitest": "^3.0.0" }
}
```

`packages/server/tsconfig.json`:
```json
{ "extends": "../../tsconfig.base.json", "include": ["src", "test"] }
```

`packs/packs.json`:
```json
{ "packs": [] }
```

`packs/README.md`:
```markdown
# Resource packs

Put resource packs (folders or `.zip`) here and register them in `packs.json`:

    { "packs": [ { "id": "myserver", "path": "myserver.zip", "parent": "vanilla" } ] }

- `path` is relative to this folder.
- `parent` defaults to `vanilla`; a parent must be listed before packs that use it.
- Embeds select a pack with `?pack=myserver`.
```

Run: `pnpm install`
Expected: workspace link for `@mcr/core` created.

- [ ] **Step 2: Write the failing tests**

`packages/server/test/fixture.ts`:
```ts
import pngjs from 'pngjs';
import { MemoryPack } from '@mcr/core';

const { PNG } = pngjs;
const enc = new TextEncoder();

function png(): Uint8Array {
  const p = new PNG({ width: 2, height: 2 });
  p.data.fill(255);
  return new Uint8Array(PNG.sync.write(p));
}

export function fixturePack(id = 'vanilla', textureName = 'stick'): MemoryPack {
  const files = new Map<string, Uint8Array>([
    ['assets/minecraft/items/stick.json', enc.encode(JSON.stringify({ model: { type: 'minecraft:model', model: 'minecraft:item/stick' } }))],
    ['assets/minecraft/models/item/generated.json', enc.encode(JSON.stringify({ parent: 'builtin/generated' }))],
    ['assets/minecraft/models/item/stick.json', enc.encode(JSON.stringify({ parent: 'minecraft:item/generated', textures: { layer0: `minecraft:item/${textureName}` } }))],
    [`assets/minecraft/textures/item/${textureName}.png`, png()],
  ]);
  return new MemoryPack(id, files, `${id}-hash`);
}
```

`packages/server/test/app.test.ts`:
```ts
import { describe, it, expect } from 'vitest';
import { buildApp } from '../src/app';
import { PackRegistry } from '../src/registry';
import type { ItemMeshJson, ApiError } from '@mcr/core/wire';
import { fixturePack } from './fixture';

function app() {
  const registry = new PackRegistry(fixturePack());
  registry.add(fixturePack('myserver', 'custom_stick'));
  return buildApp({ registry });
}

describe('GET /api/item/:id/mesh', () => {
  it('returns an ItemMesh with base64 atlas and cache headers', async () => {
    const res = await app().inject('/api/item/minecraft:stick/mesh');
    expect(res.statusCode).toBe(200);
    expect(res.headers['cache-control']).toBe('public, max-age=86400');
    expect(res.headers['access-control-allow-origin']).toBe('*');
    expect(res.headers.etag).toMatch(/^"[0-9a-f]{16}"$/);
    const body = res.json<ItemMeshJson>();
    expect(body.item).toBe('minecraft:stick');
    expect(body.quads.length).toBeGreaterThan(0);
    expect(Buffer.from(body.atlas.png, 'base64').subarray(1, 4).toString()).toBe('PNG');
  });

  it('answers 304 for a matching If-None-Match and caches identical requests', async () => {
    const a = app();
    const first = await a.inject('/api/item/stick/mesh?components=%7Bdamage%3A1%7D');
    const again = await a.inject('/api/item/stick/mesh?components=%7B%22damage%22%3A1%7D');
    expect(again.headers.etag).toBe(first.headers.etag); // SNBT and JSON normalize to the same key
    const cached = await a.inject({ url: '/api/item/stick/mesh?components=%7Bdamage%3A1%7D', headers: { 'if-none-match': first.headers.etag as string } });
    expect(cached.statusCode).toBe(304);
  });

  it('uses the requested pack layered over vanilla', async () => {
    const res = await app().inject('/api/item/stick/mesh?pack=myserver');
    expect(res.statusCode).toBe(200);
    expect(res.json<ItemMeshJson>().warnings).toEqual([]);
  });

  it('maps errors to status codes', async () => {
    const a = app();
    const cases: [string, number, string][] = [
      ['/api/item/nope/mesh', 404, 'UNKNOWN_ITEM'],
      ['/api/item/stick/mesh?pack=missing', 404, 'PACK_NOT_FOUND'],
      ['/api/item/stick/mesh?components=%7Bbroken', 400, 'BAD_COMPONENTS'],
    ];
    for (const [url, status, code] of cases) {
      const res = await a.inject(url);
      expect(res.statusCode, url).toBe(status);
      expect(res.json<ApiError>().code).toBe(code);
    }
  });

  it('falls back to gui for an invalid display and clamps use', async () => {
    const res = await app().inject('/api/item/stick/mesh?display=bogus&use=7');
    expect(res.statusCode).toBe(200);
  });
});

describe('GET /api/items', () => {
  it('lists item ids in a pack', async () => {
    const res = await app().inject('/api/items?pack=myserver');
    expect(res.json()).toEqual({ pack: 'myserver', items: ['minecraft:stick'] });
  });
});
```

- [ ] **Step 3: Run to verify failure**

Run: `pnpm --filter @mcr/server test`
Expected: FAIL — `../src/app` not found.

- [ ] **Step 4: Implement**

`packages/server/src/registry.ts`:
```ts
import { LayeredPack, RenderError, type Pack } from '@mcr/core';

export class PackRegistry {
  private readonly packs = new Map<string, Pack>();

  constructor(base: Pack) {
    this.packs.set(base.id, base);
  }

  /** Registers `pack` layered over `parentId` (which must already be registered). */
  add(pack: Pack, parentId = 'vanilla'): void {
    this.packs.set(pack.id, new LayeredPack(pack.id, [pack, this.get(parentId)]));
  }

  get(id: string): Pack {
    const pack = this.packs.get(id);
    if (!pack) throw new RenderError('PACK_NOT_FOUND', `unknown pack "${id}"`);
    return pack;
  }

  ids(): string[] {
    return [...this.packs.keys()];
  }
}
```

`packages/server/src/wire.ts`:
```ts
import type { ItemMesh } from '@mcr/core';
import type { ItemMeshJson } from '@mcr/core/wire';

export function toWire(mesh: ItemMesh): ItemMeshJson {
  return {
    ...mesh,
    atlas: { ...mesh.atlas, png: Buffer.from(mesh.atlas.png).toString('base64') },
    glintTexture: mesh.glintTexture ? Buffer.from(mesh.glintTexture).toString('base64') : undefined,
  };
}
```

`packages/server/src/app.ts`:
```ts
import Fastify, { type FastifyInstance } from 'fastify';
import fastifyStatic from '@fastify/static';
import { LRUCache } from 'lru-cache';
import { createHash } from 'node:crypto';
import {
  canonicalKey, DISPLAY_CONTEXTS, parseComponents, RenderError, renderItem, withNs,
  type DisplayContext, type ErrorCode,
} from '@mcr/core';
import type { PackRegistry } from './registry';
import { toWire } from './wire';

export interface AppOptions { registry: PackRegistry; viewerDir?: string; cacheSize?: number }

const STATUS: Record<ErrorCode, number> = {
  UNKNOWN_ITEM: 404, PACK_NOT_FOUND: 404, BAD_COMPONENTS: 400, UNSUPPORTED_SPECIAL: 422, INTERNAL: 500,
};
const ITEMS_JSON = /^assets\/([^/]+)\/items\/(.+)\.json$/;

export function buildApp({ registry, viewerDir, cacheSize = 500 }: AppOptions): FastifyInstance {
  const app = Fastify({ logger: process.env.NODE_ENV !== 'test' && !process.env.VITEST });
  const cache = new LRUCache<string, { etag: string; body: string }>({ max: cacheSize });

  app.setErrorHandler((err, _req, reply) => {
    if (err instanceof RenderError) return reply.status(STATUS[err.code]).send({ code: err.code, message: err.message });
    app.log.error(err);
    return reply.status(500).send({ code: 'INTERNAL', message: 'internal error' });
  });

  app.addHook('onSend', async (req, reply) => {
    if (req.url.startsWith('/api/')) reply.header('access-control-allow-origin', '*');
  });

  app.get('/api/item/:id/mesh', async (req, reply) => {
    const { id } = req.params as { id: string };
    const q = req.query as Record<string, string | undefined>;
    const pack = registry.get(q.pack ?? 'vanilla');
    const components = parseComponents(q.components);
    const display: DisplayContext = (DISPLAY_CONTEXTS as readonly string[]).includes(q.display ?? '') ? (q.display as DisplayContext) : 'gui';
    const use = Math.min(1, Math.max(0, Number(q.use) || 0));
    const key = canonicalKey({ pack: pack.id, hash: pack.hash, id: withNs(id), components, display, use });

    let entry = cache.get(key);
    if (!entry) {
      const mesh = renderItem(pack, id, { components, display, use });
      entry = { body: JSON.stringify(toWire(mesh)), etag: `"${createHash('sha1').update(key).digest('hex').slice(0, 16)}"` };
      cache.set(key, entry);
    }
    reply.header('etag', entry.etag).header('cache-control', 'public, max-age=86400');
    if (req.headers['if-none-match'] === entry.etag) return reply.status(304).send();
    return reply.type('application/json').send(entry.body);
  });

  app.get('/api/items', async (req) => {
    const q = req.query as Record<string, string | undefined>;
    const pack = registry.get(q.pack ?? 'vanilla');
    const items = pack
      .list('assets/')
      .map((p) => ITEMS_JSON.exec(p))
      .filter((m): m is RegExpExecArray => m !== null)
      .map((m) => `${m[1]}:${m[2]}`);
    return { pack: pack.id, items };
  });

  if (viewerDir) {
    app.register(fastifyStatic, { root: viewerDir, prefix: '/' });
    app.get('/api', (_req, reply) => reply.sendFile('api/index.html'));
    app.get('/', (_req, reply) => reply.redirect('/api'));
  }

  return app;
}
```

`packages/server/src/config.ts`:
```ts
import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export interface PackConfig { id: string; path: string; parent?: string }

const ROOT = fileURLToPath(new URL('../../../', import.meta.url));

export function loadConfig(env: NodeJS.ProcessEnv = process.env) {
  const packsFile = resolve(env.PACKS_CONFIG ?? resolve(ROOT, 'packs/packs.json'));
  const packs: PackConfig[] = existsSync(packsFile)
    ? (JSON.parse(readFileSync(packsFile, 'utf8')).packs as PackConfig[]).map((p) => ({ ...p, path: resolve(dirname(packsFile), p.path) }))
    : [];
  return {
    port: Number(env.PORT ?? 3000),
    vanillaDir: resolve(env.VANILLA_DIR ?? resolve(ROOT, '.cache/vanilla-1.21.11')),
    viewerDir: resolve(env.VIEWER_DIR ?? resolve(ROOT, 'packages/viewer/dist')),
    packsFile,
    packs,
  };
}
```

`packages/server/src/main.ts`:
```ts
import { existsSync } from 'node:fs';
import { loadPackFromPath } from '@mcr/core/node';
import { loadConfig } from './config';
import { PackRegistry } from './registry';
import { buildApp } from './app';

const config = loadConfig();
if (!existsSync(config.vanillaDir)) {
  console.error(`vanilla assets not found at ${config.vanillaDir} — run \`pnpm fetch-vanilla\` first`);
  process.exit(1);
}
const registry = new PackRegistry(loadPackFromPath('vanilla', config.vanillaDir));
for (const p of config.packs) registry.add(loadPackFromPath(p.id, p.path), p.parent ?? 'vanilla');

const app = buildApp({ registry, viewerDir: existsSync(config.viewerDir) ? config.viewerDir : undefined });
await app.listen({ port: config.port, host: '0.0.0.0' });
console.log(`packs: ${registry.ids().join(', ')}`);
```

- [ ] **Step 5: Run tests**

Run: `pnpm --filter @mcr/server test && pnpm --filter @mcr/server typecheck`
Expected: PASS.

- [ ] **Step 6: Manual check against vanilla**

Run: `pnpm start` (in another terminal), then `curl -s localhost:3000/api/item/diamond_sword/mesh | head -c 200`
Expected: JSON beginning `{"item":"minecraft:diamond_sword","quads":[…`. Stop the server.

- [ ] **Step 7: Commit**

```bash
git add packages/server packs pnpm-lock.yaml
git commit -m "feat(server): mesh and items endpoints, pack registry, caching"
```

---

### Task 12: Viewer scene (three.js)

**Files:**
- Create: `packages/viewer/package.json`, `packages/viewer/tsconfig.json`, `packages/viewer/vite.config.ts`
- Create: `packages/viewer/src/scene/item-object.ts`, `src/scene/display.ts`, `src/scene/glint.ts`, `src/scene/view.ts`
- Test: `packages/viewer/test/item-object.test.ts`

**Interfaces:**
- Consumes: `ItemMeshJson`, `MeshQuad`, `Transform`, `DisplayContext` from `@mcr/core/wire` (type-only)
- Produces:
  - `quadsToGeometry(quads: MeshQuad[]): THREE.BufferGeometry` (model units → three units: `/16 - 0.5`; vertex colours = linearized tint)
  - `buildItemObject(mesh: ItemMeshJson, atlas: THREE.Texture): THREE.Group` (children named `shaded` / `flat`)
  - `applyDisplay(target: THREE.Object3D, t?: Transform): void`
  - `createGlint(geometry, texture): { mesh: THREE.Mesh; update(seconds: number): void }`
  - `class ItemView(canvas, opts: ViewOptions) { show(mesh, display, glint): Promise<void>; setOptions(opts: Partial<ViewOptions>): void; resetView(): void; screenshot(size?: number): string; dispose(): void }`
  - `interface ViewOptions { bg: string /* 'transparent' | '#rrggbb' */; lighting: 'item' | 'studio'; autoRotate: number }`

- [ ] **Step 1: Package setup**

`packages/viewer/package.json`:
```json
{
  "name": "@mcr/viewer",
  "private": true,
  "type": "module",
  "scripts": {
    "dev": "vite",
    "build": "vite build",
    "test": "vitest run",
    "typecheck": "tsc -p ."
  },
  "dependencies": { "three": "^0.170.0" },
  "devDependencies": {
    "@mcr/core": "workspace:*",
    "@types/three": "^0.170.0",
    "typescript": "^5.7.0",
    "vite": "^6.0.0",
    "vitest": "^3.0.0"
  }
}
```

`packages/viewer/tsconfig.json`:
```json
{ "extends": "../../tsconfig.base.json", "compilerOptions": { "types": ["vite/client"] }, "include": ["src", "test", "vite.config.ts"] }
```

`packages/viewer/vite.config.ts`:
```ts
import { defineConfig } from 'vite';
import { fileURLToPath } from 'node:url';

const page = (p: string) => fileURLToPath(new URL(p, import.meta.url));

export default defineConfig({
  build: {
    outDir: 'dist',
    rollupOptions: { input: { embed: page('./embed/index.html'), api: page('./api/index.html') } },
  },
  server: { proxy: { '/api/item': 'http://localhost:3000', '/api/items': 'http://localhost:3000' } },
});
```

Run: `pnpm install`

- [ ] **Step 2: Write the failing test**

`packages/viewer/test/item-object.test.ts`:
```ts
import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import { buildItemObject, quadsToGeometry } from '../src/scene/item-object';
import { applyDisplay } from '../src/scene/display';
import type { ItemMeshJson, MeshQuad } from '@mcr/core/wire';

const quad = (shade: boolean, tint = 0xffffff): MeshQuad => ({
  positions: [0, 16, 16, 16, 16, 16, 16, 0, 16, 0, 0, 16],
  uvs: [0, 0, 1, 0, 1, 1, 0, 1],
  normal: [0, 0, 1],
  tint,
  shade,
});

describe('quadsToGeometry', () => {
  it('builds 4 vertices and 2 CCW triangles per quad in centred units', () => {
    const g = quadsToGeometry([quad(true, 0xff0000)]);
    expect(g.getAttribute('position').count).toBe(4);
    expect(Array.from(g.getIndex()!.array)).toEqual([0, 3, 2, 0, 2, 1]);
    expect(Array.from(g.getAttribute('position').array.slice(0, 3))).toEqual([-0.5, 0.5, 0.5]);
    const color = Array.from(g.getAttribute('color').array.slice(0, 3));
    expect(color).toEqual([1, 0, 0]);
  });

  it('CCW winding faces the quad normal', () => {
    const g = quadsToGeometry([quad(true)]);
    const p = g.getAttribute('position');
    const v = (i: number) => new THREE.Vector3().fromBufferAttribute(p, i);
    const n = new THREE.Vector3().crossVectors(v(3).sub(v(0)), v(2).sub(v(0))).normalize();
    expect(n.z).toBeCloseTo(1);
  });
});

describe('buildItemObject', () => {
  it('splits shaded and flat quads into two meshes', () => {
    const mesh = { quads: [quad(true), quad(false), quad(false)] } as ItemMeshJson;
    const group = buildItemObject(mesh, new THREE.Texture());
    expect(group.children.map((c) => c.name).sort()).toEqual(['flat', 'shaded']);
  });
});

describe('applyDisplay', () => {
  it('applies translation/16, XYZ degrees and scale', () => {
    const o = new THREE.Object3D();
    applyDisplay(o, { translation: [16, 0, 0], rotation: [0, 90, 0], scale: [2, 2, 2] });
    expect(o.position.x).toBe(1);
    expect(o.rotation.y).toBeCloseTo(Math.PI / 2);
    expect(o.rotation.order).toBe('XYZ');
    expect(o.scale.x).toBe(2);
    applyDisplay(o, undefined);
    expect(o.scale.x).toBe(1);
  });
});
```

- [ ] **Step 3: Run to verify failure**

Run: `pnpm --filter @mcr/viewer test`
Expected: FAIL — modules not found.

- [ ] **Step 4: Implement scene modules**

`packages/viewer/src/scene/item-object.ts`:
```ts
import * as THREE from 'three';
import type { ItemMeshJson, MeshQuad } from '@mcr/core/wire';

export function quadsToGeometry(quads: MeshQuad[]): THREE.BufferGeometry {
  const positions = new Float32Array(quads.length * 12);
  const normals = new Float32Array(quads.length * 12);
  const colors = new Float32Array(quads.length * 12);
  const uvs = new Float32Array(quads.length * 8);
  const index: number[] = [];
  const color = new THREE.Color();
  quads.forEach((q, i) => {
    color.setHex(q.tint, THREE.SRGBColorSpace);
    for (let v = 0; v < 4; v++) {
      const o = (i * 4 + v) * 3;
      positions.set([q.positions[v * 3] / 16 - 0.5, q.positions[v * 3 + 1] / 16 - 0.5, q.positions[v * 3 + 2] / 16 - 0.5], o);
      normals.set(q.normal, o);
      colors.set([color.r, color.g, color.b], o);
      uvs.set([q.uvs[v * 2], q.uvs[v * 2 + 1]], (i * 4 + v) * 2);
    }
    const b = i * 4;
    index.push(b, b + 3, b + 2, b, b + 2, b + 1); // corners are TL,TR,BR,BL clockwise → CCW triangles
  });
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  g.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  g.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  g.setIndex(index);
  return g;
}

export function buildItemObject(mesh: ItemMeshJson, atlas: THREE.Texture): THREE.Group {
  const group = new THREE.Group();
  for (const shade of [true, false]) {
    const quads = mesh.quads.filter((q) => q.shade === shade);
    if (quads.length === 0) continue;
    const params = { map: atlas, vertexColors: true, alphaTest: 0.1 };
    const material = shade ? new THREE.MeshLambertMaterial(params) : new THREE.MeshBasicMaterial(params);
    const m = new THREE.Mesh(quadsToGeometry(quads), material);
    m.name = shade ? 'shaded' : 'flat';
    group.add(m);
  }
  return group;
}
```

`packages/viewer/src/scene/display.ts`:
```ts
import * as THREE from 'three';
import type { Transform } from '@mcr/core/wire';

const IDENTITY: Transform = { rotation: [0, 0, 0], translation: [0, 0, 0], scale: [1, 1, 1] };
const rad = THREE.MathUtils.degToRad;

/** Minecraft applies translate → rotate (XYZ) → scale, which is three.js's compose order. */
export function applyDisplay(target: THREE.Object3D, t: Transform | undefined): void {
  const { translation, rotation, scale } = t ?? IDENTITY;
  target.position.set(translation[0] / 16, translation[1] / 16, translation[2] / 16);
  target.rotation.set(rad(rotation[0]), rad(rotation[1]), rad(rotation[2]), 'XYZ');
  target.scale.set(scale[0], scale[1], scale[2]);
}
```

`packages/viewer/src/scene/glint.ts`:
```ts
import * as THREE from 'three';

const vertexShader = /* glsl */ `
  varying vec2 vPos;
  void main() {
    vPos = position.xy + position.z * 0.5;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const fragmentShader = /* glsl */ `
  uniform sampler2D glint;
  uniform float time;
  varying vec2 vPos;
  void main() {
    float a = radians(10.0);
    vec2 p = mat2(cos(a), -sin(a), sin(a), cos(a)) * vPos * 0.5;
    vec3 c = texture2D(glint, p + vec2(time * 0.125, 0.0)).rgb;
    gl_FragColor = vec4(c * 0.75, 1.0);
  }
`;

/** Additive scrolling overlay drawn on top of the item's own geometry. */
export function createGlint(geometry: THREE.BufferGeometry, texture: THREE.Texture) {
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  const material = new THREE.ShaderMaterial({
    uniforms: { glint: { value: texture }, time: { value: 0 } },
    vertexShader,
    fragmentShader,
    blending: THREE.AdditiveBlending,
    transparent: true,
    depthWrite: false,
    depthFunc: THREE.LessEqualDepth,
  });
  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = 'glint';
  mesh.renderOrder = 1;
  return { mesh, update: (seconds: number) => void (material.uniforms.time.value = seconds) };
}
```

`packages/viewer/src/scene/view.ts`:
```ts
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import type { DisplayContext, ItemMeshJson } from '@mcr/core/wire';
import { buildItemObject } from './item-object';
import { applyDisplay } from './display';
import { createGlint } from './glint';

export interface ViewOptions { bg: string; lighting: 'item' | 'studio'; autoRotate: number }
export type GlintMode = 'auto' | 'on' | 'off';

async function loadTexture(base64: string): Promise<THREE.Texture> {
  const texture = await new THREE.TextureLoader().loadAsync(`data:image/png;base64,${base64}`);
  texture.magFilter = THREE.NearestFilter;
  texture.minFilter = THREE.NearestFilter;
  texture.generateMipmaps = false;
  texture.flipY = false;
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

export class ItemView {
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene = new THREE.Scene();
  private readonly camera = new THREE.PerspectiveCamera(30, 1, 0.01, 100);
  private readonly controls: OrbitControls;
  private readonly lights = new THREE.Group();
  private readonly displayRoot = new THREE.Group();
  private readonly clock = new THREE.Clock();
  private glints: { update(seconds: number): void }[] = [];
  private frame = 0;

  constructor(private readonly canvas: HTMLCanvasElement, private options: ViewOptions) {
    this.renderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: true, preserveDrawingBuffer: true });
    this.renderer.setPixelRatio(Math.min(2, window.devicePixelRatio));
    this.controls = new OrbitControls(this.camera, canvas);
    this.controls.enableDamping = true;
    this.controls.enablePan = false;
    this.scene.add(this.lights, this.displayRoot);
    this.setOptions(options);
    this.resetView();
    new ResizeObserver(() => this.resize()).observe(canvas);
    this.resize();
    const loop = () => {
      this.frame = requestAnimationFrame(loop);
      this.controls.update();
      const t = this.clock.getElapsedTime();
      for (const g of this.glints) g.update(t);
      this.renderer.render(this.scene, this.camera);
    };
    loop();
  }

  setOptions(opts: Partial<ViewOptions>): void {
    this.options = { ...this.options, ...opts };
    const { bg, lighting, autoRotate } = this.options;
    if (bg === 'transparent') this.renderer.setClearColor(0x000000, 0);
    else this.renderer.setClearColor(new THREE.Color(bg), 1);
    this.controls.autoRotate = autoRotate > 0;
    this.controls.autoRotateSpeed = autoRotate * 2;
    this.lights.clear();
    if (lighting === 'studio') {
      this.lights.add(new THREE.HemisphereLight(0xffffff, 0x444455, 1.2));
      const key = new THREE.DirectionalLight(0xffffff, 1.6);
      key.position.set(2, 3, 4);
      this.lights.add(key);
    } else {
      // Minecraft's item lighting: two fixed directional lights plus ambient.
      this.lights.add(new THREE.AmbientLight(0xffffff, 1.2));
      for (const [x, y, z] of [[0.2, 1, -0.7], [-0.2, 1, 0.7]]) {
        const light = new THREE.DirectionalLight(0xffffff, 1.2);
        light.position.set(x, y, z);
        this.lights.add(light);
      }
    }
  }

  async show(mesh: ItemMeshJson, display: DisplayContext | 'none', glint: GlintMode): Promise<void> {
    const atlas = await loadTexture(mesh.atlas.png);
    const item = buildItemObject(mesh, atlas);
    this.glints = [];
    const wantGlint = glint === 'on' || (glint === 'auto' && mesh.glint);
    if (wantGlint && mesh.glintTexture) {
      const glintTexture = await loadTexture(mesh.glintTexture);
      for (const child of [...item.children] as THREE.Mesh[]) {
        const g = createGlint(child.geometry, glintTexture);
        item.add(g.mesh);
        this.glints.push(g);
      }
    }
    for (const old of [...this.displayRoot.children]) this.displayRoot.remove(old);
    applyDisplay(this.displayRoot, display === 'none' ? undefined : mesh.display[display]);
    this.displayRoot.add(item);
  }

  resetView(): void {
    this.camera.position.set(0, 0, 3.2);
    this.controls.target.set(0, 0, 0);
    this.controls.update();
  }

  screenshot(size?: number): string {
    if (!size) {
      this.renderer.render(this.scene, this.camera);
      return this.canvas.toDataURL('image/png');
    }
    const prev = new THREE.Vector2();
    this.renderer.getSize(prev);
    const prevRatio = this.renderer.getPixelRatio();
    this.renderer.setPixelRatio(1);
    this.renderer.setSize(size, size, false);
    this.camera.aspect = 1;
    this.camera.updateProjectionMatrix();
    this.renderer.render(this.scene, this.camera);
    const url = this.canvas.toDataURL('image/png');
    this.renderer.setPixelRatio(prevRatio);
    this.renderer.setSize(prev.x, prev.y, false);
    this.resize();
    return url;
  }

  dispose(): void {
    cancelAnimationFrame(this.frame);
    this.controls.dispose();
    this.renderer.dispose();
  }

  private resize(): void {
    const { clientWidth: w, clientHeight: h } = this.canvas;
    if (!w || !h) return;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }
}
```

- [ ] **Step 5: Run tests**

Run: `pnpm --filter @mcr/viewer test && pnpm --filter @mcr/viewer typecheck`
Expected: PASS.

- [ ] **Step 6: Commit**

```bash
git add packages/viewer pnpm-lock.yaml
git commit -m "feat(viewer): three.js item scene, display transforms, glint"
```

---

### Task 13: Embed page (URL params + postMessage)

**Files:**
- Create: `packages/viewer/embed/index.html`
- Create: `packages/viewer/src/embed/params.ts`, `src/embed/protocol.ts`, `src/embed/main.ts`
- Test: `packages/viewer/test/params.test.ts`

**Interfaces:**
- Consumes: `ItemView`, `ViewOptions`, `GlintMode` (Task 12); `ItemMeshJson`, `ApiError`, `DisplayContext` (wire)
- Produces:
  - `interface EmbedParams { item: string | null; components: string; pack: string; display: DisplayContext | 'none'; autoRotate: number; glint: GlintMode; bg: string; ui: boolean; lighting: 'item'|'studio'; use: number }`
  - `parseEmbedParams(search: string): EmbedParams`, `meshUrl(p: EmbedParams): string`, `applySet(p: EmbedParams, msg: SetMessage): EmbedParams`
  - Inbound: `{ type: 'mcr:set', item?, components?, pack?, display?, glint?, bg?, auto_rotate?, lighting?, use? }`, `{ type: 'mcr:resetView' }`, `{ type: 'mcr:screenshot', id?, size? }`
  - Outbound: `mcr:ready`, `mcr:loaded { item, resolvedModels, warnings }`, `mcr:error { code, message }`, `mcr:screenshot { id, dataUrl }`

- [ ] **Step 1: Write the failing test**

`packages/viewer/test/params.test.ts`:
```ts
import { describe, it, expect } from 'vitest';
import { applySet, meshUrl, parseEmbedParams } from '../src/embed/params';
import { isInbound } from '../src/embed/protocol';

describe('parseEmbedParams', () => {
  it('applies defaults', () => {
    expect(parseEmbedParams('?item=diamond_sword')).toEqual({
      item: 'diamond_sword', components: '', pack: 'vanilla', display: 'gui', autoRotate: 1,
      glint: 'auto', bg: 'transparent', ui: false, lighting: 'item', use: 0,
    });
  });

  it('parses and validates every parameter', () => {
    const p = parseEmbedParams('?item=bow&components=%7Bdamage%3A1%7D&pack=myserver&display=ground&auto_rotate=2.5&glint=on&bg=1a2b3c&ui=1&lighting=studio&use=0.7');
    expect(p).toMatchObject({ components: '{damage:1}', pack: 'myserver', display: 'ground', autoRotate: 2.5, glint: 'on', bg: '#1a2b3c', ui: true, lighting: 'studio', use: 0.7 });
  });

  it('falls back on invalid values', () => {
    const p = parseEmbedParams('?display=nope&glint=x&bg=red;&auto_rotate=-1&use=9&lighting=disco');
    expect(p).toMatchObject({ item: null, display: 'gui', glint: 'auto', bg: 'transparent', autoRotate: 0, use: 1, lighting: 'item' });
  });
});

describe('meshUrl', () => {
  it('builds the API URL, mapping display none → gui', () => {
    const p = { ...parseEmbedParams('?item=minecraft:stick&components=%7B%7D&display=none'), use: 0.5 };
    expect(meshUrl(p)).toBe('/api/item/minecraft%3Astick/mesh?pack=vanilla&display=gui&use=0.5&components=%7B%7D');
  });
});

describe('applySet / isInbound', () => {
  it('merges mcr:set fields through the same validation', () => {
    const p = applySet(parseEmbedParams('?item=stick'), { type: 'mcr:set', item: 'bow', display: 'head', auto_rotate: 0, bg: '#000000' });
    expect(p).toMatchObject({ item: 'bow', display: 'head', autoRotate: 0, bg: '#000000' });
  });

  it('recognizes inbound messages only', () => {
    expect(isInbound({ type: 'mcr:resetView' })).toBe(true);
    expect(isInbound({ type: 'mcr:loaded' })).toBe(false);
    expect(isInbound('mcr:set')).toBe(false);
  });
});
```

- [ ] **Step 2: Run to verify failure**

Run: `pnpm --filter @mcr/viewer test -- params`
Expected: FAIL — module not found.

- [ ] **Step 3: Implement params and protocol**

`packages/viewer/src/embed/params.ts`:
```ts
import type { DisplayContext } from '@mcr/core/wire';
import type { GlintMode } from '../scene/view';

const DISPLAYS = ['gui', 'ground', 'fixed', 'head', 'thirdperson_righthand', 'thirdperson_lefthand',
  'firstperson_righthand', 'firstperson_lefthand', 'on_shelf', 'none'] as const;

export interface EmbedParams {
  item: string | null;
  components: string;
  pack: string;
  display: DisplayContext | 'none';
  autoRotate: number;
  glint: GlintMode;
  bg: string;
  ui: boolean;
  lighting: 'item' | 'studio';
  use: number;
}

export interface SetMessage {
  type: 'mcr:set';
  item?: string; components?: string; pack?: string; display?: string; glint?: string;
  bg?: string; auto_rotate?: number | string; lighting?: string; use?: number | string;
}

const oneOf = <T extends string>(v: string | null | undefined, options: readonly T[], fallback: T): T =>
  options.includes(v as T) ? (v as T) : fallback;
const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));

function parseBg(v: string | null | undefined): string {
  if (!v || v === 'transparent') return 'transparent';
  const hex = v.replace(/^#/, '');
  return /^([0-9a-f]{3}|[0-9a-f]{6})$/i.test(hex) ? `#${hex.toLowerCase()}` : 'transparent';
}

function fromRecord(get: (k: string) => string | null | undefined, base?: EmbedParams): EmbedParams {
  const num = (k: string) => {
    const v = get(k);
    return v === null || v === undefined || v === '' ? undefined : Number(v);
  };
  const rot = num('auto_rotate');
  const use = num('use');
  return {
    item: get('item') ?? base?.item ?? null,
    components: get('components') ?? base?.components ?? '',
    pack: get('pack') || base?.pack || 'vanilla',
    display: oneOf(get('display'), DISPLAYS, base?.display ?? 'gui'),
    autoRotate: rot === undefined || Number.isNaN(rot) ? base?.autoRotate ?? 1 : Math.max(0, rot),
    glint: oneOf(get('glint'), ['auto', 'on', 'off'] as const, base?.glint ?? 'auto'),
    bg: get('bg') === undefined && base ? base.bg : parseBg(get('bg')),
    ui: get('ui') === undefined && base ? base.ui : get('ui') === '1',
    lighting: oneOf(get('lighting'), ['item', 'studio'] as const, base?.lighting ?? 'item'),
    use: use === undefined || Number.isNaN(use) ? base?.use ?? 0 : clamp(use, 0, 1),
  };
}

export function parseEmbedParams(search: string): EmbedParams {
  const q = new URLSearchParams(search);
  return fromRecord((k) => q.get(k));
}

export function applySet(current: EmbedParams, msg: SetMessage): EmbedParams {
  const record = msg as unknown as Record<string, unknown>;
  return fromRecord((k) => (record[k] === undefined ? undefined : String(record[k])), current);
}

export function meshUrl(p: EmbedParams): string {
  const q = new URLSearchParams({ pack: p.pack, display: p.display === 'none' ? 'gui' : p.display, use: String(p.use) });
  if (p.components) q.set('components', p.components);
  return `/api/item/${encodeURIComponent(p.item ?? '')}/mesh?${q}`;
}
```

`packages/viewer/src/embed/protocol.ts`:
```ts
import type { SetMessage } from './params';

export type InboundMessage =
  | SetMessage
  | { type: 'mcr:resetView' }
  | { type: 'mcr:screenshot'; id?: string; size?: number };

export type OutboundMessage =
  | { type: 'mcr:ready' }
  | { type: 'mcr:loaded'; item: string; resolvedModels: string[]; warnings: { code: string; message: string }[] }
  | { type: 'mcr:error'; code: string; message: string }
  | { type: 'mcr:screenshot'; id?: string; dataUrl: string };

const INBOUND = new Set(['mcr:set', 'mcr:resetView', 'mcr:screenshot']);

export function isInbound(data: unknown): data is InboundMessage {
  return typeof data === 'object' && data !== null && INBOUND.has((data as { type?: string }).type ?? '');
}

/** Messages carry no secrets, so '*' is fine and lets any site embed the viewer. */
export function post(msg: OutboundMessage): void {
  window.parent.postMessage(msg, '*');
}
```

- [ ] **Step 4: Implement the page**

`packages/viewer/embed/index.html`:
```html
<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Item Viewer</title>
  <style>
    html, body { margin: 0; height: 100%; background: transparent; overflow: hidden; font: 13px system-ui, sans-serif; }
    canvas { display: block; width: 100%; height: 100%; touch-action: none; }
    #error { position: absolute; inset: auto 8px 8px 8px; padding: 6px 8px; border-radius: 6px; background: rgb(20 20 24 / 0.85); color: #f5a3a3; display: none; }
    #ui { position: absolute; top: 8px; right: 8px; display: none; gap: 6px; }
    #ui button, #ui select { font: inherit; padding: 4px 8px; border-radius: 6px; border: 1px solid rgb(255 255 255 / 0.2); background: rgb(20 20 24 / 0.7); color: #eee; }
  </style>
</head>
<body>
  <canvas id="view"></canvas>
  <div id="ui">
    <select id="display" aria-label="Display context"></select>
    <button id="reset" type="button">Reset</button>
  </div>
  <div id="error" role="alert"></div>
  <script type="module" src="/src/embed/main.ts"></script>
</body>
</html>
```

`packages/viewer/src/embed/main.ts`:
```ts
import type { ApiError, ItemMeshJson } from '@mcr/core/wire';
import { ItemView } from '../scene/view';
import { applySet, meshUrl, parseEmbedParams, type EmbedParams } from './params';
import { isInbound, post } from './protocol';

const canvas = document.getElementById('view') as HTMLCanvasElement;
const errorBox = document.getElementById('error') as HTMLDivElement;
const ui = document.getElementById('ui') as HTMLDivElement;
const displaySelect = document.getElementById('display') as HTMLSelectElement;

let params = parseEmbedParams(location.search);
const view = new ItemView(canvas, { bg: params.bg, lighting: params.lighting, autoRotate: params.autoRotate });
let loadToken = 0;

function showError(code: string, message: string): void {
  errorBox.textContent = `${code}: ${message}`;
  errorBox.style.display = 'block';
  post({ type: 'mcr:error', code, message });
}

async function load(p: EmbedParams): Promise<void> {
  const token = ++loadToken;
  errorBox.style.display = 'none';
  if (!p.item) return showError('UNKNOWN_ITEM', 'missing ?item= parameter');
  try {
    const res = await fetch(meshUrl(p));
    if (!res.ok) {
      const err = (await res.json().catch(() => ({ code: 'INTERNAL', message: res.statusText }))) as ApiError;
      return showError(err.code, err.message);
    }
    const mesh = (await res.json()) as ItemMeshJson;
    if (token !== loadToken) return; // a newer request superseded this one
    await view.show(mesh, p.display, p.glint);
    post({ type: 'mcr:loaded', item: mesh.item, resolvedModels: mesh.resolvedModels, warnings: mesh.warnings });
  } catch (e) {
    showError('INTERNAL', (e as Error).message);
  }
}

function setupUi(): void {
  ui.style.display = params.ui ? 'flex' : 'none';
  displaySelect.replaceChildren(
    ...['gui', 'ground', 'fixed', 'head', 'thirdperson_righthand', 'firstperson_righthand', 'none'].map((d) => new Option(d, d, false, d === params.display)),
  );
}

displaySelect.addEventListener('change', () => {
  params = { ...params, display: displaySelect.value as EmbedParams['display'] };
  void load(params);
});
document.getElementById('reset')!.addEventListener('click', () => view.resetView());

window.addEventListener('message', (event) => {
  const msg = event.data;
  if (!isInbound(msg)) return;
  switch (msg.type) {
    case 'mcr:set': {
      const next = applySet(params, msg);
      view.setOptions({ bg: next.bg, lighting: next.lighting, autoRotate: next.autoRotate });
      const reload = ['item', 'components', 'pack', 'display', 'glint', 'use'].some(
        (k) => next[k as keyof EmbedParams] !== params[k as keyof EmbedParams],
      );
      params = next;
      setupUi();
      if (reload) void load(params);
      break;
    }
    case 'mcr:resetView':
      view.resetView();
      break;
    case 'mcr:screenshot': {
      const size = typeof msg.size === 'number' && msg.size > 0 ? Math.min(2048, Math.round(msg.size)) : undefined;
      post({ type: 'mcr:screenshot', id: msg.id, dataUrl: view.screenshot(size) });
      break;
    }
  }
});

setupUi();
post({ type: 'mcr:ready' });
void load(params);
```

- [ ] **Step 5: Run tests and a manual check**

Run: `pnpm --filter @mcr/viewer test && pnpm --filter @mcr/viewer typecheck`
Expected: PASS.

Manual: `pnpm start` in one terminal, `pnpm --filter @mcr/viewer dev` in another, open `http://localhost:5173/embed/?item=diamond_sword&ui=1&bg=202024`.
Expected: a spinning extruded diamond sword; `?item=leather_chestplate&components={dyed_color:16711680}` shows red leather; `?item=stone` shows a cube; `?item=nope` shows the `UNKNOWN_ITEM` error box.

- [ ] **Step 6: Commit**

```bash
git add packages/viewer
git commit -m "feat(viewer): embed page with URL params and mcr:* postMessage API"
```

---

### Task 14: `/api` documentation page with playground

**Files:**
- Create: `packages/viewer/api/index.html`, `packages/viewer/src/api/main.ts`, `packages/viewer/src/api/style.css`

**Interfaces:**
- Consumes: the embed page (`/embed/`), its params and messages (Task 13)
- Produces: `GET /api` page: quick start, playground (live iframe + generated snippet + message log), parameter and message reference

- [ ] **Step 1: Write the page**

`packages/viewer/api/index.html`:
```html
<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Item Embed API</title>
  <meta name="description" content="Embed interactive 3D Minecraft 1.21.11 items on any website." />
  <link rel="stylesheet" href="/src/api/style.css" />
</head>
<body>
  <main>
    <header>
      <h1>Minecraft item embed API</h1>
      <p>Interactive 3D Minecraft 1.21.11 items for any website: one <code>&lt;iframe&gt;</code>, configured with URL parameters and driven with <code>postMessage</code>.</p>
    </header>

    <section id="quick-start">
      <h2>Quick start</h2>
      <pre><code id="quick-snippet"></code></pre>
    </section>

    <section id="playground">
      <h2>Playground</h2>
      <div class="playground">
        <form id="controls">
          <label>Item <input name="item" value="diamond_sword" list="items" autocomplete="off" /></label>
          <datalist id="items"></datalist>
          <label>Components <input name="components" placeholder="{enchantments:{sharpness:5}}" /></label>
          <label>Display
            <select name="display">
              <option>gui</option><option>ground</option><option>fixed</option><option>head</option>
              <option>thirdperson_righthand</option><option>firstperson_righthand</option><option>none</option>
            </select>
          </label>
          <label>Background <input name="bg" value="transparent" /></label>
          <label>Glint <select name="glint"><option>auto</option><option>on</option><option>off</option></select></label>
          <label>Auto rotate <input name="auto_rotate" type="number" min="0" step="0.5" value="1" /></label>
          <label class="check"><input name="ui" type="checkbox" /> Show UI</label>
          <div class="buttons">
            <button type="button" data-send="mcr:resetView">Reset view</button>
            <button type="button" data-send="mcr:screenshot">Screenshot</button>
          </div>
        </form>
        <div class="preview">
          <iframe id="frame" title="Item preview"></iframe>
          <img id="shot" alt="" hidden />
        </div>
      </div>
      <pre><code id="snippet"></code></pre>
      <h3>Message log</h3>
      <ol id="log" class="log"></ol>
    </section>

    <section id="parameters">
      <h2>URL parameters</h2>
      <table>
        <thead><tr><th>Param</th><th>Values</th><th>Default</th></tr></thead>
        <tbody>
          <tr><td><code>item</code></td><td>Item id, namespace optional: <code>diamond_sword</code>, <code>minecraft:bow</code></td><td>required</td></tr>
          <tr><td><code>components</code></td><td>URL-encoded SNBT or JSON. Used: <code>dyed_color</code>, <code>custom_model_data</code>, <code>item_model</code>, <code>trim</code>, <code>damage</code>, <code>max_damage</code>, <code>potion_contents</code>, <code>charged_projectiles</code>, <code>enchantments</code>, <code>enchantment_glint_override</code>. Max 8192 characters.</td><td>none</td></tr>
          <tr><td><code>pack</code></td><td>Registered resource pack id</td><td><code>vanilla</code></td></tr>
          <tr><td><code>display</code></td><td><code>gui</code>, <code>ground</code>, <code>fixed</code>, <code>head</code>, <code>thirdperson_righthand</code>, <code>firstperson_righthand</code>, <code>none</code></td><td><code>gui</code></td></tr>
          <tr><td><code>auto_rotate</code></td><td><code>0</code> off, <code>1</code> on, or a speed</td><td><code>1</code></td></tr>
          <tr><td><code>glint</code></td><td><code>auto</code> (from enchantments / override), <code>on</code>, <code>off</code></td><td><code>auto</code></td></tr>
          <tr><td><code>bg</code></td><td><code>transparent</code> or a hex colour (<code>202024</code>)</td><td><code>transparent</code></td></tr>
          <tr><td><code>ui</code></td><td><code>1</code> shows a display picker and reset button</td><td><code>0</code></td></tr>
          <tr><td><code>lighting</code></td><td><code>item</code> (in-game) or <code>studio</code></td><td><code>item</code></td></tr>
          <tr><td><code>use</code></td><td>Bow / crossbow draw, <code>0</code>–<code>1</code></td><td><code>0</code></td></tr>
        </tbody>
      </table>
    </section>

    <section id="to-embed">
      <h2>Messages to the embed</h2>
      <table>
        <thead><tr><th>Message</th><th>What it does</th></tr></thead>
        <tbody>
          <tr><td><code>{ type: 'mcr:set', item?, components?, pack?, display?, glint?, bg?, auto_rotate?, lighting?, use? }</code></td><td>Changes what is shown without reloading the iframe.</td></tr>
          <tr><td><code>{ type: 'mcr:resetView' }</code></td><td>Puts the camera back.</td></tr>
          <tr><td><code>{ type: 'mcr:screenshot', id?, size? }</code></td><td>Replies <code>mcr:screenshot</code> with a PNG data URL (square <code>size</code> px if given, max 2048).</td></tr>
        </tbody>
      </table>
    </section>

    <section id="from-embed">
      <h2>Messages from the embed</h2>
      <table>
        <thead><tr><th>Message</th><th>When</th></tr></thead>
        <tbody>
          <tr><td><code>{ type: 'mcr:ready' }</code></td><td>The embed is listening.</td></tr>
          <tr><td><code>{ type: 'mcr:loaded', item, resolvedModels, warnings }</code></td><td>An item finished loading.</td></tr>
          <tr><td><code>{ type: 'mcr:error', code, message }</code></td><td><code>UNKNOWN_ITEM</code>, <code>BAD_COMPONENTS</code>, <code>PACK_NOT_FOUND</code>, <code>INTERNAL</code>.</td></tr>
          <tr><td><code>{ type: 'mcr:screenshot', id, dataUrl }</code></td><td>Reply to <code>mcr:screenshot</code>.</td></tr>
        </tbody>
      </table>
    </section>

    <section id="notes">
      <h2>Good to know</h2>
      <ul>
        <li>Rendering follows Minecraft 1.21.11 item definitions (<code>assets/*/items/*.json</code>), including <code>custom_model_data</code> and <code>item_model</code> from server resource packs.</li>
        <li>Special models (player heads, banners, shields, chests, beds…) show a placeholder cube for now and report <code>UNSUPPORTED_SPECIAL</code> in <code>warnings</code>.</li>
        <li>Animated textures show their first frame.</li>
        <li>The raw mesh is available at <code>GET /api/item/&lt;id&gt;/mesh</code>; the item list at <code>GET /api/items?pack=…</code>.</li>
      </ul>
    </section>
  </main>
  <script type="module" src="/src/api/main.ts"></script>
</body>
</html>
```

`packages/viewer/src/api/style.css`:
```css
:root {
  --bg: #f6f6f4; --fg: #1d1d1f; --muted: #5f6368; --line: #dcdcd6; --card: #ffffff; --accent: #3c8527; --code: #efefea;
  color-scheme: light dark;
}
@media (prefers-color-scheme: dark) {
  :root { --bg: #121214; --fg: #ececec; --muted: #9a9aa2; --line: #2b2b31; --card: #1a1a1e; --accent: #7bc25f; --code: #202026; }
}
* { box-sizing: border-box; }
body { margin: 0; background: var(--bg); color: var(--fg); font: 15px/1.55 system-ui, -apple-system, Segoe UI, sans-serif; }
main { max-width: 980px; margin: 0 auto; padding: 32px 16px 64px; }
h1 { font-size: 30px; margin: 0 0 8px; }
h2 { font-size: 20px; margin: 40px 0 12px; padding-top: 12px; border-top: 1px solid var(--line); }
h3 { font-size: 15px; margin: 20px 0 8px; color: var(--muted); }
header p { color: var(--muted); max-width: 60ch; }
code { font: 13px/1.5 ui-monospace, SFMono-Regular, Consolas, monospace; }
pre { background: var(--code); border: 1px solid var(--line); border-radius: 8px; padding: 12px 14px; overflow-x: auto; }
table { width: 100%; border-collapse: collapse; background: var(--card); border: 1px solid var(--line); border-radius: 8px; overflow: hidden; }
th, td { text-align: left; vertical-align: top; padding: 8px 12px; border-bottom: 1px solid var(--line); }
th { font-size: 13px; color: var(--muted); font-weight: 600; }
td code { overflow-wrap: anywhere; }
.playground { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1.2fr); gap: 16px; }
@media (max-width: 720px) { .playground { grid-template-columns: 1fr; } }
form { display: grid; gap: 10px; background: var(--card); border: 1px solid var(--line); border-radius: 8px; padding: 14px; }
label { display: grid; gap: 4px; font-size: 13px; color: var(--muted); }
label.check { display: flex; align-items: center; gap: 8px; }
input, select, button { font: inherit; color: var(--fg); background: var(--bg); border: 1px solid var(--line); border-radius: 6px; padding: 6px 8px; min-width: 0; }
button { cursor: pointer; }
button:hover { border-color: var(--accent); }
.buttons { display: flex; gap: 8px; flex-wrap: wrap; }
.preview { position: relative; min-height: 320px; background: repeating-conic-gradient(var(--line) 0 25%, transparent 0 50%) 0 0 / 20px 20px; border: 1px solid var(--line); border-radius: 8px; overflow: hidden; }
.preview iframe { width: 100%; height: 100%; min-height: 320px; border: 0; display: block; }
.preview img { position: absolute; right: 8px; bottom: 8px; width: 96px; height: 96px; border: 1px solid var(--line); border-radius: 6px; background: var(--card); }
.log { list-style: none; margin: 0; padding: 8px 12px; background: var(--code); border: 1px solid var(--line); border-radius: 8px; max-height: 200px; overflow-y: auto; font: 12px/1.6 ui-monospace, Consolas, monospace; }
.log .in { color: var(--accent); }
```

`packages/viewer/src/api/main.ts`:
```ts
const form = document.getElementById('controls') as HTMLFormElement;
const frame = document.getElementById('frame') as HTMLIFrameElement;
const snippet = document.getElementById('snippet')!;
const quick = document.getElementById('quick-snippet')!;
const log = document.getElementById('log')!;
const shot = document.getElementById('shot') as HTMLImageElement;
const items = document.getElementById('items') as HTMLDataListElement;

const origin = location.origin;
quick.textContent = `<iframe src="${origin}/embed/?item=diamond_sword" width="320" height="320" style="border:0"></iframe>`;

function embedUrl(): string {
  const data = new FormData(form);
  const q = new URLSearchParams();
  for (const key of ['item', 'components', 'display', 'bg', 'glint', 'auto_rotate']) {
    const value = String(data.get(key) ?? '').trim();
    if (value) q.set(key, value);
  }
  if (data.get('ui')) q.set('ui', '1');
  return `${origin}/embed/?${q}`;
}

function update(): void {
  const url = embedUrl();
  if (frame.src !== url) frame.src = url;
  snippet.textContent = `<iframe src="${url}" width="320" height="320" style="border:0"></iframe>`;
}

let timer: number | undefined;
form.addEventListener('input', () => {
  clearTimeout(timer);
  timer = window.setTimeout(update, 300);
});

form.querySelectorAll<HTMLButtonElement>('[data-send]').forEach((button) =>
  button.addEventListener('click', () => {
    const type = button.dataset.send!;
    const msg = type === 'mcr:screenshot' ? { type, id: String(Date.now()), size: 256 } : { type };
    addLog('→', msg);
    frame.contentWindow?.postMessage(msg, origin);
  }),
);

function addLog(direction: '→' | '←', data: unknown): void {
  const li = document.createElement('li');
  li.className = direction === '←' ? 'in' : 'out';
  const text = JSON.stringify(data, (k, v) => (k === 'dataUrl' && typeof v === 'string' ? `${v.slice(0, 40)}…` : v));
  li.textContent = `${new Date().toLocaleTimeString([], { hour12: false })} ${direction} ${text}`;
  log.prepend(li);
}

window.addEventListener('message', (event) => {
  if (event.source !== frame.contentWindow || typeof event.data?.type !== 'string') return;
  addLog('←', event.data);
  if (event.data.type === 'mcr:screenshot') {
    shot.src = event.data.dataUrl;
    shot.hidden = false;
  }
});

fetch('/api/items')
  .then((r) => r.json())
  .then((body: { items: string[] }) => items.replaceChildren(...body.items.map((id) => new Option(id.replace(/^minecraft:/, '')))))
  .catch(() => {});

update();
```

- [ ] **Step 2: Build and check**

Run: `pnpm build && pnpm --filter @mcr/viewer typecheck`
Expected: `packages/viewer/dist/embed/index.html` and `dist/api/index.html` exist.

Run: `pnpm start`, open `http://localhost:3000/api`.
Expected: docs render; changing the item updates the preview; "Screenshot" logs `→`/`←` entries and shows a thumbnail; the item field autocompletes vanilla ids. Check at 375px width that nothing scrolls horizontally.

- [ ] **Step 3: Commit**

```bash
git add packages/viewer
git commit -m "feat(viewer): /api documentation page with live playground"
```

---

### Task 15: End-to-end smoke test and Docker

**Files:**
- Create: `playwright.config.ts`, `e2e/embed.spec.ts`
- Create: `Dockerfile`, `.dockerignore`, `README.md`

**Interfaces:**
- Consumes: the built viewer + server (Tasks 11–14)
- Produces: `pnpm e2e` smoke test; Docker image serving on port 3000

- [ ] **Step 1: Write the e2e test**

`playwright.config.ts`:
```ts
import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: 'e2e',
  timeout: 60_000,
  use: {
    baseURL: 'http://localhost:3100',
    launchOptions: { args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] },
  },
  webServer: {
    command: 'pnpm build && pnpm start',
    env: { PORT: '3100' },
    url: 'http://localhost:3100/api/items',
    timeout: 180_000,
    reuseExistingServer: false,
  },
});
```

`e2e/embed.spec.ts`:
```ts
import { test, expect } from '@playwright/test';
import { existsSync } from 'node:fs';

test.skip(!existsSync('.cache/vanilla-1.21.11/assets/minecraft/items'), 'run `pnpm fetch-vanilla` first');

test('embed loads diamond_sword and answers mcr:screenshot with a non-blank image', async ({ page, baseURL }) => {
  await page.setContent(`
    <script>window.msgs = []; addEventListener('message', (e) => msgs.push(e.data));</script>
    <iframe id="f" width="300" height="300" src="${baseURL}/embed/?item=diamond_sword&auto_rotate=0"></iframe>
  `);
  await page.waitForFunction(() => (window as any).msgs.some((m: any) => m.type === 'mcr:loaded'), null, { timeout: 30_000 });
  const loaded = await page.evaluate(() => (window as any).msgs.find((m: any) => m.type === 'mcr:loaded'));
  expect(loaded.item).toBe('minecraft:diamond_sword');
  expect(loaded.resolvedModels).toEqual(['minecraft:item/diamond_sword']);

  await page.evaluate(() => (document.getElementById('f') as HTMLIFrameElement).contentWindow!.postMessage({ type: 'mcr:screenshot', id: 'a', size: 128 }, '*'));
  await page.waitForFunction(() => (window as any).msgs.some((m: any) => m.type === 'mcr:screenshot'));

  const opaquePixels = await page.evaluate(async () => {
    const { dataUrl } = (window as any).msgs.find((m: any) => m.type === 'mcr:screenshot');
    const img = new Image();
    img.src = dataUrl;
    await img.decode();
    const canvas = document.createElement('canvas');
    canvas.width = img.width;
    canvas.height = img.height;
    const ctx = canvas.getContext('2d')!;
    ctx.drawImage(img, 0, 0);
    const data = ctx.getImageData(0, 0, img.width, img.height).data;
    let n = 0;
    for (let i = 3; i < data.length; i += 4) if (data[i] > 0) n++;
    return n;
  });
  expect(opaquePixels).toBeGreaterThan(300);
});

test('embed reports UNKNOWN_ITEM', async ({ page, baseURL }) => {
  await page.setContent(`
    <script>window.msgs = []; addEventListener('message', (e) => msgs.push(e.data));</script>
    <iframe src="${baseURL}/embed/?item=not_an_item"></iframe>
  `);
  await page.waitForFunction(() => (window as any).msgs.some((m: any) => m.type === 'mcr:error'));
  const err = await page.evaluate(() => (window as any).msgs.find((m: any) => m.type === 'mcr:error'));
  expect(err.code).toBe('UNKNOWN_ITEM');
});
```

- [ ] **Step 2: Run it**

Run: `pnpm exec playwright install chromium && pnpm e2e`
Expected: 2 passed. If the screenshot test reports 0 opaque pixels, check the browser console in `pnpm exec playwright test --headed` for WebGL errors before changing assertions.

- [ ] **Step 3: Docker**

`.dockerignore`:
```
node_modules
**/node_modules
**/dist
.cache
.git
test-results
playwright-report
```

`Dockerfile`:
```dockerfile
FROM node:22-slim
WORKDIR /app
RUN corepack enable
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.base.json ./
COPY packages ./packages
COPY scripts ./scripts
COPY packs ./packs
RUN pnpm install --frozen-lockfile
# Vanilla assets are downloaded from Mojang while building the image; they are never committed.
RUN pnpm fetch-vanilla && pnpm build
ENV PORT=3000 NODE_ENV=production
EXPOSE 3000
CMD ["pnpm", "start"]
```

`README.md`:
````markdown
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

## Resource packs

See `packs/README.md`. Select one in an embed with `?pack=<id>`.

## Docker

```bash
docker build -t item-renderer .
docker run -p 3000:3000 -v "$PWD/packs:/app/packs" item-renderer
```

Minecraft assets © Mojang. This project downloads them from Mojang at build time and does not redistribute them in source form.
````

Run: `docker build -t item-renderer . && docker run --rm -p 3000:3000 item-renderer`
Expected: `http://localhost:3000/api` serves the docs page and `/embed/?item=diamond_sword` renders. (Skip if Docker is not installed; note it in the handoff.)

- [ ] **Step 4: Full verification**

Run: `pnpm typecheck && pnpm test && pnpm e2e`
Expected: all green.

- [ ] **Step 5: Commit**

```bash
git add playwright.config.ts e2e Dockerfile .dockerignore README.md
git commit -m "test: e2e embed smoke test; Dockerfile and README"
```
