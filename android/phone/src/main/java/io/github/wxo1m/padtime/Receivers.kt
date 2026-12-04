package io.github.wxo1m.padtime

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent

class AlarmReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        val title = intent.getStringExtra("title") ?: return
        Notifier.show(context, intent.getIntExtra("id", 1000), title, intent.getStringExtra("body") ?: "")
    }
}

/** 휴대폰을 껐다 켜거나 앱을 업데이트하면 알람이 사라지므로 다시 겁니다. */
class BootReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        SyncWorker.schedule(context)
        SyncWorker.runNow(context)
    }
}
