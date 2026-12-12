package lt.tomexas.itemembed.sync

/** What admins are told in game when a sync ends: a tone (the chat colour) and the text. */
data class SyncNotice(val tone: Tone, val text: String) {
    enum class Tone { SUCCESS, INFO, ERROR }
}

fun syncNotice(r: SyncResult, packId: String): SyncNotice = when (r.status) {
    SyncResult.Status.UPLOADED -> SyncNotice(
        SyncNotice.Tone.SUCCESS,
        "Synced ${r.items} Nexo item${if (r.items == 1) "" else "s"} and the resource pack (pack $packId).",
    )
    SyncResult.Status.UNCHANGED -> SyncNotice(SyncNotice.Tone.INFO, "Nexo items and pack unchanged since the last sync; nothing uploaded.")
    SyncResult.Status.REJECTED -> SyncNotice(SyncNotice.Tone.ERROR, "Sync refused: ${r.message}")
    SyncResult.Status.FAILED -> SyncNotice(SyncNotice.Tone.ERROR, "Sync failed: ${r.message}")
}
