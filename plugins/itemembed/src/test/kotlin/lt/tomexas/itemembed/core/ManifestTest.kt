package lt.tomexas.itemembed.core

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNotEquals

class SnbtTest {
    @Test
    fun `an item with no rendering components writes nothing`() {
        assertEquals("", RenderComponents().toSnbt())
    }

    @Test
    fun `each rendering component is written in the API's SNBT form`() {
        val c = RenderComponents(
            itemModel = "nexo:forest_hat",
            customModelData = CustomModelData(floats = listOf(3f, 2.5f), flags = listOf(true), strings = listOf("a\"b"), colors = listOf(0xff0000)),
            dyedColor = 0x3a7bd5,
            equippableSlot = "head",
            equippableAssetId = "nexo:forest",
            trimMaterial = "minecraft:gold",
            trimPattern = "minecraft:coast",
            glintOverride = true,
        )
        assertEquals(
            "{item_model:\"nexo:forest_hat\"," +
                "custom_model_data:{floats:[3.0f,2.5f],flags:[true],strings:[\"a\\\"b\"],colors:[16711680]}," +
                "dyed_color:3832789," +
                "equippable:{slot:\"head\",asset_id:\"nexo:forest\"}," +
                "trim:{material:\"minecraft:gold\",pattern:\"minecraft:coast\"}," +
                "enchantment_glint_override:true}",
            c.toSnbt(),
        )
    }

    @Test
    fun `empty custom model data lists are left out and equippable without an asset keeps the slot`() {
        val c = RenderComponents(customModelData = CustomModelData(floats = listOf(1f)), equippableSlot = "head")
        assertEquals("{custom_model_data:{floats:[1.0f]},equippable:{slot:\"head\"}}", c.toSnbt())
    }
}

class ManifestJsonTest {
    @Test
    fun `writes version 1 and every entry, escaping names`() {
        val json = manifestJson(
            listOf(
                ManifestEntry("nexo:forest_hat", "Forest \"Hat\" ✨", "minecraft:feather", "{custom_model_data:{floats:[3.0f]}}", false),
                ManifestEntry("nexo:cancel_icon", null, "minecraft:paper", "", true),
            ),
        )
        assertEquals(
            "{\"version\":1,\"items\":[" +
                "{\"id\":\"nexo:forest_hat\",\"name\":\"Forest \\\"Hat\\\" ✨\",\"base\":\"minecraft:feather\",\"components\":\"{custom_model_data:{floats:[3.0f]}}\",\"hidden\":false}," +
                "{\"id\":\"nexo:cancel_icon\",\"base\":\"minecraft:paper\",\"components\":\"\",\"hidden\":true}]}",
            json,
        )
    }

    @Test
    fun `escapes control characters and backslashes`() {
        val json = manifestJson(listOf(ManifestEntry("a:b", "line\nbreak\\slash", "minecraft:stick", "", false)))
        assertEquals(true, json.contains("\"name\":\"line\\nbreak\\\\slash\""))
    }

    @Test
    fun `the fingerprint changes with the pack or the manifest`() {
        val a = fingerprint("hash1", "{}")
        assertEquals(40, a.length)
        assertNotEquals(a, fingerprint("hash2", "{}"))
        assertNotEquals(a, fingerprint("hash1", "{\"x\":1}"))
        assertEquals(a, fingerprint("hash1", "{}"))
    }

    @Test
    fun `writes placed furniture forms`() {
        val json = manifestJson(listOf(ManifestEntry("nexo:chair", "Chair", "minecraft:paper", "{item_model:\"nexo:chair\"}", false,
            Placed("{item_model:\"nexo:chair_placed\"}", "fixed", listOf(1f, 1f, 1f), listOf(0f, 0.5f, 0f)))))
        assertEquals(true, json.contains(",\"placed\":{\"components\":\"{item_model:\\\"nexo:chair_placed\\\"}\",\"display\":\"fixed\",\"scale\":[1.0,1.0,1.0],\"translation\":[0.0,0.5,0.0]}"))
    }

    @Test
    fun `NONE has no display context and falls back to fixed`() {
        assertEquals("fixed", displayContextOf("NONE"))
        assertEquals("fixed", displayContextOf("FIXED"))
        assertEquals("thirdperson_righthand", displayContextOf("THIRDPERSON_RIGHTHAND"))
        assertEquals("gui", displayContextOf("GUI"))
    }

    @Test
    fun `placed is sendable only with finite values within 16`() {
        fun p(s: Float) = Placed("", "fixed", listOf(s, 1f, 1f), listOf(0f, 0f, 0f))
        assertEquals(true, p(16f).isSendable())
        assertEquals(false, p(17f).isSendable())
        assertEquals(false, p(-17f).isSendable())
        assertEquals(false, p(Float.NaN).isSendable())
        assertEquals(false, p(Float.POSITIVE_INFINITY).isSendable())
        assertEquals(false, Placed("", translation = listOf(0f, 20f, 0f)).isSendable())
    }
}

class PlacedOrNullTest {
    private val one = listOf(1f, 1f, 1f)
    private val zero = listOf(0f, 0f, 0f)

    @Test
    fun `the default look is no placed form`() {
        assertEquals(null, placedOrNull("{a:1}", "{a:1}", "fixed", one, zero))
    }

    @Test
    fun `different components make a placed form`() {
        assertEquals(Placed("{b:2}", "fixed", one, zero), placedOrNull("{b:2}", "{a:1}", "fixed", one, zero))
    }

    @Test
    fun `a non-default display, scale or translation makes a placed form`() {
        assertNotEquals(null, placedOrNull("{a:1}", "{a:1}", "gui", one, zero))
        assertNotEquals(null, placedOrNull("{a:1}", "{a:1}", "fixed", listOf(2f, 1f, 1f), zero))
        assertNotEquals(null, placedOrNull("{a:1}", "{a:1}", "fixed", one, listOf(0f, 0.5f, 0f)))
    }
}
