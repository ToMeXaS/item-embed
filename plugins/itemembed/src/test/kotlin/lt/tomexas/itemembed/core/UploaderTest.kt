package lt.tomexas.itemembed.core

import com.sun.net.httpserver.HttpServer
import java.net.InetSocketAddress
import java.util.concurrent.CopyOnWriteArrayList
import kotlin.test.AfterTest
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertIs
import kotlin.test.assertTrue

class UploaderTest {
    private data class Seen(val method: String, val path: String, val auth: String?, val contentType: String?, val body: ByteArray)

    private val seen = CopyOnWriteArrayList<Seen>()
    private val statuses = ArrayDeque<Int>()
    private val server = HttpServer.create(InetSocketAddress("127.0.0.1", 0), 0).apply {
        createContext("/") { ex ->
            seen += Seen(ex.requestMethod, ex.requestURI.path, ex.requestHeaders.getFirst("Authorization"), ex.requestHeaders.getFirst("Content-Type"), ex.requestBody.readAllBytes())
            val status = statuses.removeFirstOrNull() ?: 200
            val body = if (status == 200) "{\"id\":\"nexo\",\"hash\":\"h\",\"items\":3,\"manifestItems\":2}" else "{\"code\":\"X\",\"message\":\"reason $status\"}"
            ex.sendResponseHeaders(status, body.length.toLong())
            ex.responseBody.use { it.write(body.toByteArray()) }
        }
        start()
    }
    private val api = "http://127.0.0.1:${server.address.port}"
    private val sleeps = mutableListOf<Long>()
    private fun uploader(token: String = "tok-123") = Uploader(api, "nexo", token, sleep = { sleeps += it })

    @AfterTest
    fun stop() = server.stop(0)

    @Test
    fun `PUTs the pack and manifest as multipart with the bearer token`() {
        val outcome = uploader().upload(byteArrayOf(1, 2, 3), "{\"version\":1,\"items\":[]}")
        assertIs<UploadOutcome.Ok>(outcome)
        val req = seen.single()
        assertEquals("PUT", req.method)
        assertEquals("/api/packs/nexo", req.path)
        assertEquals("Bearer tok-123", req.auth)
        val boundary = req.contentType!!.substringAfter("boundary=")
        val text = String(req.body, Charsets.ISO_8859_1)
        assertTrue(req.contentType!!.startsWith("multipart/form-data"))
        assertTrue(text.contains("--$boundary\r\nContent-Disposition: form-data; name=\"pack\"; filename=\"pack.zip\"\r\nContent-Type: application/zip\r\n\r\n\u0001\u0002\u0003\r\n"))
        assertTrue(text.contains("name=\"manifest\"; filename=\"manifest.json\"\r\nContent-Type: application/json\r\n\r\n{\"version\":1,\"items\":[]}\r\n"))
        assertTrue(text.endsWith("--$boundary--\r\n"))
    }

    @Test
    fun `client errors are reported with the API's message and not retried`() {
        for (status in listOf(400, 401, 403, 413)) {
            seen.clear()
            statuses.addLast(status)
            val outcome = uploader().upload(byteArrayOf(1), "{}")
            assertIs<UploadOutcome.Rejected>(outcome)
            assertEquals(status, outcome.status)
            assertEquals("reason $status", outcome.message)
            assertEquals(1, seen.size)
        }
        assertTrue(sleeps.isEmpty())
    }

    @Test
    fun `server errors are retried after 5s and 30s`() {
        statuses.addAll(listOf(503, 502))
        assertIs<UploadOutcome.Ok>(uploader().upload(byteArrayOf(1), "{}"))
        assertEquals(3, seen.size)
        assertEquals(listOf(5_000L, 30_000L), sleeps)
    }

    @Test
    fun `an unreachable API fails after three retries, without the token in the reason`() {
        server.stop(0)
        val outcome = Uploader("http://127.0.0.1:1", "nexo", "super-secret", sleep = { sleeps += it }).upload(byteArrayOf(1), "{}")
        assertIs<UploadOutcome.Failed>(outcome)
        assertEquals(listOf(5_000L, 30_000L, 120_000L), sleeps)
        assertFalse(outcome.reason.contains("super-secret"))
    }
}
