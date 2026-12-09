package lt.tomexas.itemembed.sync

import lt.tomexas.itemembed.core.UploadOutcome
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse

class SyncServiceTest {
    /** Runs posted tasks only when asked, so a test can trigger while a sync is "in flight". */
    private class ManualExecutor {
        val tasks = ArrayDeque<() -> Unit>()
        fun post(task: () -> Unit) = tasks.addLast(task)
        fun drain() {
            while (tasks.isNotEmpty()) tasks.removeFirst()()
        }
    }

    private var manifest = "{\"version\":1,\"items\":[]}"
    private val uploads = mutableListOf<String>()
    private val exec = ManualExecutor()
    private val results = mutableListOf<SyncResult>()
    private val service = SyncService(
        gather = { Snapshot("hash", manifest, 0) { byteArrayOf(1) } },
        upload = { _, m -> uploads += m; UploadOutcome.Ok("{}") },
        onMain = exec::post,
        async = exec::post,
        onResult = { results += it },
    )

    @Test
    fun `triggers during a sync run exactly one more sync`() {
        service.trigger(force = false)
        service.trigger(force = true)
        service.trigger(force = false)
        exec.drain()
        assertEquals(2, results.size)
        assertEquals(SyncResult.Status.UPLOADED, results[0].status)
        // the queued run was forced, so it uploads although nothing changed
        assertEquals(SyncResult.Status.UPLOADED, results[1].status)
        assertEquals(2, uploads.size)
        assertFalse(service.busy)
    }

    @Test
    fun `an unforced sync skips an unchanged pack and manifest`() {
        service.trigger(force = false)
        exec.drain()
        service.trigger(force = false)
        exec.drain()
        assertEquals(listOf(SyncResult.Status.UPLOADED, SyncResult.Status.UNCHANGED), results.map { it.status })
        manifest = "{\"version\":1,\"items\":[{}]}"
        service.trigger(force = false)
        exec.drain()
        assertEquals(SyncResult.Status.UPLOADED, results.last().status)
    }

    @Test
    fun `a failing gather ends the sync and frees it for the next one`() {
        val s = SyncService(
            gather = { error("Nexo not ready") },
            upload = { _, _ -> UploadOutcome.Ok("{}") },
            onMain = exec::post,
            async = exec::post,
            onResult = { results += it },
        )
        s.trigger(false)
        exec.drain()
        assertEquals(SyncResult.Status.FAILED, results.single().status)
        assertFalse(s.busy)
    }
}
