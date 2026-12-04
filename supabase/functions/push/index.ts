// 웹 푸시 발송 함수
//  - mode "auto":   pg_cron이 1분마다 호출. 수업 시작 N분 전에 반별로 "패드 사용 가능/불가" 알림.
//  - mode "manual": 관리자가 직접 작성한 알림 (관리자 토큰 필요).
//  - mode "test":   학생이 알림 설정 직후 받는 확인 알림 (등록된 구독에만).
import webpush from "npm:web-push@3.6.7";

const TIMETABLE_URL = "https://wxo1m.github.io/school_schedule/data/timetable.json";
const SITE_URL = "https://wxo1m.github.io/school_schedule/";
const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { ...cors, "Content-Type": "application/json" } });

const dbHeaders = {
  apikey: SERVICE_KEY,
  Authorization: `Bearer ${SERVICE_KEY}`,
  "Content-Type": "application/json",
};
async function rpc<T>(fn: string, args: Record<string, unknown> = {}): Promise<T> {
  const r = await fetch(`${SUPABASE_URL}/rest/v1/rpc/${fn}`, { method: "POST", headers: dbHeaders, body: JSON.stringify(args) });
  const text = await r.text();
  if (!r.ok) throw new Error(`${fn}: ${text}`);
  return text ? JSON.parse(text) : (null as T);
}
async function select<T>(path: string): Promise<T> {
  const r = await fetch(`${SUPABASE_URL}/rest/v1/${path}`, { headers: dbHeaders });
  if (!r.ok) throw new Error(`${path}: ${await r.text()}`);
  return await r.json();
}

type Sub = { endpoint: string; p256dh: string; auth: string; grade: number; class_no: number };
type Config = { vapid_private: string; vapid_public: string; vapid_subject: string; cron_secret: string };

let configCache: Config | null = null;
async function getConfig(): Promise<Config> {
  if (!configCache) {
    configCache = await rpc<Config>("push_get_config");
    webpush.setVapidDetails(configCache.vapid_subject, configCache.vapid_public, configCache.vapid_private);
  }
  return configCache;
}

async function sendAll(subs: Sub[], payload: Record<string, unknown>) {
  const body = JSON.stringify(payload);
  const gone: string[] = [];
  let sent = 0, failed = 0;
  await Promise.all(subs.map(async (s) => {
    try {
      await webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, body,
        { TTL: 900, urgency: "high" });
      sent++;
    } catch (e) {
      const code = (e as { statusCode?: number }).statusCode;
      if (code === 404 || code === 410) gone.push(s.endpoint);
      failed++;
    }
  }));
  if (gone.length) await rpc("push_remove", { p_endpoints: gone });
  return { sent, failed, removed: gone.length };
}

// ---------- 한국 시간 ----------
function kstNow() {
  const d = new Date(Date.now() + 9 * 3600 * 1000);
  const ymd = d.toISOString().slice(0, 10);
  const weekday = d.getUTCDay(); // 0=일
  const minutes = d.getUTCHours() * 60 + d.getUTCMinutes();
  return { ymd, weekday, minutes };
}
const toMin = (hhmm: string) => { const [h, m] = hhmm.split(":").map(Number); return h * 60 + m; };
const addDays = (ymd: string, n: number) => new Date(Date.parse(ymd + "T00:00:00Z") + n * 86400000).toISOString().slice(0, 10);

type Lesson = { s: string; t?: string; r?: boolean } | null;
type Timetable = {
  status: string;
  period_times: string[];
  weeks: { start: string; classes: Record<string, Lesson[][]> }[];
};

async function autoMode() {
  const settings = (await select<Array<Record<string, unknown>>>("settings?id=eq.1&select=*"))[0];
  if (!settings?.auto_notify) return { skipped: "auto_notify off" };
  const now = kstNow();
  if (now.weekday < 1 || now.weekday > 6) return { skipped: "weekend" };

  const tt: Timetable = await (await fetch(TIMETABLE_URL, { cache: "no-store" })).json();
  if (!tt.weeks?.length || !tt.period_times?.length) return { skipped: "no timetable" };
  const week = tt.weeks.find((w) => w.start <= now.ymd && now.ymd < addDays(w.start, 7));
  if (!week) return { skipped: "no week" };

  const before = Number(settings.notify_before_min ?? 2);
  const period = tt.period_times.findIndex((t) => {
    const s = toMin(t);
    return now.minutes >= s - before && now.minutes <= s + 2;
  }) + 1;
  if (period <= 0) return { skipped: "not near a period" };

  const subs = await rpc<Sub[]>("push_get_subscriptions");
  if (!subs.length) return { period, skipped: "no subscribers" };

  const [rules, overrides] = await Promise.all([
    select<Array<{ grade: number; class_no: number; period: number; allowed: boolean; note: string | null }>>(
      `weekly_rules?weekday=eq.${now.weekday}&select=grade,class_no,period,allowed,note`),
    select<Array<{ grade: number; class_no: number; period: number; allowed: boolean; note: string | null }>>(
      `date_overrides?on_date=eq.${now.ymd}&select=grade,class_no,period,allowed,note`),
  ]);
  const decide = (g: number, c: number, p: number) => {
    const o = overrides.find((x) => x.grade === g && x.class_no === c && x.period === p);
    if (o) return { allowed: o.allowed, note: o.note };
    const r = rules.find((x) => x.grade === g && x.class_no === c && x.period === p);
    if (r) return { allowed: r.allowed, note: r.note };
    return { allowed: Boolean(settings.default_allowed), note: null };
  };

  const byClass = new Map<string, Sub[]>();
  for (const s of subs) {
    const k = `${s.grade}-${s.class_no}`;
    byClass.set(k, [...(byClass.get(k) ?? []), s]);
  }

  const results: Record<string, unknown> = {};
  for (const [key, list] of byClass) {
    const [g, c] = key.split("-").map(Number);
    const day = week.classes[key]?.[now.weekday - 1];
    const lesson = day?.[period - 1];
    if (!lesson?.s) continue;
    const cur = decide(g, c, period);
    const prevLesson = day?.[period - 2];
    const prevAllowed = prevLesson?.s ? decide(g, c, period - 1).allowed : false;
    if (!cur.allowed && !prevAllowed) continue; // 계속 사용 불가인 경우는 알리지 않음
    if (!(await rpc<boolean>("push_claim", { p_key: `auto:${now.ymd}:${key}:${period}` }))) continue;
    const title = cur.allowed
      ? `${period}교시 ${lesson.s} · 패드 사용 가능`
      : `${period}교시 ${lesson.s} · 패드 사용 불가`;
    const body = (cur.allowed ? "이번 시간에는 패드를 사용할 수 있어요." : "패드를 정리해 주세요.")
      + (cur.note ? ` (${cur.note})` : "");
    results[key] = await sendAll(list, { title, body, url: SITE_URL, tag: `period-${period}` });
  }
  return { period, results };
}

async function manualMode(input: Record<string, unknown>) {
  const title = String(input.title ?? "").trim().slice(0, 60);
  const body = String(input.body ?? "").trim().slice(0, 300);
  if (!title) return json({ error: "제목을 입력하세요." }, 400);
  const grade = input.grade ? Number(input.grade) : null;
  const cls = grade && input.class_no ? Number(input.class_no) : null;
  try {
    await rpc("admin_announce", { p_token: input.token, p_title: title, p_body: body, p_grade: grade, p_class: cls });
  } catch {
    return json({ error: "로그인이 필요합니다." }, 401);
  }
  const subs = await rpc<Sub[]>("push_get_subscriptions", { p_grade: grade, p_class: cls });
  return json(await sendAll(subs, { title, body, url: SITE_URL, tag: `notice-${Date.now()}` }));
}

async function testMode(input: Record<string, unknown>) {
  const endpoint = String(input.endpoint ?? "");
  const minute = Math.floor(Date.now() / 60000);
  if (!(await rpc<boolean>("push_claim", { p_key: `test:${endpoint.slice(-60)}:${minute}` }))) {
    return json({ error: "잠시 후 다시 시도하세요." }, 429);
  }
  const subs = (await rpc<Sub[]>("push_get_subscriptions")).filter((s) => s.endpoint === endpoint);
  if (!subs.length) return json({ error: "등록된 알림이 없습니다." }, 404);
  return json(await sendAll(subs, {
    title: "알림이 켜졌어요",
    body: `${subs[0].grade}학년 ${subs[0].class_no}반 패드 사용 알림을 받습니다.`,
    url: SITE_URL, tag: "test",
  }));
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "POST only" }, 405);
  try {
    const input = await req.json().catch(() => ({}));
    const config = await getConfig();
    if (input.mode === "auto") {
      if (req.headers.get("x-cron-secret") !== config.cron_secret) return json({ error: "forbidden" }, 403);
      return json(await autoMode());
    }
    if (input.mode === "manual") return await manualMode(input);
    if (input.mode === "test") return await testMode(input);
    return json({ error: "unknown mode" }, 400);
  } catch (e) {
    console.error(e);
    return json({ error: String((e as Error).message ?? e) }, 500);
  }
});
