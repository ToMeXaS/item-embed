package lt.tomexas.itemembed.core

import java.io.File
import kotlin.io.path.createTempDirectory
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNull

class SchematicFilesTest {
    private val server = createTempDirectory("ie-server").toFile()
    private val plugins = File(server, "plugins").apply { mkdirs() }
    private fun schem(dir: String, name: String) = File(server, dir).apply { mkdirs() }.resolve(name).apply { writeBytes(byteArrayOf(1)) }

    @Test
    fun `searches FAWE, then WorldEdit, then scene-dir (relative to the server folder)`() {
        val dirs = SchematicFiles.dirs(plugins, "builds")
        assertEquals(listOf(File(plugins, "FastAsyncWorldEdit/schematics"), File(plugins, "WorldEdit/schematics"), File(server, "builds")), dirs)
        schem("plugins/WorldEdit/schematics", "spawn.schem")
        val fawe = schem("plugins/FastAsyncWorldEdit/schematics", "spawn.schem")
        schem("builds", "arena.schem")
        assertEquals(fawe, SchematicFiles.find("spawn", dirs))
        assertEquals(File(server, "builds/arena.schem"), SchematicFiles.find("arena", dirs))
        assertNull(SchematicFiles.find("nope", dirs))
    }

    @Test
    fun `offers only valid names, each once, sorted, and never resolves bad names`() {
        val dirs = SchematicFiles.dirs(plugins, null)
        schem("plugins/WorldEdit/schematics", "b.schem")
        schem("plugins/WorldEdit/schematics", "Upper.schem")
        schem("plugins/WorldEdit/schematics", "notes.txt")
        schem("plugins/FastAsyncWorldEdit/schematics", "b.schem")
        schem("plugins/FastAsyncWorldEdit/schematics", "a.schem")
        assertEquals(listOf("a", "b"), SchematicFiles.names(dirs))
        assertNull(SchematicFiles.find("../b", dirs))
    }

    @Test
    fun `the size limit is the API's 20 MiB`() {
        assertEquals(20L * 1024 * 1024, SchematicFiles.MAX_BYTES)
    }
}
