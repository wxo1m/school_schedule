package io.github.wxo1m.padtime.core

import android.content.Context
import java.io.IOException
import java.net.HttpURLConnection
import java.net.URL
import java.net.URLEncoder
import java.time.Duration
import java.time.Instant
import java.time.LocalDate

/** 시간표·설정을 받아 기기에 저장해 두고, 인터넷이 안 될 때는 저장된 것을 씁니다. */
class Repo(context: Context) {
    private val prefs = context.applicationContext.getSharedPreferences("padtime", Context.MODE_PRIVATE)

    val grade: Int get() = prefs.getInt("grade", 0)
    val classNo: Int get() = prefs.getInt("class_no", 0)
    val hasClass: Boolean get() = grade > 0 && classNo > 0

    /** 반이 바뀌었으면 true */
    fun setClass(g: Int, c: Int): Boolean {
        if (g == grade && c == classNo) return false
        prefs.edit().putInt("grade", g).putInt("class_no", c).putLong("last_notice", -1).apply()
        return true
    }

    /** 이미 알린 선생님 공지 중 가장 큰 번호 (-1: 아직 기준 없음) */
    var lastNoticeId: Long
        get() = prefs.getLong("last_notice", -1)
        set(v) { prefs.edit().putLong("last_notice", v).apply() }

    private fun get(url: String, supabase: Boolean): String {
        val conn = URL(url).openConnection() as HttpURLConnection
        conn.connectTimeout = 15000
        conn.readTimeout = 15000
        conn.useCaches = false
        if (supabase) conn.setRequestProperty("apikey", Config.SUPABASE_KEY)
        try {
            val code = conn.responseCode
            if (code !in 200..299) throw IOException("HTTP $code")
            return conn.inputStream.bufferedReader(Charsets.UTF_8).use { it.readText() }
        } finally {
            conn.disconnect()
        }
    }

    /** 서버에서 새로 받아 저장합니다. 실패하면 false (이전 자료는 그대로). */
    fun sync(): Boolean = try {
        val today = LocalDate.now(Config.ZONE)
        val api = "${Config.SUPABASE_URL}/rest/v1"
        val edit = prefs.edit()
            .putString("tt", get(Config.TIMETABLE_URL + "?t=" + System.currentTimeMillis(), false))
            .putString("settings", get("$api/settings?id=eq.1&select=lesson_minutes,notify_before_min,auto_notify,default_allowed", true))
        if (hasClass) {
            val q = "grade=eq.$grade&class_no=eq.$classNo"
            val since = URLEncoder.encode(Instant.now().minus(Duration.ofDays(2)).toString(), "UTF-8")
            edit.putString("rules", get("$api/weekly_rules?$q&select=weekday,period,allowed,note", true))
                .putString("overrides", get("$api/date_overrides?$q&on_date=gte.${today.minusDays(1)}&on_date=lt.${today.plusDays(9)}&select=on_date,period,allowed,note", true))
                .putString("notices", get("$api/announcements?created_at=gte.$since&order=id.desc&limit=20&select=id,title,body,grade,class_no", true))
                .putString("data_for", "$grade-$classNo")
        }
        edit.putLong("synced_at", System.currentTimeMillis()).apply()
        true
    } catch (e: Exception) {
        false
    }

    fun snapshot(): Snapshot? {
        val tt = prefs.getString("tt", null) ?: return null
        val mine = prefs.getString("data_for", "") == "$grade-$classNo"
        return try {
            Snapshot.parse(
                tt, prefs.getString("settings", null),
                if (mine) prefs.getString("rules", null) else null,
                if (mine) prefs.getString("overrides", null) else null,
                if (mine) prefs.getString("notices", null) else null,
                grade, classNo, prefs.getLong("synced_at", 0),
            )
        } catch (e: Exception) {
            null
        }
    }
}
