#!/usr/bin/env python3
"""컴시간알리미에서 학교 전체 시간표를 받아 site/data/timetable.json 으로 저장합니다.

사용법: python scripts/sync_timetable.py <출력 파일> [이전에 배포된 파일]

- 학교 이름/코드는 Supabase settings 테이블(공개 읽기)에서 읽습니다.
- 컴시간 접속에 실패하면 이전에 배포된 시간표를 그대로 유지하고 오류만 기록합니다.
- 내용이 바뀌었는지 GITHUB_OUTPUT 의 changed=true/false 로 알려 줍니다.
"""
import datetime as dt
import json
import os
import re
import sys
import urllib.request

SUPABASE_URL = os.environ.get("SUPABASE_URL", "").rstrip("/")
SUPABASE_KEY = os.environ.get("SUPABASE_KEY", "")
KST = dt.timezone(dt.timedelta(hours=9))


def load_json(path):
    try:
        with open(path, encoding="utf-8") as f:
            data = json.load(f)
        return data if isinstance(data, dict) else {}
    except (OSError, ValueError):
        return {}


def load_settings():
    url = f"{SUPABASE_URL}/rest/v1/settings?id=eq.1&select=school_name,school_region,school_code"
    req = urllib.request.Request(url, headers={"apikey": SUPABASE_KEY})
    with urllib.request.urlopen(req, timeout=20) as res:
        rows = json.load(res)
    return rows[0] if rows else {}


def monday_of(day):
    return day - dt.timedelta(days=day.weekday())


def parse_date(value):
    m = re.search(r"(\d{4})\D?(\d{1,2})\D?(\d{1,2})", str(value or ""))
    if not m:
        return None
    try:
        return dt.date(int(m.group(1)), int(m.group(2)), int(m.group(3)))
    except ValueError:
        return None


def parse_period_times(day_time):
    times = []
    for item in day_time or []:
        m = re.search(r"(\d{1,2}):(\d{2})", str(item))
        if m:
            times.append(f"{int(m.group(1)):02d}:{m.group(2)}")
    return times


def build_classes(tt):
    classes = {}
    for g, grade in enumerate(tt.timetable):
        if g == 0:
            continue
        for c, cls in enumerate(grade):
            if c == 0:
                continue
            days = []
            for d in range(1, len(cls)):
                lessons = []
                for item in cls[d]:
                    if item.subject:
                        lesson = {"s": item.subject, "t": item.teacher}
                        if item.replaced:
                            lesson["r"] = True
                        lessons.append(lesson)
                    else:
                        lessons.append(None)
                while lessons and lessons[-1] is None:
                    lessons.pop()
                days.append(lessons)
            if any(days):
                classes[f"{g}-{c}"] = days
    return classes


def resolve_school(name, region, code):
    """학교 코드를 정합니다. (상태, 학교 정보, 후보 목록)을 돌려줍니다."""
    from pycomcigan import get_school_code

    rows = get_school_code(name)  # [[지역코드, 지역명, 학교명, 학교코드], ...]
    found = [{"region": r[1], "name": r[2], "code": int(r[3])} for r in rows]
    if code:
        match = [s for s in found if s["code"] == int(code)]
        if match:
            return "ok", match[0], []
        return "not_found", None, found
    exact = [s for s in found if s["name"] == name] or found
    if region:
        exact = [s for s in exact if s["region"] == region] or exact
    if len(exact) == 1:
        return "ok", exact[0], []
    if not exact:
        return "not_found", None, []
    return "multiple", None, exact[:30]


def fetch(settings):
    from pycomcigan import TimeTable

    name = (settings.get("school_name") or "").strip()
    out = {"status": "no_school", "message": "관리자 화면에서 학교를 설정해 주세요.",
           "school": None, "candidates": [], "period_times": [], "weeks": []}
    if not name:
        return out

    status, school, candidates = resolve_school(name, settings.get("school_region"), settings.get("school_code"))
    out["candidates"] = candidates
    if status == "not_found":
        out.update(status="not_found", message=f"컴시간알리미에서 '{name}'을(를) 찾지 못했습니다.")
        return out
    if status == "multiple":
        out.update(status="multiple", message=f"'{name}'(으)로 여러 학교가 검색됩니다. 관리자 화면에서 학교를 골라 주세요.")
        return out

    out["school"] = school
    this_monday = monday_of(dt.datetime.now(KST).date())
    for week_num in (0, 1):
        try:
            tt = TimeTable(school["name"], school_code=school["code"], week_num=week_num)
        except Exception:
            if week_num == 0:
                raise
            break  # 다음 주 시간표가 아직 없을 수 있음
        start = parse_date(tt.start_date)
        start = monday_of(start) if start else this_monday + dt.timedelta(days=7 * week_num)
        if not out["period_times"]:
            out["period_times"] = parse_period_times(tt.day_time)
        out["weeks"].append({"start": start.isoformat(), "updated": str(tt.update_date or ""),
                             "classes": build_classes(tt)})
    out.update(status="ok", message="")
    return out


def main():
    out_path = sys.argv[1]
    prev = load_json(sys.argv[2]) if len(sys.argv) > 2 else {}
    if not prev:
        prev = load_json(out_path)

    try:
        result = fetch(load_settings())
        result["last_error"] = None
    except Exception as error:  # 컴시간 구조 변경, 네트워크 오류 등
        print(f"::warning::시간표를 받지 못했습니다: {error}", file=sys.stderr)
        if prev.get("weeks"):
            result = dict(prev)
            result["status"] = "stale"
            result["message"] = "컴시간알리미에 접속하지 못해 마지막으로 받은 시간표를 보여 줍니다."
        else:
            result = {"status": "error", "message": "시간표를 아직 받지 못했습니다.",
                      "school": None, "candidates": [], "period_times": [], "weeks": []}
        result["last_error"] = str(error)[:300]

    comparable = lambda d: {k: v for k, v in d.items() if k != "generated_at"}
    result = {"version": 1, "generated_at": dt.datetime.now(KST).isoformat(timespec="minutes"), **result}
    changed = comparable(result) != comparable(prev) if prev else True

    os.makedirs(os.path.dirname(out_path) or ".", exist_ok=True)
    with open(out_path, "w", encoding="utf-8") as f:
        json.dump(result, f, ensure_ascii=False, separators=(",", ":"))

    print(f"status={result['status']} weeks={len(result.get('weeks', []))} changed={changed}")
    if result.get("school"):
        print(f"  학교: {result['school']['name']} ({result['school']['region']}) code={result['school']['code']}")
    for c in result.get("candidates", [])[:5]:
        print(f"  후보: {c['name']} ({c['region']}) code={c['code']}")
    for w in result.get("weeks", []):
        print(f"  주 시작 {w['start']}: {len(w['classes'])}개 반")
    if os.environ.get("GITHUB_OUTPUT"):
        with open(os.environ["GITHUB_OUTPUT"], "a") as f:
            f.write(f"changed={'true' if changed else 'false'}\n")


if __name__ == "__main__":
    main()
