package lt.tomexas.itemembed.core

import kotlin.math.roundToInt

/**
 * The way a scene faces: the yaw (Minecraft degrees: south 0, west 90, north 180, east 270) of whoever uploaded it,
 * so the playground's player looks the way they did. Schematics don't record it, so the upload sends it.
 */
object SceneFacing {
    /** For tab completion: the four directions, and none (keep the schematic's own axes). */
    val OPTIONS = listOf("north", "east", "south", "west", "none")
    private val YAW = mapOf("south" to 0f, "west" to 90f, "north" to 180f, "east" to 270f)

    sealed interface Choice {
        /** The facing to send; null sends none. */
        data class Facing(val degrees: Float?) : Choice
        data object Invalid : Choice
    }

    /** The command's optional facing argument: absent → the player's own yaw (none from the console). */
    fun parse(arg: String?, playerYaw: Float?): Choice {
        if (arg == null) return Choice.Facing(playerYaw)
        val key = arg.lowercase()
        if (key == "none") return Choice.Facing(null)
        YAW[key]?.let { return Choice.Facing(it) }
        return arg.toFloatOrNull()?.takeIf { it.isFinite() }?.let { Choice.Facing(it) } ?: Choice.Invalid
    }

    /** The nearest direction's name, for messages ("north" for 172.5). */
    fun describe(degrees: Float): String {
        val quarter = ((((degrees % 360f) + 360f) % 360f) / 90f).roundToInt() % 4
        return listOf("south", "west", "north", "east")[quarter]
    }
}
