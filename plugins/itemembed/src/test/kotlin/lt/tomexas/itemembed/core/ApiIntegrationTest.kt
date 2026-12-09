package lt.tomexas.itemembed.core

import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable
import java.io.ByteArrayOutputStream
import java.net.URI
import java.net.http.HttpClient
import java.net.http.HttpRequest
import java.net.http.HttpResponse
import java.util.zip.ZipEntry
import java.util.zip.ZipOutputStream
import kotlin.test.Test
import kotlin.test.assertContentEquals
import kotlin.test.assertIs
import kotlin.test.assertTrue

/**
 * Talks to a running item API with an uploadable pack. Set ITEMEMBED_IT_API (e.g. http://localhost:3000),
 * ITEMEMBED_IT_PACK (default nexo-live) and ITEMEMBED_TOKEN (that pack's token).
 */
@EnabledIfEnvironmentVariable(named = "ITEMEMBED_IT_API", matches = "https?://.+")
class ApiIntegrationTest {
    private val api = System.getenv("ITEMEMBED_IT_API")
    private val pack = System.getenv("ITEMEMBED_IT_PACK")?.ifEmpty { null } ?: "nexo-live"
    private val token = System.getenv("ITEMEMBED_TOKEN") ?: ""

    private fun fixtureZip(): ByteArray {
        val out = ByteArrayOutputStream()
        ZipOutputStream(out).use { zip ->
            zip.putNextEntry(ZipEntry("pack.mcmeta"))
            zip.write("{\"pack\":{\"pack_format\":75,\"description\":\"ItemEmbed integration test\"}}".toByteArray())
            zip.closeEntry()
            zip.putNextEntry(ZipEntry("assets/itest/models/item/wand.json"))
            zip.write("{\"parent\":\"minecraft:item/handheld\",\"textures\":{\"layer0\":\"minecraft:item/blaze_rod\"}}".toByteArray())
            zip.closeEntry()
        }
        return out.toByteArray()
    }

    @Test
    fun `uploads a pack and manifest, lists the item by name and renders its icon`() {
        val manifest = manifestJson(
            listOf(
                ManifestEntry("nexo:it_wand", "Integration Wand", "minecraft:blaze_rod", RenderComponents(glintOverride = true).toSnbt(), false),
            ),
        )
        val outcome = Uploader(api, pack, token, retryDelaysMs = emptyList()).upload(fixtureZip(), manifest)
        assertIs<UploadOutcome.Ok>(outcome, "upload: $outcome")

        val http = HttpClient.newHttpClient()
        val items = http.send(HttpRequest.newBuilder(URI.create("${api.trimEnd('/')}/api/items?pack=$pack")).build(), HttpResponse.BodyHandlers.ofString()).body()
        assertTrue(items.contains("\"nexo:it_wand\""), items.take(500))
        assertTrue(items.contains("Integration Wand"), items.take(500))

        val png = IconClient(api, pack, 4).fetch("it_wand", 64).get()
        assertContentEquals(byteArrayOf(0x89.toByte(), 'P'.code.toByte(), 'N'.code.toByte(), 'G'.code.toByte()), png.copyOfRange(0, 4))
    }
}
