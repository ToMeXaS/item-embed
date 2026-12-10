package lt.tomexas.itemembed.config

/** The plugin's settings. `uploadToken` is null when uploads are off; `disabledReason` then says why. */
data class ItemEmbedConfig(
    val apiUrl: String,
    val packId: String,
    val uploadToken: String?,
    val autoSync: Boolean,
    val iconCacheSize: Int,
    val disabledReason: String?,
    val sceneDir: String? = null,
) {
    // keep the token out of logs and error messages
    override fun toString() =
        "ItemEmbedConfig(apiUrl=$apiUrl, packId=$packId, uploadToken=${if (uploadToken == null) "none" else "set"}, autoSync=$autoSync, iconCacheSize=$iconCacheSize)"

    companion object {
        const val TOKEN_ENV = "ITEMEMBED_TOKEN"
        private val PACK_ID = Regex("^[a-z0-9][a-z0-9_-]{0,63}$")

        /** Reads config.yml values (a flat map of its keys); `env` is the process environment. */
        fun parse(values: Map<String, Any?>, env: Map<String, String>): ItemEmbedConfig {
            val apiUrl = (values["api-url"] as? String)?.trim()?.trimEnd('/').orEmpty().ifEmpty { "http://localhost:3000" }
            require(apiUrl.startsWith("http://") || apiUrl.startsWith("https://")) { "api-url must start with http:// or https:// (got \"$apiUrl\")" }
            val packId = (values["pack-id"] as? String)?.trim().orEmpty().ifEmpty { "nexo" }
            require(PACK_ID.matches(packId)) { "pack-id must be lowercase letters, digits, '-' or '_' (got \"$packId\")" }
            val token = env[TOKEN_ENV]?.trim()?.ifEmpty { null } ?: (values["upload-token"] as? String)?.trim()?.ifEmpty { null }
            val cache = (values["icon-cache-size"] as? Number)?.toInt() ?: 512
            return ItemEmbedConfig(
                apiUrl = apiUrl,
                packId = packId,
                uploadToken = token,
                autoSync = values["auto-sync"] as? Boolean ?: true,
                iconCacheSize = cache.coerceAtLeast(0),
                disabledReason = if (token == null) "no upload token: set upload-token in config.yml or the $TOKEN_ENV environment variable" else null,
                sceneDir = (values["scene-dir"] as? String)?.trim()?.ifEmpty { null },
            )
        }
    }
}
