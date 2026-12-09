package lt.tomexas.itemembed.core

import com.sun.net.httpserver.HttpServer
import java.net.InetSocketAddress
import java.util.concurrent.CopyOnWriteArrayList
import java.util.concurrent.ExecutionException
import kotlin.test.AfterTest
import kotlin.test.Test
import kotlin.test.assertContentEquals
import kotlin.test.assertEquals
import kotlin.test.assertFailsWith
import kotlin.test.assertIs

class IconClientTest {
    private val requests = CopyOnWriteArrayList<String>()
    private val server = HttpServer.create(InetSocketAddress("127.0.0.1", 0), 0).apply {
        createContext("/") { ex ->
            val uri = ex.requestURI.toString()
            requests += uri
            if (uri.contains("missing")) {
                val body = "{\"code\":\"UNKNOWN_ITEM\",\"message\":\"no item nexo:missing\"}".toByteArray()
                ex.sendResponseHeaders(404, body.size.toLong())
                ex.responseBody.use { it.write(body) }
            } else {
                val body = byteArrayOf(0x89.toByte(), 'P'.code.toByte(), 'N'.code.toByte(), 'G'.code.toByte(), requests.size.toByte())
                ex.responseHeaders.add("Content-Type", "image/png")
                ex.sendResponseHeaders(200, body.size.toLong())
                ex.responseBody.use { it.write(body) }
            }
        }
        start()
    }
    private val api = "http://127.0.0.1:${server.address.port}/"

    @AfterTest
    fun stop() = server.stop(0)

    @Test
    fun `builds icon URLs with a normalized id, clamped size, encoded components and the pack`() {
        val c = IconClient(api, "nexo-live", 8)
        val base = api.trimEnd('/')
        assertEquals("$base/api/item/nexo:forest_hat/icon.png?pack=nexo-live&size=64", c.iconUrl("forest_hat", 64))
        assertEquals("$base/api/item/minecraft:stone/icon.png?pack=nexo-live&size=16", c.iconUrl("minecraft:stone", 2))
        assertEquals("$base/api/item/nexo:a/icon.png?pack=nexo-live&size=256", c.iconUrl("nexo:a", 9000))
        assertEquals(
            "$base/api/item/minecraft:leather_helmet/icon.png?pack=nexo-live&size=32&components=%7Bdyed_color%3A255%7D",
            c.iconUrl("minecraft:leather_helmet", 32, "{dyed_color:255}"),
        )
    }

    @Test
    fun `fetches bytes once and serves repeats from the cache until the pack changes`() {
        val c = IconClient(api, "nexo", 8)
        val first = c.fetch("hat", 64).get()
        assertContentEquals(byteArrayOf(0x89.toByte(), 'P'.code.toByte(), 'N'.code.toByte(), 'G'.code.toByte(), 1), first)
        assertContentEquals(first, c.fetch("nexo:hat", 64).get())
        assertEquals(1, requests.size)

        c.invalidate("hash-a")
        c.fetch("hat", 64).get()
        assertEquals(2, requests.size)
        c.invalidate("hash-a") // same pack: the cache stays
        c.fetch("hat", 64).get()
        assertEquals(2, requests.size)
    }

    @Test
    fun `a missing item fails with the status and the API's message`() {
        val e = assertFailsWith<ExecutionException> { IconClient(api, "nexo", 8).fetch("missing", 64).get() }
        val cause = assertIs<IconFetchException>(e.cause)
        assertEquals(404, cause.status)
        assertEquals("no item nexo:missing", cause.message)
    }

    @Test
    fun `the cache keeps only the most recently used icons`() {
        val c = IconClient(api, "nexo", 2)
        c.fetch("a", 64).get()
        c.fetch("b", 64).get()
        c.fetch("a", 64).get() // a is now the most recent
        c.fetch("c", 64).get() // evicts b
        assertEquals(3, requests.size)
        c.fetch("a", 64).get()
        assertEquals(3, requests.size)
        c.fetch("b", 64).get()
        assertEquals(4, requests.size)
    }
}
