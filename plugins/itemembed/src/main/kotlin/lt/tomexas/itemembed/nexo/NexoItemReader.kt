package lt.tomexas.itemembed.nexo

import com.nexomc.nexo.api.NexoFurniture
import com.nexomc.nexo.api.NexoItems
import io.papermc.paper.datacomponent.DataComponentTypes
import lt.tomexas.itemembed.core.CustomModelData
import lt.tomexas.itemembed.core.ManifestEntry
import lt.tomexas.itemembed.core.Placed
import lt.tomexas.itemembed.core.RenderComponents
import lt.tomexas.itemembed.core.displayContextOf
import lt.tomexas.itemembed.core.isSendable
import lt.tomexas.itemembed.core.toSnbt
import net.kyori.adventure.text.serializer.plain.PlainTextComponentSerializer
import org.bukkit.Registry
import org.bukkit.inventory.EquipmentSlot
import org.bukkit.inventory.ItemStack
import java.util.logging.Logger

/** Turns items into what the item API needs. Main thread only (it builds item stacks). */
object NexoItemReader {
    private val plain = PlainTextComponentSerializer.plainText()

    /** Every Nexo item as a manifest entry, in Nexo's order; items Nexo excludes from its menus are hidden. */
    fun manifestEntries(log: Logger): List<ManifestEntry> {
        val shown = NexoItems.unexcludedItemNames().toHashSet()
        return NexoItems.entries().mapNotNull { (id, builder) ->
            try {
                val stack = builder.build()
                ManifestEntry(
                    id = "nexo:${id.lowercase()}",
                    name = displayName(stack),
                    base = "minecraft:${stack.type.key.key}",
                    components = renderComponents(stack).toSnbt(),
                    hidden = id !in shown,
                    placed = try {
                        placedForm(id, stack)?.also { if (!it.isSendable()) throw IllegalArgumentException("scale/translation not finite or beyond 16") }
                    } catch (e: Exception) {
                        log.warning("Dropping placed form of Nexo item $id: ${e.javaClass.simpleName}: ${e.message}")
                        null
                    },
                )
            } catch (e: Exception) {
                log.warning("Skipping Nexo item $id: ${e.javaClass.simpleName}: ${e.message}")
                null
            }
        }
    }

    /** Nexo furniture whose placed look differs from the item: its placed item's components and display transform. */
    private fun placedForm(id: String, stack: ItemStack): Placed? {
        val mechanic = NexoFurniture.furnitureMechanic(id) ?: return null
        if (mechanic.isModelEngine) return null
        val placedStack = mechanic.defaultPlacedItem()?.build() ?: return null
        val props = mechanic.properties
        val placed = renderComponents(placedStack).toSnbt()
        val display = displayContextOf(props.displayTransform.name)
        val scale = props.scale.let { listOf(it.x, it.y, it.z) }
        val translation = props.translation.let { listOf(it.x, it.y, it.z) }
        val defaultLook = placed == renderComponents(stack).toSnbt() && display == "fixed" && scale == listOf(1f, 1f, 1f) && translation == listOf(0f, 0f, 0f)
        return if (defaultLook) null else Placed(placed, display, scale, translation)
    }

    /** The item's custom name, else its item name, as plain text. */
    fun displayName(stack: ItemStack): String? =
        (stack.getData(DataComponentTypes.CUSTOM_NAME) ?: stack.getData(DataComponentTypes.ITEM_NAME))
            ?.let { plain.serialize(it).trim() }
            ?.ifEmpty { null }

    /** The components of `stack` that change how it looks. */
    fun renderComponents(stack: ItemStack): RenderComponents {
        val cmd = stack.getData(DataComponentTypes.CUSTOM_MODEL_DATA)
        val equippable = stack.getData(DataComponentTypes.EQUIPPABLE)
        val trim = stack.getData(DataComponentTypes.TRIM)?.armorTrim()
        return RenderComponents(
            // only when it differs from the base item's own model (the API knows the default)
            itemModel = stack.getData(DataComponentTypes.ITEM_MODEL)?.asString()?.takeIf { it != "minecraft:${stack.type.key.key}" },
            customModelData = cmd?.let {
                CustomModelData(it.floats(), it.flags(), it.strings(), it.colors().map { c -> c.asRGB() })
            },
            dyedColor = stack.getData(DataComponentTypes.DYED_COLOR)?.color()?.asRGB(),
            equippableSlot = equippable?.slot()?.let(::slotName),
            equippableAssetId = equippable?.assetId()?.asString(),
            trimMaterial = trim?.let { Registry.TRIM_MATERIAL.getKey(it.material)?.toString() },
            trimPattern = trim?.let { Registry.TRIM_PATTERN.getKey(it.pattern)?.toString() },
            glintOverride = stack.getData(DataComponentTypes.ENCHANTMENT_GLINT_OVERRIDE),
        )
    }

    private fun slotName(slot: EquipmentSlot): String = when (slot) {
        EquipmentSlot.HAND -> "mainhand"
        EquipmentSlot.OFF_HAND -> "offhand"
        EquipmentSlot.HEAD -> "head"
        EquipmentSlot.CHEST -> "chest"
        EquipmentSlot.LEGS -> "legs"
        EquipmentSlot.FEET -> "feet"
        EquipmentSlot.BODY -> "body"
        else -> slot.name.lowercase()
    }
}
