package io.github.wxo1m.padtime.core

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test
import java.time.LocalDate
import java.time.LocalDateTime

class SnapshotTest {
    private val timetable = """
        {"status":"ok","school":{"name":"대구동부중학교","region":"대구","code":31581},
         "period_times":["08:50","09:45","10:40","11:35","13:20","14:15","15:10"],
         "weeks":[{"start":"2026-11-30","classes":{
            "3-7":[[{"s":"음악","t":"김*수"},{"s":"국어","t":"이*희"},null,{"s":"수학","t":"박*민"}],
                   [],[],[],
                   [{"s":"과학","t":"최*진"},{"s":"체육","t":"정*호","r":true},{"s":"사회","t":"한*영"}]],
            "1-1":[[{"s":"영어","t":"오*나"}]],
            "3-2":[[{"s":"미술","t":"윤*아"}]]}}]}
    """.trimIndent()
    private val settings = """[{"lesson_minutes":45,"notify_before_min":2,"auto_notify":true,"default_allowed":false}]"""
    private val rules = """[{"weekday":5,"period":2,"allowed":false,"note":null},
        {"weekday":5,"period":3,"allowed":true,"note":"조사 활동"},
        {"weekday":1,"period":1,"allowed":false,"note":null}]"""
    private val overrides = """[{"on_date":"2026-11-30","period":1,"allowed":true,"note":"수행평가"}]"""
    private val notices = """[{"id":7,"title":"전체 공지","body":null,"grade":null,"class_no":null},
        {"id":6,"title":"3학년 공지","body":"내용","grade":3,"class_no":null},
        {"id":5,"title":"다른 반","body":"x","grade":3,"class_no":2}]"""

    private fun snap() = Snapshot.parse(timetable, settings, rules, overrides, notices, 3, 7, 0)

    @Test fun parsesMyClassAndClassList() {
        val s = snap()
        assertEquals("대구동부중학교", s.schoolName)
        assertEquals(listOf(1, 3), s.classes.keys.toList())
        assertEquals(listOf(2, 7), s.classes[3])
        val fri = s.lessonsOn(LocalDate.parse("2026-12-04"))
        assertEquals(listOf("과학", "체육", "사회"), fri.map { it?.subject })
        assertEquals(true, fri[1]?.replaced)
        assertNull(s.lessonsOn(LocalDate.parse("2026-11-30"))[2])
        assertEquals(0, s.lessonsOn(LocalDate.parse("2026-12-06")).size) // 일요일
        assertEquals(0, s.lessonsOn(LocalDate.parse("2026-12-11")).size) // 시간표 없는 주
    }

    @Test fun decidesOkBanDefault() {
        val s = snap()
        val fri = LocalDate.parse("2026-12-04")
        assertEquals(Kind.BAN, s.decide(fri, 2).kind)            // 매주 설정 불가 = 빨강
        assertEquals(Kind.OK, s.decide(fri, 3).kind)
        assertEquals("조사 활동", s.decide(fri, 3).note)
        assertEquals(Kind.DEF, s.decide(fri, 1).kind)            // 설정 없음 = 기본 불가
        assertEquals("기본 불가", s.decide(fri, 1).label)
        // 날짜별 변경이 매주 설정보다 우선
        assertEquals(Kind.OK, s.decide(LocalDate.parse("2026-11-30"), 1).kind)
        assertEquals(Kind.BAN, s.decide(LocalDate.parse("2026-12-07"), 1).kind)
    }

    @Test fun findsCurrentOrNextLesson() {
        val s = snap()
        assertEquals(Pair(1, false), s.currentOrNext(LocalDateTime.parse("2026-12-04T08:00")))
        assertEquals(Pair(2, true), s.currentOrNext(LocalDateTime.parse("2026-12-04T09:50")))
        assertEquals(Pair(3, false), s.currentOrNext(LocalDateTime.parse("2026-12-04T10:35"))) // 쉬는 시간
        assertNull(s.currentOrNext(LocalDateTime.parse("2026-12-04T12:00")))                  // 수업 끝
        // 월요일 3교시는 비어 있으므로 10:40에는 다음 수업 4교시
        assertEquals(Pair(4, false), s.currentOrNext(LocalDateTime.parse("2026-11-30T10:40")))
    }

    @Test fun filtersNoticesForMyClass() {
        assertEquals(listOf(7L, 6L), snap().notices.map { it.id })
        assertEquals("", snap().notices.first().body)
    }

    @Test fun worksWithoutRulesOrSettings() {
        val s = Snapshot.parse(timetable, null, null, null, null, 3, 7, 0)
        assertEquals(Kind.DEF, s.decide(LocalDate.parse("2026-12-04"), 2).kind)
        assertEquals(45, s.lessonMinutes)
    }
}
