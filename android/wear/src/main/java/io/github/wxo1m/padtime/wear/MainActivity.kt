package io.github.wxo1m.padtime.wear

import android.app.Activity
import android.graphics.Color
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.util.TypedValue
import android.view.Gravity
import android.view.View
import android.widget.Button
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import io.github.wxo1m.padtime.core.Config
import io.github.wxo1m.padtime.core.Kind
import io.github.wxo1m.padtime.core.Repo
import java.text.SimpleDateFormat
import java.time.LocalDateTime
import java.util.Date
import java.util.Locale

/** 워치 화면: 지금(또는 다음) 수업의 전자기기 사용 여부를 크게 보여 줍니다. */
class MainActivity : Activity() {
    private lateinit var repo: Repo
    private lateinit var scroll: ScrollView
    private lateinit var box: LinearLayout
    private val handler = Handler(Looper.getMainLooper())
    private val tick = object : Runnable {
        override fun run() {
            if (!picking) render()
            handler.postDelayed(this, 30_000)
        }
    }
    private var picking = false
    private var pickGrade = 1
    private var pickClass = 1

    private val green = Color.parseColor("#22C55E")
    private val red = Color.parseColor("#EF4444")
    private val gray = Color.parseColor("#64748B")

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        repo = Repo(this)
        scroll = ScrollView(this).apply { isFillViewport = true; setBackgroundColor(Color.BLACK) }
        box = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER_HORIZONTAL
            setPadding(dp(20), dp(28), dp(20), dp(44))
        }
        scroll.addView(box)
        setContentView(scroll)
        picking = !repo.hasClass
        if (repo.hasClass) { pickGrade = repo.grade; pickClass = repo.classNo }
    }

    override fun onResume() {
        super.onResume()
        render()
        handler.postDelayed(tick, 30_000)
        Thread {
            repo.sync()
            runOnUiThread { if (!picking) render() }
        }.start()
        scroll.requestFocus() // 베젤·크라운으로 스크롤
    }

    override fun onPause() {
        super.onPause()
        handler.removeCallbacks(tick)
    }

    // ---------- 화면 ----------
    private fun render() {
        box.removeAllViews()
        if (picking) renderPicker() else renderStatus()
    }

    private fun renderStatus() {
        val snap = repo.snapshot()
        if (snap == null) {
            add(text("시간표를 불러오는 중…", 15f, Color.WHITE))
            return
        }
        val now = LocalDateTime.now(Config.ZONE)
        val today = now.toLocalDate()
        add(text("${snap.grade}학년 ${snap.classNo}반 ›", 13f, Color.LTGRAY).apply {
            setOnClickListener { picking = true; render() }
        })

        val lessons = snap.lessonsOn(today)
        val cn = snap.currentOrNext(now)
        if (cn == null) {
            val msg = if (lessons.none { it != null }) "오늘은 수업이 없어요" else "오늘 수업이 끝났어요"
            add(text(msg, 18f, Color.WHITE, bold = true).apply { setPadding(0, dp(18), 0, dp(18)) })
        } else {
            val (period, current) = cn
            val lesson = lessons[period - 1]!!
            val decision = snap.decide(today, period)
            val start = snap.startOf(period)?.toString() ?: ""
            add(text(if (current) "지금 ${period}교시" else "다음 ${period}교시 · $start", 13f, Color.WHITE).apply { setPadding(0, dp(6), 0, 0) })
            add(text(lesson.subject, 20f, Color.WHITE, bold = true))
            val color = when (decision.kind) { Kind.OK -> green; Kind.BAN -> red; Kind.DEF -> gray }
            add(text(decision.label, 22f, Color.WHITE, bold = true).apply {
                background = GradientDrawable().apply { cornerRadius = dp(16).toFloat(); setColor(color) }
                setPadding(dp(14), dp(8), dp(14), dp(8))
            }, top = 6)
            decision.note?.let { add(text(it, 12f, Color.LTGRAY), top = 4) }
        }

        if (lessons.any { it != null }) {
            add(text("오늘", 12f, Color.GRAY), top = 16)
            for ((i, lesson) in lessons.withIndex()) {
                if (lesson == null) continue
                val d = snap.decide(today, i + 1)
                val color = when (d.kind) { Kind.OK -> green; Kind.BAN -> red; Kind.DEF -> Color.GRAY }
                val mark = when (d.kind) { Kind.OK -> "가능"; Kind.BAN -> "불가"; Kind.DEF -> "기본" }
                val row = LinearLayout(this).apply {
                    orientation = LinearLayout.HORIZONTAL
                    gravity = Gravity.CENTER_VERTICAL
                    setPadding(0, dp(3), 0, dp(3))
                }
                row.addView(text("${i + 1}  ${lesson.subject}", 14f, Color.WHITE).apply { gravity = Gravity.START },
                    LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f))
                row.addView(text(mark, 13f, color, bold = true))
                box.addView(row, LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT))
            }
        }
        if (snap.syncedAt > 0) {
            val t = SimpleDateFormat("M/d HH:mm", Locale.KOREA).format(Date(snap.syncedAt))
            add(text("$t 갱신", 11f, Color.GRAY), top = 14)
        }
    }

    private fun renderPicker() {
        val classes = repo.snapshot()?.classes.orEmpty()
        val grades = classes.keys.toList().ifEmpty { (1..3).toList() }
        if (pickGrade !in grades) pickGrade = grades.first()
        val classNos = classes[pickGrade].orEmpty().ifEmpty { (1..15).toList() }
        if (pickClass !in classNos) pickClass = classNos.first()

        add(text("학년·반 선택", 15f, Color.WHITE, bold = true))
        add(stepper("${pickGrade}학년", { pickGrade = prev(grades, pickGrade); render() }, { pickGrade = next(grades, pickGrade); render() }), top = 10)
        add(stepper("${pickClass}반", { pickClass = prev(classNos, pickClass); render() }, { pickClass = next(classNos, pickClass); render() }), top = 6)
        add(Button(this).apply {
            text = "확인"
            setOnClickListener {
                repo.setClass(pickGrade, pickClass)
                picking = false
                render()
                Thread { repo.sync(); runOnUiThread { if (!picking) render() } }.start()
            }
        }, top = 10)
    }

    private fun prev(list: List<Int>, v: Int) = list[(list.indexOf(v) - 1 + list.size) % list.size]
    private fun next(list: List<Int>, v: Int) = list[(list.indexOf(v) + 1) % list.size]

    private fun stepper(label: String, onMinus: () -> Unit, onPlus: () -> Unit): View {
        val row = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL; gravity = Gravity.CENTER }
        val size = dp(44)
        row.addView(Button(this).apply { text = "−"; setOnClickListener { onMinus() } }, LinearLayout.LayoutParams(size, size))
        row.addView(text(label, 18f, Color.WHITE, bold = true), LinearLayout.LayoutParams(dp(84), LinearLayout.LayoutParams.WRAP_CONTENT))
        row.addView(Button(this).apply { text = "+"; setOnClickListener { onPlus() } }, LinearLayout.LayoutParams(size, size))
        return row
    }

    // ---------- 도우미 ----------
    private fun dp(v: Int) = TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_DIP, v.toFloat(), resources.displayMetrics).toInt()

    private fun text(s: String, sp: Float, color: Int, bold: Boolean = false) = TextView(this).apply {
        text = s
        setTextSize(TypedValue.COMPLEX_UNIT_SP, sp)
        setTextColor(color)
        gravity = Gravity.CENTER
        if (bold) typeface = Typeface.DEFAULT_BOLD
    }

    private fun add(v: View, top: Int = 0) {
        val lp = LinearLayout.LayoutParams(LinearLayout.LayoutParams.WRAP_CONTENT, LinearLayout.LayoutParams.WRAP_CONTENT)
        lp.topMargin = dp(top)
        lp.gravity = Gravity.CENTER_HORIZONTAL
        box.addView(v, lp)
    }
}
