package lt.tomexas.itemembed.core

import java.io.ByteArrayOutputStream
import java.net.URI
import java.net.http.HttpClient
import java.net.http.HttpRequest
import java.net.http.HttpResponse
import java.time.Duration
import java.util.UUID

/** How an upload ended. */
sealed interface UploadOutcome {
    /** The API took it; `body` is its JSON reply (id, hash, item counts). */
    data class Ok(val body: String) : UploadOutcome

    /** The API refused it (wrong token, bad pack or manifest, too large…): retrying would not help. */
    data class Rejected(val status: Int, val message: String) : UploadOutcome

    /** The API could not be reached or kept failing, after all retries. */
    data class Failed(val reason: String) : UploadOutcome
}

/** One multipart/form-data file part. */
data class FilePart(val name: String, val filename: String, val contentType: String, val bytes: ByteArray)

/** A multipart/form-data body with the given boundary. */
fun multipartBody(boundary: String, parts: List<FilePart>): ByteArray {
    val out = ByteArrayOutputStream()
    for (p in parts) {
        out.write("--$boundary\r\nContent-Disposition: form-data; name=\"${p.name}\"; filename=\"${p.filename}\"\r\nContent-Type: ${p.contentType}\r\n\r\n".toByteArray())
        out.write(p.bytes)
        out.write("\r\n".toByteArray())
    }
    out.write("--$boundary--\r\n".toByteArray())
    return out.toByteArray()
}

/** The API's error message from its `{ code, message }` JSON, or the raw body. */
internal fun apiMessage(body: String): String =
    Regex("\"message\"\\s*:\\s*\"((?:\\\\.|[^\"\\\\])*)\"").find(body)?.groupValues?.get(1)?.replace("\\\"", "\"") ?: body.take(300)

/**
 * Sends `request`, retrying connection errors and 5xx answers after each of `retryDelaysMs`. 4xx answers are final:
 * retrying a refusal would not help.
 */
internal fun sendWithRetries(http: HttpClient, request: HttpRequest, sleep: (Long) -> Unit, retryDelaysMs: List<Long>): UploadOutcome {
    var lastFailure = ""
    for (attempt in 0..retryDelaysMs.size) {
        if (attempt > 0) sleep(retryDelaysMs[attempt - 1])
        try {
            val res = http.send(request, HttpResponse.BodyHandlers.ofString())
            when (res.statusCode()) {
                200 -> return UploadOutcome.Ok(res.body())
                in 400..499 -> return UploadOutcome.Rejected(res.statusCode(), apiMessage(res.body()))
                else -> lastFailure = "the API answered ${res.statusCode()}: ${apiMessage(res.body())}"
            }
        } catch (e: Exception) {
            // never include the request (it carries the token); the exception type and message are enough
            lastFailure = "${e.javaClass.simpleName}: ${e.message ?: "no details"}"
        }
    }
    return UploadOutcome.Failed(lastFailure)
}

/**
 * Uploads a pack and its item manifest to the item API (PUT /api/packs/{packId}). Blocking: call it off the main
 * thread. Connection errors and 5xx answers are retried after each of `retryDelaysMs`; refusals (4xx) are not.
 */
class Uploader(
    apiUrl: String,
    private val packId: String,
    private val token: String,
    private val http: HttpClient = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(10)).build(),
    private val sleep: (Long) -> Unit = Thread::sleep,
    private val retryDelaysMs: List<Long> = listOf(5_000, 30_000, 120_000),
) {
    private val base = apiUrl.trimEnd('/')

    fun upload(pack: ByteArray, manifestJson: String): UploadOutcome {
        val boundary = "itemembed-${UUID.randomUUID()}"
        val body = multipartBody(
            boundary,
            listOf(
                FilePart("pack", "pack.zip", "application/zip", pack),
                FilePart("manifest", "manifest.json", "application/json", manifestJson.toByteArray()),
            ),
        )
        val request = HttpRequest.newBuilder(URI.create("$base/api/packs/$packId"))
            .timeout(Duration.ofMinutes(2))
            .header("Authorization", "Bearer $token")
            .header("Content-Type", "multipart/form-data; boundary=$boundary")
            .PUT(HttpRequest.BodyPublishers.ofByteArray(body))
            .build()

        return sendWithRetries(http, request, sleep, retryDelaysMs)
    }
}
