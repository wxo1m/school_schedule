package io.github.wxo1m.padtime

import android.content.Context
import androidx.work.Constraints
import androidx.work.ExistingPeriodicWorkPolicy
import androidx.work.ExistingWorkPolicy
import androidx.work.NetworkType
import androidx.work.OneTimeWorkRequestBuilder
import androidx.work.PeriodicWorkRequestBuilder
import androidx.work.WorkManager
import androidx.work.Worker
import androidx.work.WorkerParameters
import io.github.wxo1m.padtime.core.Repo
import java.util.concurrent.TimeUnit

/** 15분마다 시간표·설정을 받아 알람을 다시 걸고, 새 선생님 공지가 있으면 알립니다. */
class SyncWorker(context: Context, params: WorkerParameters) : Worker(context, params) {
    override fun doWork(): Result {
        val repo = Repo(applicationContext)
        val ok = repo.sync()
        val snap = repo.snapshot()
        Scheduler.reschedule(applicationContext, snap)

        if (snap != null && repo.hasClass) {
            val last = repo.lastNoticeId
            val newest = snap.notices.maxOfOrNull { it.id } ?: 0L
            if (last >= 0) {
                snap.notices.filter { it.id > last }.sortedBy { it.id }.forEach {
                    Notifier.show(applicationContext, 2000 + (it.id % 1000).toInt(), it.title, it.body)
                }
            }
            if (newest > last) repo.lastNoticeId = newest
        }
        return if (ok) Result.success() else Result.retry()
    }

    companion object {
        private val online = Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).build()

        fun schedule(ctx: Context) {
            val request = PeriodicWorkRequestBuilder<SyncWorker>(15, TimeUnit.MINUTES).setConstraints(online).build()
            WorkManager.getInstance(ctx).enqueueUniquePeriodicWork("sync", ExistingPeriodicWorkPolicy.KEEP, request)
        }

        fun runNow(ctx: Context) {
            val request = OneTimeWorkRequestBuilder<SyncWorker>().setConstraints(online).build()
            WorkManager.getInstance(ctx).enqueueUniqueWork("sync-now", ExistingWorkPolicy.REPLACE, request)
        }
    }
}
