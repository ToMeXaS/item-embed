# ItemEmbed Plugin Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A Paper 26.3 plugin that uploads Nexo's pack and an item manifest to the item API after every pack
generation (or on command), and gives other plugins PNG icon bytes.

**Architecture:**
- Pure Kotlin core, no Bukkit types, unit-tested:
  - SNBT writer for rendering components;
  - manifest JSON;
  - multipart body;
  - upload client with result classification and a retry schedule;
  - icon client with an LRU cache.
- A thin Bukkit layer adapts to it:
  - config;
  - reading Nexo items through Paper's data-component API;
  - the single-flight sync orchestrator;
  - event listener, commands and the `ServicesManager` API.

**Tech Stack:** Kotlin 2.5.0 (JVM toolchain 25), Gradle 9.9.3 (Kotlin DSL, wrapper),
`io.papermc.paper:paper-api:26.3.build.221-stable` (compileOnly), `com.nexomc:nexo:1.30.x` (compileOnly,
repo.nexomc.com), JUnit 5 + kotlin-test, the JDK's `java.net.http.HttpClient` and `com.sun.net.httpserver` (test
fakes).

**Spec:** `docs/superpowers/specs/2026-12-09-itemembed-plugin-design.md`

## Global Constraints

- **Project:** `plugins/itemembed/`, package `lt.tomexas.itemembed`, plugin name `ItemEmbed`, main
  `lt.tomexas.itemembed.ItemEmbedPlugin`, `api-version: '26.3'`, `depend: [Nexo]`,
  `libraries: [org.jetbrains.kotlin:kotlin-stdlib:2.5.0]`.
- **Commands and permission:** `itemembed` (alias `ie`) with `sync` and `status`; permission `itemembed.admin`,
  default op.
- **Config keys:** `api-url`, `pack-id`, `upload-token` (env `ITEMEMBED_TOKEN` wins), `auto-sync`,
  `icon-cache-size`.
- **Token:** never logged.
- **Upload:** `PUT {api}/api/packs/{packId}`, multipart parts `pack` and `manifest`, `Authorization: Bearer`,
  2-minute timeout.
- **Retries:** 5 s, 30 s, 120 s, for connection errors and 5xx only. 401/403/400/413 are not retried.
- **Fingerprint:** sha1 of the pack hash plus the manifest JSON. Auto-sync skips when unchanged; `/itemembed sync`
  forces.
- **Manifest item:**
  - id: `nexo:<id lowercased>`;
  - base: `minecraft:<material key>`;
  - hidden: not in `unexcludedItemNames()`;
  - components: the SNBT of `item_model`, `custom_model_data`, `dyed_color`, `equippable{slot,asset_id}`,
    `trim{material,pattern}`, `enchantment_glint_override`.
- **Icons:** `GET {api}/api/item/<id>/icon.png?pack=<packId>&size=<16..256>[&components=]`. LRU keyed by id, size,
  components and the last pack hash. Non-200 responses throw `IconFetchException(status, message)`.
- **Deploy:** copy the built jar to `C:\Users\TomasPC\Documents\MinecraftServers\Paper 26.3\plugins`.

---

### Task 1: Gradle project scaffold

**Files:**
- `plugins/itemembed/settings.gradle.kts`, `build.gradle.kts`, the `gradlew` wrapper (generated with Gradle 9.9.3
  downloaded to `.cache/gradle`);
- `src/main/resources/plugin.yml`, `src/main/resources/config.yml`;
- `src/main/kotlin/lt/tomexas/itemembed/ItemEmbedPlugin.kt` (an empty `JavaPlugin`);
- `.gitignore` (`build/`, `.gradle/`).

- [ ] `build.gradle.kts`:
  - plugins `kotlin("jvm") version "2.5.0"`;
  - repositories: mavenCentral, papermc (`https://repo.papermc.io/repository/maven-public/`), nexo
    (`https://repo.nexomc.com/releases/`);
  - `compileOnly` paper-api and nexo; test deps `kotlin("test")`, `org.junit.jupiter:junit-jupiter`;
  - `kotlin { jvmToolchain(25) }`;
  - `tasks.test { useJUnitPlatform() }`;
  - jar named `ItemEmbed-${version}.jar`;
  - a `deploy` task copying the jar to the server's plugins folder.
- [ ] `./gradlew build` succeeds. Commit.

### Task 2: rendering components → SNBT, manifest JSON, fingerprint (pure)

**Files:** `src/main/kotlin/lt/tomexas/itemembed/core/{Snbt.kt,Manifest.kt}`, tests in
`src/test/kotlin/lt/tomexas/itemembed/core/`.

**Produces:**
```kotlin
data class CustomModelData(val floats: List<Float>, val flags: List<Boolean>, val strings: List<String>, val colors: List<Int>)
data class RenderComponents(val itemModel: String? = null, val customModelData: CustomModelData? = null, val dyedColor: Int? = null,
    val equippableSlot: String? = null, val equippableAssetId: String? = null, val trimMaterial: String? = null,
    val trimPattern: String? = null, val glintOverride: Boolean? = null)
fun RenderComponents.toSnbt(): String   // "" when empty; e.g. {item_model:"nexo:hat",custom_model_data:{floats:[3.0f]}}
data class ManifestEntry(val id: String, val name: String?, val base: String, val components: String, val hidden: Boolean)
fun manifestJson(entries: List<ManifestEntry>): String   // {"version":1,"items":[...]} with JSON string escaping
fun fingerprint(packHash: String, manifestJson: String): String  // sha1 hex
```

- [ ] Tests:
  - each component kind renders exactly; strings in SNBT are escaped (quotes, backslashes);
  - an empty component set gives `""`;
  - the manifest JSON round-trips through a JSON parser (use `kotlinx`-free manual checks or the JDK's scripting
    APIs; compare to expected strings);
  - names with quotes and unicode are escaped;
  - the fingerprint changes when either input changes.
- [ ] Implement, `./gradlew test`, commit.

### Task 3: uploader (multipart, classification, retries)

**Files:** `core/Uploader.kt`, `core/Multipart.kt`, tests with a `com.sun.net.httpserver.HttpServer` fake.

**Produces:**
```kotlin
sealed interface UploadOutcome {
  data class Ok(val body: String) : UploadOutcome
  data class Rejected(val status: Int, val message: String) : UploadOutcome   // 400/401/403/413/other 4xx: no retry
  data class Failed(val reason: String) : UploadOutcome                      // after retries
}
class Uploader(apiUrl: String, packId: String, token: String, http: HttpClient = HttpClient.newHttpClient(),
               sleep: (Long) -> Unit = Thread::sleep, retryDelaysMs: List<Long> = listOf(5_000, 30_000, 120_000)) {
  fun upload(pack: ByteArray, manifestJson: String): UploadOutcome   // blocking; call off the main thread
}
fun multipartBody(boundary: String, parts: List<Triple<String /*name*/, String /*filename*/, Pair<String /*type*/, ByteArray>>>): ByteArray
```

- [ ] Tests against the fake server:
  - sends PUT to `/api/packs/<id>` with the Bearer header and both parts (the server parses the boundary);
  - 200 → Ok;
  - 403 → Rejected without retry (one request);
  - 503 twice then 200 → Ok after 2 sleeps of 5000/30000 (recorded by the fake `sleep`);
  - connection refused → Failed after 3 retries;
  - the token never appears in exception messages.
- [ ] Implement, test, commit.

### Task 4: icon client

**Files:** `core/IconClient.kt`, test.

**Produces:**
```kotlin
class IconFetchException(val status: Int, message: String) : RuntimeException(message)
class IconClient(apiUrl: String, packId: String, cacheSize: Int, http: HttpClient = HttpClient.newHttpClient()) {
  fun iconUrl(id: String, size: Int, components: String = ""): String   // normalizes id (adds nexo: for bare ids), clamps size 16..256
  fun fetch(id: String, size: Int, components: String = ""): CompletableFuture<ByteArray>
  fun invalidate(packHash: String)   // new pack: drop the cache
}
```

- [ ] Tests:
  - URL building: a bare id becomes `nexo:`, `minecraft:` ids are kept, size is clamped, components are encoded,
    `pack` is set;
  - fetch returns the bytes; a second fetch hits the cache (the fake counts requests);
  - `invalidate` with a new hash refetches;
  - 404 → `IconFetchException(404, …)`;
  - the LRU evicts beyond `cacheSize`.
- [ ] Implement, test, commit.

### Task 5: Bukkit layer (config, Nexo reading, sync, commands, API)

**Files:**
- `config/ItemEmbedConfig.kt` (pure parse/validate from a `Map`, plus a test);
- `nexo/NexoItemReader.kt` (`ItemBuilder` → `ManifestEntry` via Paper data components);
- `sync/SyncService.kt` (single-flight plus one queued run; uses the Bukkit scheduler for the main-thread gather
  and an async upload; keeps the last `SyncResult`);
- `api/ItemEmbedApi.kt` (interface plus implementation; registered in `ServicesManager`; `ItemEmbed.api`);
- `command/ItemEmbedCommand.kt` (`sync`, `status`, tab completion);
- `ItemEmbedPlugin.kt` (wiring and `NexoPostPackGenerateEvent` listener, one tick later).

- [ ] Config test: the token comes from the env override, else config; an empty token means disabled with a reason;
  a non-http URL is rejected; defaults apply.
- [ ] `SyncService` single-flight test, with fake gather and upload functions: two triggers during a run cause
  exactly one more run.
- [ ] Implement the Bukkit glue.
  - Nexo: `NexoItems.entries()`, `NexoItems.unexcludedItemNames()`, `ItemBuilder.build()`,
    `NexoPack.builtResourcePack()`.
  - Paper: `itemStack.getData(DataComponentTypes.ITEM_MODEL / CUSTOM_MODEL_DATA / DYED_COLOR / EQUIPPABLE /
    TRIM / ENCHANTMENT_GLINT_OVERRIDE)`; names via `PlainTextComponentSerializer`.
- [ ] `./gradlew build` passes. Commit.

### Task 6: integration against the real API, then deploy

- [ ] Integration test (JUnit, `@EnabledIfEnvironmentVariable(named = "ITEMEMBED_IT_API", ...)`): `Uploader` uploads
  a small fixture zip and manifest to a running API with an uploadable pack; then `GET /api/items?pack=<id>` lists
  the manifest id and its name; `IconClient.fetch` returns a PNG (it starts with `\x89PNG`).
- [ ] Run it against this repo's API started with an `e2e`-style uploadable pack and token.
- [ ] `./gradlew build deploy` copies the jar to `Paper 26.3/plugins`.
- [ ] Set up the user's API for the manual test: add `{ "id": "nexo-live", "upload": { "tokenEnv": "ITEMEMBED_TOKEN" } }`
  to `packs/packs.json`; the user restarts the API with the token and puts the same token plus `pack-id: nexo-live`
  in `plugins/ItemEmbed/config.yml`. Commit.
