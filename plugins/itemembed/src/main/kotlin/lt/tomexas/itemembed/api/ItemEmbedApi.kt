package lt.tomexas.itemembed.api

import com.nexomc.nexo.api.NexoItems
import lt.tomexas.itemembed.core.IconClient
import lt.tomexas.itemembed.core.toSnbt
import lt.tomexas.itemembed.nexo.NexoItemReader
import lt.tomexas.itemembed.sync.SyncResult
import org.bukkit.inventory.ItemStack
import java.util.concurrent.CompletableFuture

/**
 * Item icons for other plugins. Get it from Bukkit's ServicesManager or `ItemEmbed.api`. Futures complete off the
 * main thread; they fail with `IconFetchException` when the API answers with an error.
 */
interface ItemEmbedApi {
    /** PNG bytes of an item's icon. `id` is a Nexo id (`forest_hat` or `nexo:forest_hat`) or a vanilla one (`minecraft:stone`). `size` is 16..256. */
    fun fetchIcon(id: String, size: Int): CompletableFuture<ByteArray>

    /** PNG bytes of a stack's icon: its Nexo item if it is one, otherwise its material with its look-changing components. Call on the main thread. */
    fun fetchIcon(item: ItemStack, size: Int): CompletableFuture<ByteArray>

    /** The icon's URL on the item API (for web pages, Discord embeds…). */
    fun iconUrl(id: String, size: Int): String

    /** The last sync, or null before the first one. */
    fun lastSync(): SyncResult?
}

/** Static access for Kotlin plugins. */
object ItemEmbed {
    @Volatile
    @JvmStatic
    var api: ItemEmbedApi? = null
        internal set
}

internal class ItemEmbedApiImpl(private val icons: IconClient, private val last: () -> SyncResult?) : ItemEmbedApi {
    override fun fetchIcon(id: String, size: Int) = icons.fetch(id, size)

    override fun fetchIcon(item: ItemStack, size: Int): CompletableFuture<ByteArray> {
        NexoItems.idFromItem(item)?.let { return icons.fetch("nexo:$it", size) }
        return icons.fetch("minecraft:${item.type.key.key}", size, NexoItemReader.renderComponents(item).toSnbt())
    }

    override fun iconUrl(id: String, size: Int) = icons.iconUrl(id, size)

    override fun lastSync() = last()
}
