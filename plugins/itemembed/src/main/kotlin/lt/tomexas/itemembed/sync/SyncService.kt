package lt.tomexas.itemembed.sync

import lt.tomexas.itemembed.core.UploadOutcome
import lt.tomexas.itemembed.core.fingerprint
import java.time.Instant

/** What a sync reads from Nexo on the main thread. `pack` is called off the main thread. */
class Snapshot(val packHash: String, val manifestJson: String, val itemCount: Int, val pack: () -> ByteArray)

/** How the last sync ended. */
data class SyncResult(val at: Instant, val status: Status, val message: String, val items: Int = 0, val packHash: String? = null) {
    enum class Status { UPLOADED, UNCHANGED, REJECTED, FAILED }
}

/**
 * Runs syncs one at a time: a trigger during a sync queues exactly one more (forced if any queued trigger was).
 * `gather` runs through `onMain`; the fingerprint check and upload run through `async`.
 */
class SyncService(
    private val gather: () -> Snapshot,
    private val upload: (pack: ByteArray, manifestJson: String) -> UploadOutcome,
    private val onMain: (() -> Unit) -> Unit,
    private val async: (() -> Unit) -> Unit,
    private val onResult: (SyncResult) -> Unit = {},
    private val now: () -> Instant = Instant::now,
) {
    private val lock = Any()
    private var running = false
    private var queued = false
    private var queuedForce = false
    private var lastFingerprint: String? = null

    @Volatile
    var last: SyncResult? = null
        private set

    val busy: Boolean get() = synchronized(lock) { running }

    /** Starts a sync, or queues one if a sync is running. `force` uploads even when nothing changed. */
    fun trigger(force: Boolean) {
        synchronized(lock) {
            if (running) {
                queued = true
                queuedForce = queuedForce || force
                return
            }
            running = true
        }
        start(force)
    }

    private fun start(force: Boolean) = onMain {
        val snapshot = try {
            gather()
        } catch (e: Exception) {
            finish(SyncResult(now(), SyncResult.Status.FAILED, "could not read Nexo's items or pack: ${e.javaClass.simpleName}: ${e.message}"))
            return@onMain
        }
        async {
            finish(
                try {
                    run(snapshot, force)
                } catch (e: Exception) {
                    SyncResult(now(), SyncResult.Status.FAILED, "${e.javaClass.simpleName}: ${e.message}")
                },
            )
        }
    }

    private fun run(s: Snapshot, force: Boolean): SyncResult {
        val fp = fingerprint(s.packHash, s.manifestJson)
        if (!force && fp == synchronized(lock) { lastFingerprint }) {
            return SyncResult(now(), SyncResult.Status.UNCHANGED, "pack and items unchanged since the last upload", s.itemCount, s.packHash)
        }
        return when (val o = upload(s.pack(), s.manifestJson)) {
            is UploadOutcome.Ok -> {
                synchronized(lock) { lastFingerprint = fp }
                SyncResult(now(), SyncResult.Status.UPLOADED, o.body, s.itemCount, s.packHash)
            }
            is UploadOutcome.Rejected -> SyncResult(now(), SyncResult.Status.REJECTED, "the API refused the upload (${o.status}): ${o.message}", s.itemCount)
            is UploadOutcome.Failed -> SyncResult(now(), SyncResult.Status.FAILED, o.reason, s.itemCount)
        }
    }

    private fun finish(result: SyncResult) {
        last = result
        try {
            onResult(result)
        } catch (_: Exception) {
        }
        val next: Boolean?
        synchronized(lock) {
            if (queued) {
                next = queuedForce
                queued = false
                queuedForce = false
            } else {
                next = null
                running = false
            }
        }
        if (next != null) start(next)
    }
}
