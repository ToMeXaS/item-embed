package lt.tomexas.itemembed.core

import java.net.URI
import java.net.URLEncoder
import java.net.http.HttpClient
import java.net.http.HttpRequest
import java.net.http.HttpResponse
import java.time.Duration
import java.util.Locale

/**
 * Uploads WorldEdit/FAWE schematics as playground scenes (PUT /api/packs/{packId}/scenes/{name}) and lists them.
 * Blocking: call it off the main thread. Retries like [Uploader].
 */
class SceneUploader(
    apiUrl: String,
    private val packId: String,
    private val token: String,
    private val http: HttpClient = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(10)).build(),
    private val sleep: (Long) -> Unit = Thread::sleep,
    private val retryDelaysMs: List<Long> = listOf(5_000, 30_000, 120_000),
) {
    private val base = apiUrl.trimEnd('/')

    /** [facing]: the uploader's yaw (see [SceneFacing]), sent as ?facing= to the tenth of a degree; null sends none. */
    fun upload(name: String, schem: ByteArray, facing: Float? = null): UploadOutcome {
        require(SchematicFiles.NAME.matches(name)) { "bad scene name \"$name\"" }
        val query = facing?.let { "?facing=" + String.format(Locale.ROOT, "%.1f", it) }.orEmpty()
        val request = HttpRequest.newBuilder(URI.create("$base/api/packs/$packId/scenes/$name$query"))
            .timeout(Duration.ofMinutes(2))
            .header("Authorization", "Bearer $token")
            .header("Content-Type", "application/octet-stream")
            .PUT(HttpRequest.BodyPublishers.ofByteArray(schem))
            .build()
        return sendWithRetries(http, request, sleep, retryDelaysMs)
    }

    /** Deletes a scene (DELETE /api/packs/{packId}/scenes/{name}); an unknown one comes back [UploadOutcome.Rejected]. */
    fun delete(name: String): UploadOutcome {
        require(SchematicFiles.NAME.matches(name)) { "bad scene name \"$name\"" }
        val request = HttpRequest.newBuilder(URI.create("$base/api/packs/$packId/scenes/$name"))
            .timeout(Duration.ofSeconds(30))
            .header("Authorization", "Bearer $token")
            .DELETE()
            .build()
        return sendWithRetries(http, request, sleep, retryDelaysMs)
    }

    /** The pack's scene names, or null when the API cannot be reached or refuses. */
    fun list(): List<String>? = try {
        val request = HttpRequest.newBuilder(URI.create("$base/api/scenes?pack=${URLEncoder.encode(packId, Charsets.UTF_8)}"))
            .timeout(Duration.ofSeconds(15))
            .GET()
            .build()
        val res = http.send(request, HttpResponse.BodyHandlers.ofString())
        if (res.statusCode() != 200) null
        else Regex("\"name\"\\s*:\\s*\"([^\"]+)\"").findAll(res.body()).map { it.groupValues[1] }.toList()
    } catch (_: Exception) {
        null
    }
}

/** "9×2×9, 81 blocks" from an upload reply, each warning appended after "; ". */
fun describeSceneReply(body: String): String {
    val size = Regex("\"size\"\\s*:\\s*\\[\\s*(\\d+)\\s*,\\s*(\\d+)\\s*,\\s*(\\d+)\\s*]").find(body)?.groupValues?.drop(1)?.joinToString("×")
    val blocks = Regex("\"blocks\"\\s*:\\s*(\\d+)").find(body)?.groupValues?.get(1)
    val warnings = Regex("\"warnings\"\\s*:\\s*\\[((?:\\s*\"(?:\\\\.|[^\"\\\\])*\"\\s*,?)*)\\s*]").find(body)?.groupValues?.get(1)
        ?.let { list ->
            Regex("\"((?:\\\\.|[^\"\\\\])*)\"").findAll(list)
                .map { it.groupValues[1].replace("\\\"", "\"").replace("\\\\", "\\") }.toList()
        }
        .orEmpty()
    return (listOf("${size ?: "?"}, ${blocks ?: "?"} blocks") + warnings).joinToString("; ")
}
