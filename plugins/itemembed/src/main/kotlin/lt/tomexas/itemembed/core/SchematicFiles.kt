package lt.tomexas.itemembed.core

import java.io.File

/** Where schematics saved with //schem save live, and finding them by scene name. */
object SchematicFiles {
    /** Scene names the API accepts (and the .schem file names the plugin offers). */
    val NAME = Regex("^[a-z0-9][a-z0-9_-]{0,63}$")

    /** The API's scene size limit: a bigger file is refused there, so it is not even sent. */
    const val MAX_BYTES = 20L * 1024 * 1024

    /** FAWE's folder, then WorldEdit's, then `scene-dir` (relative to the server folder unless absolute). */
    fun dirs(pluginsDir: File, sceneDir: String?): List<File> = listOfNotNull(
        File(pluginsDir, "FastAsyncWorldEdit/schematics"),
        File(pluginsDir, "WorldEdit/schematics"),
        sceneDir?.let { File(it).takeIf(File::isAbsolute) ?: File(pluginsDir.absoluteFile.parentFile, it) },
    )

    /** The first `<name>.schem` in `dirs`, or null (also for names the API would refuse). */
    fun find(name: String, dirs: List<File>): File? =
        if (!NAME.matches(name)) null else dirs.map { File(it, "$name.schem") }.firstOrNull(File::isFile)

    /** Every uploadable scene name in `dirs`, once each, sorted. */
    fun names(dirs: List<File>): List<String> = dirs
        .flatMap { it.listFiles { f -> f.isFile && f.name.endsWith(".schem") }?.toList().orEmpty() }
        .map { it.name.removeSuffix(".schem") }
        .filter(NAME::matches)
        .distinct()
        .sorted()
}
