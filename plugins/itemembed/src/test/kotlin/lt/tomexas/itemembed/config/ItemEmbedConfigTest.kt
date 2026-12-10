package lt.tomexas.itemembed.config

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFailsWith
import kotlin.test.assertFalse
import kotlin.test.assertNotNull
import kotlin.test.assertNull
import kotlin.test.assertTrue

class ItemEmbedConfigTest {
    @Test
    fun `defaults apply to missing keys`() {
        val c = ItemEmbedConfig.parse(emptyMap(), emptyMap())
        assertEquals("http://localhost:3000", c.apiUrl)
        assertEquals("nexo", c.packId)
        assertTrue(c.autoSync)
        assertEquals(512, c.iconCacheSize)
    }

    @Test
    fun `the environment token wins over the config one`() {
        val values = mapOf("upload-token" to "from-config", "api-url" to "https://items.example.com/")
        assertEquals("from-config", ItemEmbedConfig.parse(values, emptyMap()).uploadToken)
        val c = ItemEmbedConfig.parse(values, mapOf("ITEMEMBED_TOKEN" to "from-env"))
        assertEquals("from-env", c.uploadToken)
        assertEquals("https://items.example.com", c.apiUrl)
        assertNull(c.disabledReason)
    }

    @Test
    fun `no token disables uploads with a reason`() {
        val c = ItemEmbedConfig.parse(mapOf("upload-token" to "  "), mapOf("ITEMEMBED_TOKEN" to ""))
        assertNull(c.uploadToken)
        assertNotNull(c.disabledReason)
    }

    @Test
    fun `bad urls and pack ids are rejected`() {
        assertFailsWith<IllegalArgumentException> { ItemEmbedConfig.parse(mapOf("api-url" to "localhost:3000"), emptyMap()) }
        assertFailsWith<IllegalArgumentException> { ItemEmbedConfig.parse(mapOf("pack-id" to "Bad Id"), emptyMap()) }
    }

    @Test
    fun `scene-dir is optional, blank means none`() {
        assertEquals(null, ItemEmbedConfig.parse(mapOf("upload-token" to "t"), emptyMap()).sceneDir)
        assertEquals(null, ItemEmbedConfig.parse(mapOf("upload-token" to "t", "scene-dir" to "  "), emptyMap()).sceneDir)
        assertEquals("builds", ItemEmbedConfig.parse(mapOf("upload-token" to "t", "scene-dir" to "builds"), emptyMap()).sceneDir)
    }

    @Test
    fun `the token never shows in toString`() {
        assertFalse(ItemEmbedConfig.parse(mapOf("upload-token" to "s3cret"), emptyMap()).toString().contains("s3cret"))
    }
}
