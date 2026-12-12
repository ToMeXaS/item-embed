package lt.tomexas.itemembed

import com.nexomc.nexo.api.NexoPack
import com.nexomc.nexo.api.events.resourcepack.NexoPostPackGenerateEvent
import lt.tomexas.itemembed.api.ItemEmbed
import lt.tomexas.itemembed.api.ItemEmbedApi
import lt.tomexas.itemembed.api.ItemEmbedApiImpl
import lt.tomexas.itemembed.command.ItemEmbedCommand
import lt.tomexas.itemembed.config.ItemEmbedConfig
import lt.tomexas.itemembed.core.IconClient
import lt.tomexas.itemembed.core.SceneUploader
import lt.tomexas.itemembed.core.SchematicFiles
import lt.tomexas.itemembed.core.Uploader
import lt.tomexas.itemembed.core.manifestJson
import lt.tomexas.itemembed.nexo.NexoItemReader
import lt.tomexas.itemembed.sync.Snapshot
import lt.tomexas.itemembed.sync.SyncResult
import lt.tomexas.itemembed.sync.SyncNotice
import lt.tomexas.itemembed.sync.SyncService
import lt.tomexas.itemembed.sync.syncNotice
import net.kyori.adventure.text.Component
import net.kyori.adventure.text.format.NamedTextColor
import org.bukkit.event.EventHandler
import org.bukkit.event.Listener
import org.bukkit.plugin.ServicePriority
import org.bukkit.plugin.java.JavaPlugin
import org.bukkit.scheduler.BukkitTask

class ItemEmbedPlugin : JavaPlugin(), Listener {
    private lateinit var settings: ItemEmbedConfig
    private var sync: SyncService? = null
    private var waitTask: BukkitTask? = null

    override fun onEnable() {
        saveDefaultConfig()
        settings = try {
            ItemEmbedConfig.parse(config.getValues(false), System.getenv())
        } catch (e: IllegalArgumentException) {
            logger.severe("Invalid config.yml: ${e.message}. ItemEmbed is disabled.")
            server.pluginManager.disablePlugin(this)
            return
        }

        val icons = IconClient(settings.apiUrl, settings.packId, settings.iconCacheSize)
        val token = settings.uploadToken
        if (token == null) {
            logger.warning("Uploads are off: ${settings.disabledReason}. Icons still work.")
        } else {
            val uploader = Uploader(settings.apiUrl, settings.packId, token)
            sync = SyncService(
                gather = ::snapshot,
                upload = uploader::upload,
                onMain = { task -> server.scheduler.runTask(this, Runnable(task)) },
                async = { task -> server.scheduler.runTaskAsynchronously(this, Runnable(task)) },
                onResult = { r -> report(r, icons) },
            )
        }

        val api = ItemEmbedApiImpl(icons) { sync?.last }
        server.servicesManager.register(ItemEmbedApi::class.java, api, this, ServicePriority.Normal)
        ItemEmbed.api = api

        val scenes = token?.let { SceneUploader(settings.apiUrl, settings.packId, it) }
        getCommand("itemembed")?.let { cmd ->
            val executor = ItemEmbedCommand(
                { settings },
                { sync },
                { scenes },
                { SchematicFiles.dirs(dataFolder.parentFile, settings.sceneDir) },
                { task -> server.scheduler.runTaskAsynchronously(this, Runnable(task)) },
            )
            cmd.setExecutor(executor)
            cmd.tabCompleter = executor
        }
        server.pluginManager.registerEvents(this, this)
        logger.info("Syncing to ${settings.apiUrl} as pack ${settings.packId} (auto-sync ${if (settings.autoSync) "on" else "off"})")
    }

    override fun onDisable() {
        ItemEmbed.api = null
        server.servicesManager.unregisterAll(this)
    }

    /**
     * Nexo fires this when it has generated its pack; the zip it serves may be written a little later. Wait until
     * the built pack's hash changes (at most 30 s), then sync; an unchanged pack is skipped by the fingerprint.
     */
    @EventHandler
    fun onPackGenerated(@Suppress("UNUSED_PARAMETER") event: NexoPostPackGenerateEvent) {
        val service = sync ?: return
        if (!settings.autoSync) return
        val before = builtHash()
        waitTask?.cancel()
        var checks = 0
        waitTask = server.scheduler.runTaskTimer(this, Runnable {
            checks++
            val now = builtHash()
            if ((now != null && now != before) || checks >= 30) {
                waitTask?.cancel()
                waitTask = null
                if (now != null) service.trigger(force = false)
                else logger.warning("Nexo generated its pack but has no built pack to upload; run /itemembed sync later.")
            }
        }, 1L, 20L)
    }

    private fun builtHash(): String? = try {
        NexoPack.builtResourcePack()?.hash()
    } catch (_: Exception) {
        null // not built yet
    }

    private fun snapshot(): Snapshot {
        val built = NexoPack.builtResourcePack() ?: error("Nexo has not built its pack yet")
        val entries = NexoItemReader.manifestEntries(logger)
        return Snapshot(built.hash(), manifestJson(entries), entries.size) { built.data().toByteArray() }
    }

    private fun report(r: SyncResult, icons: IconClient) {
        when (r.status) {
            SyncResult.Status.UPLOADED -> {
                r.packHash?.let(icons::invalidate)
                logger.info("Uploaded ${r.items} Nexo items and the pack to ${settings.apiUrl} (pack ${settings.packId}).")
            }
            SyncResult.Status.UNCHANGED -> logger.info("Nexo items and pack unchanged; nothing uploaded.")
            SyncResult.Status.REJECTED -> logger.severe("Upload refused: ${r.message}")
            SyncResult.Status.FAILED -> logger.warning("Upload failed: ${r.message}")
        }
        tellAdmins(syncNotice(r, settings.packId))
    }

    /** Tells online players with itemembed.admin how a sync ended (manual or after Nexo regenerates its pack). */
    private fun tellAdmins(notice: SyncNotice) {
        val colour = when (notice.tone) {
            SyncNotice.Tone.SUCCESS -> NamedTextColor.GREEN
            SyncNotice.Tone.INFO -> NamedTextColor.GRAY
            SyncNotice.Tone.ERROR -> NamedTextColor.RED
        }
        val message = Component.text("[ItemEmbed] ", NamedTextColor.DARK_AQUA).append(Component.text(notice.text, colour))
        if (!isEnabled) return
        // results come from the upload thread; players are messaged from the main thread
        server.scheduler.runTask(this, Runnable {
            server.onlinePlayers.filter { it.hasPermission("itemembed.admin") }.forEach { it.sendMessage(message) }
        })
    }
}
