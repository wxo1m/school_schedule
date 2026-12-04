package io.github.wxo1m.padtime

import android.app.AlarmManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.os.Build
import io.github.wxo1m.padtime.core.Config
import io.github.wxo1m.padtime.core.Kind
import io.github.wxo1m.padtime.core.Snapshot
import java.time.ZonedDateTime

/** 오늘·내일 수업 중 선생님이 "불가"(빨강)로 정한 수업 시작 전에 알람을 걸어 둡니다. */
object Scheduler {
    private const val MAX = 40

    fun reschedule(ctx: Context, snap: Snapshot?) {
        val am = ctx.getSystemService(AlarmManager::class.java)
        for (i in 0 until MAX) am.cancel(pending(ctx, i, "", ""))
        if (snap == null || !snap.autoNotify || snap.grade == 0) return

        val now = ZonedDateTime.now(Config.ZONE)
        var index = 0
        for (dayOffset in 0L..1L) {
            val date = now.toLocalDate().plusDays(dayOffset)
            for ((i, lesson) in snap.lessonsOn(date).withIndex()) {
                if (lesson == null || index >= MAX) continue
                val period = i + 1
                val decision = snap.decide(date, period)
                if (decision.kind != Kind.BAN) continue
                val start = snap.startOf(period) ?: continue
                val at = ZonedDateTime.of(date, start, Config.ZONE).minusMinutes(snap.notifyBefore.toLong())
                if (!at.isAfter(now)) continue
                val title = "${period}교시 ${lesson.subject} · 전자기기 사용 불가"
                val body = "이번 시간에는 전자기기를 사용할 수 없어요. 전자기기를 정리해 주세요." +
                    (decision.note?.let { " ($it)" } ?: "")
                val pi = pending(ctx, index, title, body)
                val time = at.toInstant().toEpochMilli()
                try {
                    if (Build.VERSION.SDK_INT < 31 || am.canScheduleExactAlarms()) {
                        am.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, time, pi)
                    } else {
                        am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, time, pi)
                    }
                } catch (_: SecurityException) {
                    am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, time, pi)
                }
                index++
            }
        }
    }

    private fun pending(ctx: Context, index: Int, title: String, body: String): PendingIntent {
        val intent = Intent(ctx, AlarmReceiver::class.java)
            .putExtra("id", 1000 + index)
            .putExtra("title", title)
            .putExtra("body", body)
        return PendingIntent.getBroadcast(ctx, index, intent, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
    }
}
