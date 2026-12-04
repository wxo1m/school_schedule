package io.github.wxo1m.padtime.core

import java.time.ZoneId

object Config {
    const val SITE_URL = "https://wxo1m.github.io/school_schedule/"
    const val TIMETABLE_URL = SITE_URL + "data/timetable.json"
    const val SUPABASE_URL = "https://zwpiqnsbfkmokigqbznh.supabase.co"

    // 공개해도 되는 키(publishable key)입니다.
    const val SUPABASE_KEY = "sb_publishable_7Yp37QLRwpEwRXufdU72ug_zcWG8p8c"
    val ZONE: ZoneId = ZoneId.of("Asia/Seoul")
}
