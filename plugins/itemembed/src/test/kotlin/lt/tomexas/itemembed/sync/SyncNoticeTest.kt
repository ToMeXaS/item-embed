package lt.tomexas.itemembed.sync

import java.time.Instant
import kotlin.test.Test
import kotlin.test.assertEquals

class SyncNoticeTest {
    private val at = Instant.EPOCH
    private fun notice(status: SyncResult.Status, message: String = "", items: Int = 29) =
        syncNotice(SyncResult(at, status, message, items), packId = "nexo-live")

    @Test
    fun `an upload is confirmed with the item count and the pack`() {
        assertEquals(SyncNotice(SyncNotice.Tone.SUCCESS, "Synced 29 Nexo items and the resource pack (pack nexo-live)."), notice(SyncResult.Status.UPLOADED))
        assertEquals("Synced 1 Nexo item and the resource pack (pack nexo-live).", notice(SyncResult.Status.UPLOADED, items = 1).text)
    }

    @Test
    fun `nothing changed is said quietly`() {
        assertEquals(SyncNotice(SyncNotice.Tone.INFO, "Nexo items and pack unchanged since the last sync; nothing uploaded."), notice(SyncResult.Status.UNCHANGED))
    }

    @Test
    fun `refusals and failures say why`() {
        assertEquals(
            SyncNotice(SyncNotice.Tone.ERROR, "Sync refused: the API refused the upload (403): bad token"),
            notice(SyncResult.Status.REJECTED, "the API refused the upload (403): bad token"),
        )
        assertEquals(SyncNotice(SyncNotice.Tone.ERROR, "Sync failed: ConnectException: refused"), notice(SyncResult.Status.FAILED, "ConnectException: refused"))
    }
}
