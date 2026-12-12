package lt.tomexas.itemembed.core

import com.sun.net.httpserver.HttpServer
import java.net.InetSocketAddress
import java.util.concurrent.CopyOnWriteArrayList
import kotlin.test.AfterTest
import kotlin.test.Test
import kotlin.test.assertContentEquals
import kotlin.test.assertEquals
import kotlin.test.assertIs
import kotlin.test.assertNull

class SceneUploaderTest {
    private data class Seen(val method: String, val path: String, val query: String?, val auth: String?, val contentType: String?, val body: ByteArray)

    private val seen = CopyOnWriteArrayList<Seen>()
    private val statuses = ArrayDeque<Int>()
    private val server = HttpServer.create(InetSocketAddress("127.0.0.1", 0), 0).apply {
        createContext("/") { ex ->
            seen += Seen(ex.requestMethod, ex.requestURI.path, ex.requestURI.query, ex.requestHeaders.getFirst("Authorization"), ex.requestHeaders.getFirst("Content-Type"), ex.requestBody.readAllBytes())
            val status = statuses.removeFirstOrNull() ?: 200
            val body = when {
                status != 200 -> "{\"code\":\"BAD_SCENE\",\"message\":\"reason $status\"}"
                ex.requestMethod == "GET" -> "{\"pack\":\"nexo\",\"scenes\":[{\"name\":\"arena\",\"size\":[1,1,1],\"blocks\":1},{\"name\":\"spawn\",\"size\":[9,2,9],\"blocks\":81}]}"
                else -> "{\"name\":\"spawn\",\"size\":[9,2,9],\"blocks\":81,\"warnings\":[\"unknown block nexo:x: not drawn\"]}"
            }
            ex.sendResponseHeaders(status, body.length.toLong())
            ex.responseBody.use { it.write(body.toByteArray()) }
        }
        start()
    }
    private val api = "http://127.0.0.1:${server.address.port}"
    private val sleeps = mutableListOf<Long>()
    private fun uploader() = SceneUploader(api, "nexo", "tok-123", sleep = { sleeps += it })

    @AfterTest
    fun stop() = server.stop(0)

    @Test
    fun `PUTs the schematic bytes with the bearer token`() {
        val outcome = uploader().upload("spawn", byteArrayOf(1, 2, 3))
        assertIs<UploadOutcome.Ok>(outcome)
        val req = seen.single()
        assertEquals("PUT", req.method)
        assertEquals("/api/packs/nexo/scenes/spawn", req.path)
        assertEquals("Bearer tok-123", req.auth)
        assertEquals("application/octet-stream", req.contentType)
        assertContentEquals(byteArrayOf(1, 2, 3), req.body)
        assertEquals("9×2×9, 81 blocks; unknown block nexo:x: not drawn", describeSceneReply(outcome.body))
    }

    @Test
    fun `sends the facing the scene was saved with, and none when there is none`() {
        uploader().upload("spawn", byteArrayOf(1), facing = 90f)
        assertEquals("facing=90.0", seen.last().query)
        uploader().upload("spawn", byteArrayOf(1), facing = 271.25f)
        assertEquals("facing=271.3", seen.last().query)
        uploader().upload("spawn", byteArrayOf(1))
        assertNull(seen.last().query)
    }

    @Test
    fun `deletes a scene with the bearer token, and an unknown one is refused, not retried`() {
        assertIs<UploadOutcome.Ok>(uploader().delete("spawn"))
        val req = seen.single()
        assertEquals("DELETE", req.method)
        assertEquals("/api/packs/nexo/scenes/spawn", req.path)
        assertEquals("Bearer tok-123", req.auth)
        seen.clear()
        statuses.addLast(404)
        assertIs<UploadOutcome.Rejected>(uploader().delete("nope"))
        assertEquals(1, seen.size)
    }

    @Test
    fun `refusals are not retried, server errors are`() {
        statuses.addLast(400)
        val refused = uploader().upload("spawn", byteArrayOf(1))
        assertIs<UploadOutcome.Rejected>(refused)
        assertEquals("reason 400", refused.message)
        seen.clear()
        statuses.addAll(listOf(500, 500))
        assertIs<UploadOutcome.Ok>(uploader().upload("spawn", byteArrayOf(1)))
        assertEquals(3, seen.size)
        assertEquals(listOf(5_000L, 30_000L), sleeps)
    }

    @Test
    fun `warnings may contain brackets and escaped quotes`() {
        val body = """{"name":"s","size":[1,2,3],"blocks":4,"warnings":["unknown block minecraft:oak_stairs[facing=north]: not drawn","say \"hi\" c:\\x"]}"""
        assertEquals("1×2×3, 4 blocks; unknown block minecraft:oak_stairs[facing=north]: not drawn; say \"hi\" c:\\x", describeSceneReply(body))
        assertEquals("1×2×3, 4 blocks", describeSceneReply("""{"name":"s","size":[1,2,3],"blocks":4,"warnings":[]}"""))
    }

    @Test
    fun `lists the pack's scenes, null when the API cannot be reached`() {
        assertEquals(listOf("arena", "spawn"), uploader().list())
        assertEquals("pack=nexo", seen.single().query)
        assertNull(SceneUploader("http://127.0.0.1:1", "nexo", "tok-123").list()) // nothing listens on port 1
    }
}
