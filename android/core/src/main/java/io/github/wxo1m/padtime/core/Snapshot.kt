package io.github.wxo1m.padtime.core

import org.json.JSONArray
import org.json.JSONObject
import java.time.LocalDate
import java.time.LocalDateTime
import java.time.LocalTime
import java.util.TreeMap
import java.util.TreeSet

data class Lesson(val subject: String, val teacher: String, val replaced: Boolean)
data class Rule(val weekday: Int, val period: Int, val allowed: Boolean, val note: String?)
data class DateRule(val date: LocalDate, val period: Int, val allowed: Boolean, val note: String?)
data class Notice(val id: Long, val title: String, val body: String)

/** 초록 가능 / 빨강 불가(선생님 지정) / 회색 기본 불가 */
enum class Kind { OK, BAN, DEF }

data class Decision(val allowed: Boolean, val note: String?, val set: Boolean) {
    val kind: Kind
        get() = when {
            allowed -> Kind.OK
            set -> Kind.BAN
            else -> Kind.DEF
        }
    val label: String
        get() = when (kind) {
            Kind.OK -> "사용 가능"
            Kind.BAN -> "사용 불가"
            Kind.DEF -> "기본 불가"
        }
}

private fun JSONObject.str(key: String): String? =
    if (!has(key) || isNull(key)) null else optString(key).takeIf { it.isNotBlank() }

private fun JSONObject.intOrNull(key: String): Int? =
    if (!has(key) || isNull(key)) null else optInt(key)

class Snapshot(
    val schoolName: String,
    val periodTimes: List<LocalTime?>,
    /** 주 시작(월요일) -> 요일별 교시 목록 (내 반만) */
    val weeks: Map<LocalDate, List<List<Lesson?>>>,
    /** 학년 -> 반 목록 */
    val classes: Map<Int, List<Int>>,
    val lessonMinutes: Int,
    val notifyBefore: Int,
    val autoNotify: Boolean,
    val defaultAllowed: Boolean,
    val rules: List<Rule>,
    val dateRules: List<DateRule>,
    val notices: List<Notice>,
    val grade: Int,
    val classNo: Int,
    val syncedAt: Long,
) {
    fun lessonsOn(date: LocalDate): List<Lesson?> {
        val dow = date.dayOfWeek.value // 1=월
        if (dow > 6) return emptyList()
        val start = date.minusDays((dow - 1).toLong())
        return weeks[start]?.getOrNull(dow - 1) ?: emptyList()
    }

    fun decide(date: LocalDate, period: Int): Decision {
        dateRules.firstOrNull { it.date == date && it.period == period }
            ?.let { return Decision(it.allowed, it.note, true) }
        rules.firstOrNull { it.weekday == date.dayOfWeek.value && it.period == period }
            ?.let { return Decision(it.allowed, it.note, true) }
        return Decision(defaultAllowed, null, false)
    }

    fun startOf(period: Int): LocalTime? = periodTimes.getOrNull(period - 1)

    /** 지금 수업 중이면 (교시, true), 아니면 오늘 다음 수업 (교시, false), 없으면 null */
    fun currentOrNext(now: LocalDateTime): Pair<Int, Boolean>? {
        val lessons = lessonsOn(now.toLocalDate())
        val t = now.toLocalTime()
        for ((i, lesson) in lessons.withIndex()) {
            if (lesson == null) continue
            val s = startOf(i + 1) ?: continue
            if (!t.isBefore(s) && t.isBefore(s.plusMinutes(lessonMinutes.toLong()))) return Pair(i + 1, true)
        }
        for ((i, lesson) in lessons.withIndex()) {
            if (lesson == null) continue
            val s = startOf(i + 1) ?: continue
            if (t.isBefore(s)) return Pair(i + 1, false)
        }
        return null
    }

    companion object {
        fun parse(
            timetable: String, settings: String?, rules: String?, overrides: String?, notices: String?,
            grade: Int, classNo: Int, syncedAt: Long,
        ): Snapshot {
            val j = JSONObject(timetable)
            val timesJson = j.optJSONArray("period_times") ?: JSONArray()
            val times = (0 until timesJson.length()).map { runCatching { LocalTime.parse(timesJson.getString(it)) }.getOrNull() }

            val weeks = LinkedHashMap<LocalDate, List<List<Lesson?>>>()
            val classSet = TreeMap<Int, TreeSet<Int>>()
            val weeksJson = j.optJSONArray("weeks") ?: JSONArray()
            for (i in 0 until weeksJson.length()) {
                val w = weeksJson.getJSONObject(i)
                val cls = w.optJSONObject("classes") ?: continue
                for (key in cls.keys()) {
                    val parts = key.split("-")
                    val g = parts.getOrNull(0)?.toIntOrNull() ?: continue
                    val c = parts.getOrNull(1)?.toIntOrNull() ?: continue
                    classSet.getOrPut(g) { TreeSet() }.add(c)
                }
                val days = cls.optJSONArray("$grade-$classNo") ?: continue
                val start = runCatching { LocalDate.parse(w.getString("start")) }.getOrNull() ?: continue
                weeks[start] = (0 until days.length()).map { d ->
                    val arr = days.optJSONArray(d) ?: JSONArray()
                    (0 until arr.length()).map { p ->
                        val o = if (arr.isNull(p)) null else arr.optJSONObject(p)
                        o?.let { Lesson(it.optString("s"), it.str("t") ?: "", it.optBoolean("r")) }
                    }
                }
            }

            val s = settings?.let { runCatching { JSONArray(it).optJSONObject(0) }.getOrNull() }
            val ruleList = rules?.let { raw ->
                val a = JSONArray(raw)
                (0 until a.length()).map { a.getJSONObject(it) }.map {
                    Rule(it.getInt("weekday"), it.getInt("period"), it.getBoolean("allowed"), it.str("note"))
                }
            } ?: emptyList()
            val dateList = overrides?.let { raw ->
                val a = JSONArray(raw)
                (0 until a.length()).map { a.getJSONObject(it) }.mapNotNull {
                    val d = runCatching { LocalDate.parse(it.getString("on_date")) }.getOrNull() ?: return@mapNotNull null
                    DateRule(d, it.getInt("period"), it.getBoolean("allowed"), it.str("note"))
                }
            } ?: emptyList()
            val noticeList = notices?.let { raw ->
                val a = JSONArray(raw)
                (0 until a.length()).map { a.getJSONObject(it) }.filter {
                    val g = it.intOrNull("grade")
                    val c = it.intOrNull("class_no")
                    (g == null || g == grade) && (c == null || c == classNo)
                }.map { Notice(it.getLong("id"), it.optString("title"), it.str("body") ?: "") }
            } ?: emptyList()

            return Snapshot(
                schoolName = j.optJSONObject("school")?.str("name") ?: "",
                periodTimes = times,
                weeks = weeks,
                classes = classSet.mapValues { it.value.toList() },
                lessonMinutes = s?.optInt("lesson_minutes", 45) ?: 45,
                notifyBefore = s?.optInt("notify_before_min", 2) ?: 2,
                autoNotify = s?.optBoolean("auto_notify", true) ?: true,
                defaultAllowed = s?.optBoolean("default_allowed", false) ?: false,
                rules = ruleList,
                dateRules = dateList,
                notices = noticeList,
                grade = grade,
                classNo = classNo,
                syncedAt = syncedAt,
            )
        }
    }
}
