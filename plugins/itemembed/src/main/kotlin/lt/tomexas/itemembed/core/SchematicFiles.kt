package lt.tomexas.itemembed.core

object SchematicFiles {
    /** Scene names the API accepts (and the .schem file names the plugin offers). */
    val NAME = Regex("^[a-z0-9][a-z0-9_-]{0,63}$")
}
