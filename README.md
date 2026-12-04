# 패드 사용 시간

학생이 자기 반을 고르면 지금 수업에서 패드(스마트 기기)를 써도 되는지 보여 주는 웹앱입니다.
선생님은 관리자 화면에서 수업별로 허용 여부를 정하고 알림을 보냅니다.

- 학생 화면: `https://wxo1m.github.io/school_schedule/`
- 선생님 화면: `https://wxo1m.github.io/school_schedule/admin.html`

## 구성

| 부분 | 하는 일 |
| --- | --- |
| `site/` | GitHub Pages로 배포되는 정적 사이트 (학생/관리자 화면, 서비스 워커) |
| `scripts/sync_timetable.py` | [pycomcigan](https://pypi.org/project/pycomcigan/)(MIT)으로 컴시간알리미에서 학교 전체 시간표를 받아 `data/timetable.json` 생성 |
| `.github/workflows/deploy.yml` | 평일 낮 30분마다 시간표를 받고, 바뀌었으면 사이트를 다시 배포 |
| `supabase/functions/push` | 웹 푸시 발송 (수업 시작 전 자동 알림, 선생님이 직접 보내는 알림) |
| Supabase DB | 매주 설정, 날짜별 변경, 알림 구독, 선생님 계정 (프로젝트 `school-pad-time`) |

패드 사용 여부는 **날짜별 변경 → 매주 설정 → 기본값(사용 불가)** 순서로 정합니다.

## 처음 설정

1. 저장소 **Settings → Pages → Source** 를 **GitHub Actions** 로 바꿉니다.
2. **Actions** 탭에서 "시간표 동기화 및 사이트 배포"를 한 번 실행합니다.
3. 선생님 화면에 대표 관리자 계정으로 로그인해 **학교·설정**에서 학교 이름을 저장한 뒤, 다시 한 번 실행합니다.

컴시간알리미에 접속하지 못하면 마지막으로 받은 시간표를 유지하고 화면에 안내를 띄웁니다.
컴시간 쪽 구조가 바뀌어 계속 실패하면 보통 pycomcigan 업데이트로 해결되며, 워크플로가 매번 최신 버전을 설치합니다.

## 아이패드 알림

iPadOS 16.4 이상에서, 사파리 **공유 → 홈 화면에 추가** 후 홈 화면 앱에서 **알림 받기**를 눌러야 합니다.
