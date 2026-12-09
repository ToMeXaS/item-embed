package lt.tomexas.itemembed.command

import lt.tomexas.itemembed.config.ItemEmbedConfig
import lt.tomexas.itemembed.sync.SyncResult
import lt.tomexas.itemembed.sync.SyncService
import net.kyori.adventure.text.Component
import net.kyori.adventure.text.format.NamedTextColor
import org.bukkit.command.Command
import org.bukkit.command.CommandSender
import org.bukkit.command.TabExecutor
import java.time.Duration
import java.time.Instant

/** /itemembed sync | status */
class ItemEmbedCommand(private val config: () -> ItemEmbedConfig, private val sync: () -> SyncService?) : TabExecutor {
    private val subcommands = listOf("sync", "status")

    override fun onCommand(sender: CommandSender, command: Command, label: String, args: Array<out String>): Boolean {
        when (args.firstOrNull()?.lowercase()) {
            "sync" -> {
                val service = sync()
                if (service == null) {
                    sender.sendMessage(Component.text("Uploads are off: ${config().disabledReason}", NamedTextColor.RED))
                    return true
                }
                val wasBusy = service.busy
                service.trigger(force = true)
                sender.sendMessage(
                    Component.text(
                        if (wasBusy) "A sync is running; another one will follow it." else "Syncing Nexo items to ${config().apiUrl}…",
                        NamedTextColor.YELLOW,
                    ),
                )
            }
            "status" -> status(sender)
            else -> sender.sendMessage(Component.text("Usage: /$label <sync|status>", NamedTextColor.RED))
        }
        return true
    }

    private fun status(sender: CommandSender) {
        val c = config()
        sender.sendMessage(Component.text("ItemEmbed → ${c.apiUrl}, pack ${c.packId}, auto-sync ${if (c.autoSync) "on" else "off"}", NamedTextColor.GRAY))
        val service = sync()
        if (service == null) {
            sender.sendMessage(Component.text("Uploads are off: ${c.disabledReason}", NamedTextColor.RED))
            return
        }
        if (service.busy) sender.sendMessage(Component.text("A sync is running.", NamedTextColor.YELLOW))
        val last = service.last
        if (last == null) {
            sender.sendMessage(Component.text("No sync yet.", NamedTextColor.GRAY))
            return
        }
        val color = when (last.status) {
            SyncResult.Status.UPLOADED, SyncResult.Status.UNCHANGED -> NamedTextColor.GREEN
            else -> NamedTextColor.RED
        }
        val ago = Duration.between(last.at, Instant.now()).toSeconds()
        sender.sendMessage(Component.text("Last sync ${ago}s ago: ${last.status.name.lowercase()}, ${last.items} items. ${last.message}", color))
    }

    override fun onTabComplete(sender: CommandSender, command: Command, label: String, args: Array<out String>): List<String> =
        if (args.size == 1) subcommands.filter { it.startsWith(args[0].lowercase()) } else emptyList()
}
