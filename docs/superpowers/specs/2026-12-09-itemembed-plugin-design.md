# ItemEmbed (Paper plugin for Nexo) — design

Date: 2026-12-09 · Status: approved in chat, awaiting spec review

Sub-project B of "option 1": a companion Paper plugin that keeps the item API (this repo) in sync with a server's
Nexo items. It builds on the upload and item-manifest API in
`2026-12-09-pack-upload-and-item-manifest-design.md`.

## Goal

- After every Nexo pack generation (startup and `/nexo reload`), or on `/itemembed sync`, upload Nexo's pack and an
  item manifest of all Nexo items to the API. The upload is skipped when nothing changed.
- Give the server's other plugins PNG icon bytes for any Nexo or vanilla item, rendered by the API.

Out of scope: embed or player URLs in the plugin API; other item plugins (ItemsAdder, Oraxen); hosting the API
inside the plugin.

## Project

- Location: `plugins/itemembed/` in this repo.
- Language and build: Kotlin, Gradle (Kotlin DSL) with the wrapper, JVM toolchain 25.
- Dependencies: Paper API `26.3` (compileOnly), Nexo `1.30` (compileOnly, from Nexo's maven repository or the local
  jar).
- `plugin.yml`:

  ```yaml
  name: ItemEmbed
  main: lt.tomexas.itemembed.ItemEmbedPlugin
  api-version: '26.3'
  depend: [Nexo]
  libraries: [org.jetbrains.kotlin:kotlin-stdlib:2.3.0]
  ```

  Commands: `itemembed` (alias `ie`). Permission: `itemembed.admin`, default op.
- Package: `lt.tomexas.itemembed`.
- Output: `ItemEmbed-<version>.jar`. After a build it is copied to
  `C:\Users\TomasPC\Documents\MinecraftServers\Paper 26.3\plugins` for testing.

## Config (`plugins/ItemEmbed/config.yml`)

```yaml
api-url: "http://localhost:3000"
pack-id: "nexo"
upload-token: ""          # or environment variable ITEMEMBED_TOKEN (the environment wins)
auto-sync: true
icon-cache-size: 512
```

- An empty token disables sync, with a warning naming both ways to set it.
- The token is never logged.
- `api-url` must be http(s).

## Sync

1. **Trigger:** `NexoPostPackGenerateEvent`, when `auto-sync` is on, schedules a sync one tick later; or
   `/itemembed sync`. Only one sync runs at a time; a trigger during a sync queues one more run.
2. **Gather (main thread):**
   - the pack: `NexoPack.builtResourcePack()`, its `bytes()` and `hash()`;
   - the manifest, built from `NexoItems.entries()`:
     - id: `nexo:<nexoId>`, lowercased;
     - name: the item's name (`ItemBuilder.getItemName()`, else the built stack's display name) as plain text;
     - base: `minecraft:<material key>` of the built `ItemStack`;
     - components: SNBT of the rendering components on the built `ItemStack`, read with Paper's data-component API:
       `item_model`, `custom_model_data` (floats, flags, strings, colors), `dyed_color`, `equippable` (slot,
       asset_id), `trim` (material, pattern) and `enchantment_glint_override`. Absent components are omitted;
     - hidden: true when the id is not in `NexoItems.unexcludedItemNames()`.
3. **Skip:** if the sha1 of the pack hash plus the manifest JSON equals the last successful upload, log "unchanged"
   and stop.
4. **Upload (async):** `PUT {api-url}/api/packs/{pack-id}`, multipart with parts `pack` (zip) and `manifest` (JSON),
   header `Authorization: Bearer <token>`, using `java.net.http.HttpClient` with a 2-minute timeout.
5. **Result:**
   - 200: store the fingerprint and log the API's counts;
   - 401/403: warn "wrong token or pack not uploadable", no retry;
   - 400: warn with the API's message, no retry;
   - 413: warn that the pack is too large, no retry;
   - connection errors and 5xx: retry after 5 s, 30 s and 2 min, then warn.
6. **Status:** the last result (time, outcome, pack hash, item count) is kept for `/itemembed status`.

## Plugin API (for other plugins)

```kotlin
interface ItemEmbedApi {
    /** PNG icon (size×size, 16–256) of a Nexo item id ("forest_hat" or "nexo:forest_hat") or a vanilla id. */
    fun fetchIcon(id: String, size: Int = 64): CompletableFuture<ByteArray>
    /** PNG icon of a stack: its Nexo id if it is a Nexo item, else its material plus rendering components. */
    fun fetchIcon(item: ItemStack, size: Int = 64): CompletableFuture<ByteArray>
    /** The last sync's result, or null before the first one. */
    fun lastSync(): SyncResult?
}
```

- **Registration:** with Bukkit's `ServicesManager` (`ItemEmbedApi::class.java`), plus a static
  `ItemEmbed.api` accessor.
- **Requests:** `GET {api-url}/api/item/<id>/icon.png?pack=<pack-id>&size=<n>[&components=<snbt>]`.
- **Cache:** an LRU of `icon-cache-size` entries, keyed by id, size, components and the last synced pack hash, so
  a sync invalidates it.
- **Failures:** non-200 responses complete exceptionally with an `IconFetchException(status, message)`.
- **Threading:** futures complete off the main thread; callers hop back to it themselves.

## Commands

- `/itemembed sync`: forces a sync, ignoring the unchanged check, and reports the result in chat when done.
- `/itemembed status`: shows the API URL, pack id, whether a token is set, and the last sync.
- Both need `itemembed.admin`. Tab completion offers `sync` and `status`.

## Testing

- **Unit tests (JUnit 5, no server needed):**
  - SNBT writer for each component kind;
  - manifest JSON from plain item data;
  - multipart body format;
  - retry schedule;
  - unchanged-fingerprint check;
  - icon URL building;
  - config validation.
  These pure parts take plain Kotlin data, not Bukkit types.
- **Integration test:** start this repo's API (`pnpm start`) with an uploadable pack and token; the plugin's
  uploader posts a fixture pack and manifest; `/api/items` lists the manifest ids with names.
- **Manual test on the Paper 26.3 server:**
  - add `{ "id": "nexo", "upload": { "tokenEnv": "ITEMEMBED_TOKEN" } }` to the API's pack config, set the same
    token in both places, start the API;
  - `/nexo reload` → the API lists Nexo items by name;
  - `/itemembed status` shows the success;
  - an icon fetch from a test command returns PNG bytes.
