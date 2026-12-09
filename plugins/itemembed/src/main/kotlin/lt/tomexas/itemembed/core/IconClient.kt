package lt.tomexas.itemembed.core

import java.net.URI
import java.net.URLEncoder
import java.net.http.HttpClient
import java.net.http.HttpRequest
import java.net.http.HttpResponse
import java.time.Duration
import java.util.concurrent.CompletableFuture

/** The API answered something other than 200 for an icon. */
class IconFetchException(val status: Int, message: String) : RuntimeException(message)

/**
 * Fetches item icon PNGs from the item API, keeping the most recent `cacheSize` of them. Bare ids are Nexo ids
 * (`forest_hat` → `nexo:forest_hat`).
 */
class IconClient(
    apiUrl: String,
    private val packId: String,
    private val cacheSize: Int,
    private val http: HttpClient = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(10)).build(),
) {
    private val base = apiUrl.trimEnd('/')
    private var packHash: String? = null
    private val cache = object : LinkedHashMap<String, ByteArray>(16, 0.75f, true) {
        override fun removeEldestEntry(eldest: MutableMap.MutableEntry<String, ByteArray>) = size > cacheSize
    }

    private fun normalize(id: String) = if (id.contains(':')) id.lowercase() else "nexo:${id.lowercase()}"

    fun iconUrl(id: String, size: Int, components: String = ""): String {
        val q = buildString {
            append("pack=").append(URLEncoder.encode(packId, Charsets.UTF_8))
            append("&size=").append(size.coerceIn(16, 256))
            if (components.isNotEmpty()) append("&components=").append(URLEncoder.encode(components, Charsets.UTF_8))
        }
        return "$base/api/item/${normalize(id)}/icon.png?$q"
    }

    fun fetch(id: String, size: Int, components: String = ""): CompletableFuture<ByteArray> {
        val url = iconUrl(id, size, components)
        synchronized(cache) { cache[url] }?.let { return CompletableFuture.completedFuture(it) }
        val hashAtStart = synchronized(cache) { packHash }
        val request = HttpRequest.newBuilder(URI.create(url)).timeout(Duration.ofSeconds(30)).GET().build()
        return http.sendAsync(request, HttpResponse.BodyHandlers.ofByteArray()).thenApply { res ->
            if (res.statusCode() != 200) throw IconFetchException(res.statusCode(), apiMessage(String(res.body())))
            val bytes = res.body()
            // an icon fetched while the pack changed may be stale: hand it out but don't keep it
            synchronized(cache) { if (packHash == hashAtStart && cacheSize > 0) cache[url] = bytes }
            bytes
        }
    }

    /** A pack was uploaded: drop cached icons if it differs from the last one. */
    fun invalidate(packHash: String) = synchronized(cache) {
        if (this.packHash != packHash) {
            this.packHash = packHash
            cache.clear()
        }
    }
}
