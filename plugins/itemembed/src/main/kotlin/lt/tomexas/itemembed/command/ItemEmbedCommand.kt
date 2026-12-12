package lt.tomexas.itemembed.command

import lt.tomexas.itemembed.config.ItemEmbedConfig
import lt.tomexas.itemembed.core.SceneFacing
import lt.tomexas.itemembed.core.SceneUploader
import lt.tomexas.itemembed.core.SchematicFiles
import lt.tomexas.itemembed.core.UploadOutcome
import lt.tomexas.itemembed.core.describeSceneReply
import lt.tomexas.itemembed.sync.SyncResult
import lt.tomexas.itemembed.sync.SyncService
import net.kyori.adventure.text.Component
import net.kyori.adventure.text.format.NamedTextColor
import org.bukkit.command.Command
import org.bukkit.command.CommandSender
import org.bukkit.command.TabExecutor
import org.bukkit.entity.Player
import java.io.File
import java.time.Duration
import java.time.Instant

/** /itemembed sync | status | scene upload <name> [facing] | scene delete <name> | scene list */
class ItemEmbedCommand(
    private val config: () -> ItemEmbedConfig,
    private val sync: () -> SyncService?,
    private val scenes: () -> SceneUploader?,
    private val schematicDirs: () -> List<File>,
    private val async: (() -> Unit) -> Unit,
) : TabExecutor {
    private val subcommands = listOf("sync", "status", "scene")
    /** The API's scene names as last listed, for tab-completing scene delete (set off the main thread). */
    @Volatile private var knownScenes: List<String> = emptyList()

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
            "scene" -> scene(sender, label, args.drop(1))
            else -> sender.sendMessage(Component.text("Usage: /$label <sync|status|scene>", NamedTextColor.RED))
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

    private fun scene(sender: CommandSender, label: String, args: List<String>) {
        val uploader = scenes()
        when (args.firstOrNull()?.lowercase()) {
            "upload" -> {
                val name = args.getOrNull(1)?.lowercase()
                    ?: return sender.sendMessage(Component.text("Usage: /$label scene upload <name> [north|east|south|west|none|<degrees>]", NamedTextColor.RED))
                // the way the scene faces: by default the way the player is looking now (the console sends none)
                val facing = when (val choice = SceneFacing.parse(args.getOrNull(2), (sender as? Player)?.location?.yaw)) {
                    is SceneFacing.Choice.Facing -> choice.degrees
                    SceneFacing.Choice.Invalid -> return sender.sendMessage(Component.text("Facing is north, east, south, west, none or a number of degrees.", NamedTextColor.RED))
                }
                if (uploader == null) return sender.sendMessage(Component.text("Uploads are off: ${config().disabledReason}", NamedTextColor.RED))
                if (!SchematicFiles.NAME.matches(name)) {
                    return sender.sendMessage(Component.text("Scene names are lowercase letters, digits, '-' or '_' (at most 64).", NamedTextColor.RED))
                }
                val dirs = schematicDirs()
                val file = SchematicFiles.find(name, dirs)
                    ?: return sender.sendMessage(Component.text("No $name.schem in ${dirs.joinToString { it.path }}. Save one with //schem save $name.", NamedTextColor.RED))
                if (file.length() > SchematicFiles.MAX_BYTES) {
                    return sender.sendMessage(Component.text("$name.schem is larger than 20 MiB, the API's limit.", NamedTextColor.RED))
                }
                sender.sendMessage(Component.text("Uploading $name.schem to ${config().apiUrl}…", NamedTextColor.YELLOW))
                async {
                    val bytes = runCatching { file.readBytes() }.getOrElse { e ->
                        sender.sendMessage(Component.text("Could not read $name.schem: ${e.message}", NamedTextColor.RED))
                        return@async
                    }
                    val facingNote = facing?.let { ", facing ${SceneFacing.describe(it)}" }.orEmpty()
                    val message = when (val r = uploader.upload(name, bytes, facing)) {
                        is UploadOutcome.Ok -> Component.text("Scene $name uploaded$facingNote: ${describeSceneReply(r.body)}", NamedTextColor.GREEN)
                        is UploadOutcome.Rejected -> Component.text("Scene $name refused (${r.status}): ${r.message}", NamedTextColor.RED)
                        is UploadOutcome.Failed -> Component.text("Scene $name upload failed: ${r.reason}", NamedTextColor.RED)
                    }
                    sender.sendMessage(message)
                }
            }
            "delete" -> {
                val name = args.getOrNull(1)?.lowercase()
                    ?: return sender.sendMessage(Component.text("Usage: /$label scene delete <name>", NamedTextColor.RED))
                if (uploader == null) return sender.sendMessage(Component.text("Uploads are off: ${config().disabledReason}", NamedTextColor.RED))
                if (!SchematicFiles.NAME.matches(name)) {
                    return sender.sendMessage(Component.text("Scene names are lowercase letters, digits, '-' or '_' (at most 64).", NamedTextColor.RED))
                }
                async {
                    val message = when (val r = uploader.delete(name)) {
                        is UploadOutcome.Ok -> Component.text("Scene $name deleted.", NamedTextColor.GREEN)
                        is UploadOutcome.Rejected -> Component.text("Scene $name not deleted (${r.status}): ${r.message}", NamedTextColor.RED)
                        is UploadOutcome.Failed -> Component.text("Scene $name delete failed: ${r.reason}", NamedTextColor.RED)
                    }
                    knownScenes = knownScenes - name
                    sender.sendMessage(message)
                }
            }
            "list" -> {
                if (uploader == null) return sender.sendMessage(Component.text("Uploads are off: ${config().disabledReason}", NamedTextColor.RED))
                async {
                    val names = uploader.list()
                    if (names != null) knownScenes = names
                    sender.sendMessage(
                        when {
                            names == null -> Component.text("Could not reach ${config().apiUrl}.", NamedTextColor.RED)
                            names.isEmpty() -> Component.text("No scenes for pack ${config().packId} yet.", NamedTextColor.GRAY)
                            else -> Component.text("Scenes: ${names.joinToString()}", NamedTextColor.GRAY)
                        },
                    )
                }
            }
            else -> sender.sendMessage(Component.text("Usage: /$label scene <upload <name>|delete <name>|list>", NamedTextColor.RED))
        }
    }

    override fun onTabComplete(sender: CommandSender, command: Command, label: String, args: Array<out String>): List<String> {
        val last = args.lastOrNull()?.lowercase().orEmpty()
        val options = when {
            args.size == 1 -> subcommands
            args.size == 2 && args[0].equals("scene", true) -> listOf("upload", "delete", "list")
            args.size == 3 && args[0].equals("scene", true) && args[1].equals("upload", true) -> SchematicFiles.names(schematicDirs())
            args.size == 3 && args[0].equals("scene", true) && args[1].equals("delete", true) -> {
                // the API's scenes: the last listing now (completion can't wait on the network), refreshed for next time
                scenes()?.let { uploader -> async { uploader.list()?.let { knownScenes = it } } }
                knownScenes
            }
            args.size == 4 && args[0].equals("scene", true) && args[1].equals("upload", true) -> SceneFacing.OPTIONS
            else -> emptyList()
        }
        return options.filter { it.startsWith(last) }
    }
}
