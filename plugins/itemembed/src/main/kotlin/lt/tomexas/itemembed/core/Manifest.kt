package lt.tomexas.itemembed.core

import java.security.MessageDigest

/** An item's custom_model_data component (1.21.4+): lists by type, empty when unused. */
data class CustomModelData(
    val floats: List<Float> = emptyList(),
    val flags: List<Boolean> = emptyList(),
    val strings: List<String> = emptyList(),
    val colors: List<Int> = emptyList(),
)

/** The item components that change how an item looks, i.e. what the item API needs to render it. */
data class RenderComponents(
    val itemModel: String? = null,
    val customModelData: CustomModelData? = null,
    val dyedColor: Int? = null,
    val equippableSlot: String? = null,
    val equippableAssetId: String? = null,
    val trimMaterial: String? = null,
    val trimPattern: String? = null,
    val glintOverride: Boolean? = null,
)

private fun snbtString(s: String): String = buildString {
    append('"')
    for (ch in s) when (ch) {
        '"' -> append("\\\"")
        '\\' -> append("\\\\")
        else -> append(ch)
    }
    append('"')
}

private fun snbtFloat(f: Float): String = "${if (f == Math.floor(f.toDouble()).toFloat() && !f.isInfinite()) "${f.toLong()}.0" else f.toString()}f"

/** SNBT the item API reads as `components` ("" when nothing affects rendering). */
fun RenderComponents.toSnbt(): String {
    val parts = mutableListOf<String>()
    itemModel?.let { parts += "item_model:${snbtString(it)}" }
    customModelData?.let { cmd ->
        val lists = buildList {
            if (cmd.floats.isNotEmpty()) add("floats:[${cmd.floats.joinToString(",") { snbtFloat(it) }}]")
            if (cmd.flags.isNotEmpty()) add("flags:[${cmd.flags.joinToString(",")}]")
            if (cmd.strings.isNotEmpty()) add("strings:[${cmd.strings.joinToString(",") { snbtString(it) }}]")
            if (cmd.colors.isNotEmpty()) add("colors:[${cmd.colors.joinToString(",")}]")
        }
        if (lists.isNotEmpty()) parts += "custom_model_data:{${lists.joinToString(",")}}"
    }
    dyedColor?.let { parts += "dyed_color:$it" }
    equippableSlot?.let { slot ->
        parts += "equippable:{slot:${snbtString(slot)}${equippableAssetId?.let { ",asset_id:${snbtString(it)}" } ?: ""}}"
    }
    if (trimMaterial != null && trimPattern != null) parts += "trim:{material:${snbtString(trimMaterial)},pattern:${snbtString(trimPattern)}}"
    glintOverride?.let { parts += "enchantment_glint_override:$it" }
    return if (parts.isEmpty()) "" else "{${parts.joinToString(",")}}"
}

/** One custom item for the API's item manifest. */
data class ManifestEntry(val id: String, val name: String?, val base: String, val components: String, val hidden: Boolean, val placed: Placed? = null)

/** How a furniture item looks once placed: its placed item's components and display transform. */
data class Placed(
    val components: String,
    val display: String = "fixed",
    val scale: List<Float> = listOf(1f, 1f, 1f),
    val translation: List<Float> = listOf(0f, 0f, 0f),
)

/** Whether the API will accept this: every scale and translation value finite and within 16. */
fun Placed.isSendable(): Boolean = (scale + translation).all { it.isFinite() && Math.abs(it) <= 16f }

/** The placed form, or null when it looks the same as the item itself (same components, fixed display, unit scale, no offset). */
fun placedOrNull(placedComponents: String, ownComponents: String, display: String, scale: List<Float>, translation: List<Float>): Placed? {
    val defaultLook = placedComponents == ownComponents && display == "fixed" && scale == listOf(1f, 1f, 1f) && translation == listOf(0f, 0f, 0f)
    return if (defaultLook) null else Placed(placedComponents, display, scale, translation)
}

/** The API display context for an ItemDisplayTransform name; NONE has no context, so it renders as fixed. */
fun displayContextOf(name: String): String = name.lowercase().let { if (it == "none") "fixed" else it }

private fun jsonString(s: String): String = buildString {
    append('"')
    for (ch in s) when {
        ch == '"' -> append("\\\"")
        ch == '\\' -> append("\\\\")
        ch == '\n' -> append("\\n")
        ch == '\r' -> append("\\r")
        ch == '\t' -> append("\\t")
        ch < ' ' -> append("\\u%04x".format(ch.code))
        else -> append(ch)
    }
    append('"')
}

/** The item manifest JSON (version 1) the API's upload endpoints take. */
fun manifestJson(entries: List<ManifestEntry>): String = entries.joinToString(",", prefix = "{\"version\":1,\"items\":[", postfix = "]}") { e ->
    buildString {
        append("{\"id\":").append(jsonString(e.id))
        e.name?.let { append(",\"name\":").append(jsonString(it)) }
        append(",\"base\":").append(jsonString(e.base))
        append(",\"components\":").append(jsonString(e.components))
        append(",\"hidden\":").append(e.hidden)
        e.placed?.let { p ->
            append(",\"placed\":{\"components\":").append(jsonString(p.components))
            append(",\"display\":").append(jsonString(p.display))
            append(",\"scale\":[").append(p.scale.joinToString(",")).append(']')
            append(",\"translation\":[").append(p.translation.joinToString(",")).append("]}")
        }
        append('}')
    }
}

/** What an upload contains, for skipping unchanged ones: sha1 of the pack hash and the manifest. */
fun fingerprint(packHash: String, manifestJson: String): String =
    MessageDigest.getInstance("SHA-1").digest("$packHash\n$manifestJson".toByteArray()).joinToString("") { "%02x".format(it) }
