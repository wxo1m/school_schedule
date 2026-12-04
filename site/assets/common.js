import { CONFIG } from "./config.js";

export const DAY_NAMES = ["일", "월", "화", "수", "목", "금", "토"];
const headers = { apikey: CONFIG.supabaseKey, "Content-Type": "application/json" };

const ERRORS = {
  AUTH_REQUIRED: "로그인이 만료되었습니다. 다시 로그인해 주세요.",
  OWNER_ONLY: "대표 관리자만 할 수 있습니다.",
  PASSWORD_TOO_SHORT: "비밀번호는 8자 이상이어야 합니다.",
  WRONG_PASSWORD: "현재 비밀번호가 맞지 않습니다.",
  CANNOT_DELETE_SELF: "자기 계정은 삭제할 수 없습니다.",
  BAD_INPUT: "입력값을 확인해 주세요.",
};

export class ApiError extends Error {
  constructor(code, message) { super(message); this.code = code; }
}

function toError(text, status) {
  let code = "", message = text;
  try { const j = JSON.parse(text); message = j.message || j.error || text; code = j.message || ""; } catch { /* text */ }
  if (/duplicate key/.test(message)) return new ApiError("DUPLICATE", "이미 있는 아이디입니다.");
  for (const k of Object.keys(ERRORS)) if (message.includes(k)) return new ApiError(k, ERRORS[k]);
  return new ApiError(code, status >= 500 || !message ? "서버 오류가 발생했습니다. 잠시 후 다시 시도해 주세요." : message);
}

export async function select(path) {
  const r = await fetch(`${CONFIG.supabaseUrl}/rest/v1/${path}`, { headers });
  if (!r.ok) throw toError(await r.text(), r.status);
  return r.json();
}

export async function rpc(fn, args = {}) {
  const r = await fetch(`${CONFIG.supabaseUrl}/rest/v1/rpc/${fn}`, {
    method: "POST", headers, body: JSON.stringify(args),
  });
  const text = await r.text();
  if (!r.ok) throw toError(text, r.status);
  return text ? JSON.parse(text) : null;
}

export async function callPush(body) {
  const r = await fetch(`${CONFIG.supabaseUrl}/functions/v1/push`, {
    method: "POST", headers, body: JSON.stringify(body),
  });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new ApiError(String(r.status), data.error || "알림 서버 오류가 발생했습니다.");
  return data;
}

export async function loadTimetable() {
  const r = await fetch(`data/timetable.json?t=${Date.now()}`, { cache: "no-store" });
  if (!r.ok) throw new Error("시간표 파일을 불러오지 못했습니다.");
  return r.json();
}

export async function loadSettings() {
  const rows = await select("settings?id=eq.1&select=*");
  return rows[0] || {};
}

// ---------- 날짜/시간 (한국 시간 기준) ----------
export function kstNow() {
  const d = new Date(Date.now() + 9 * 3600 * 1000);
  return {
    ymd: d.toISOString().slice(0, 10),
    weekday: d.getUTCDay(),
    minutes: d.getUTCHours() * 60 + d.getUTCMinutes(),
  };
}
export const toMin = (hhmm) => { const [h, m] = hhmm.split(":").map(Number); return h * 60 + m; };
export const fromMin = (m) => `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
export const addDays = (ymd, n) => new Date(Date.parse(ymd + "T00:00:00Z") + n * 86400000).toISOString().slice(0, 10);
export const weekdayOf = (ymd) => new Date(ymd + "T00:00:00Z").getUTCDay();
export function formatDate(ymd) {
  const [, m, d] = ymd.split("-").map(Number);
  return `${m}월 ${d}일 (${DAY_NAMES[weekdayOf(ymd)]})`;
}

/** 날짜가 포함된 주의 시간표 */
export function weekFor(tt, ymd) {
  return (tt.weeks || []).find((w) => w.start <= ymd && ymd < addDays(w.start, 7)) || null;
}

/** 학년/반 목록: [[1, [1,2,3...]], ...] */
export function classList(tt) {
  const map = new Map();
  for (const w of tt.weeks || []) {
    for (const key of Object.keys(w.classes)) {
      const [g, c] = key.split("-").map(Number);
      if (!map.has(g)) map.set(g, new Set());
      map.get(g).add(c);
    }
  }
  return [...map.entries()].sort((a, b) => a[0] - b[0]).map(([g, s]) => [g, [...s].sort((a, b) => a - b)]);
}

/** 전자기기 사용 여부 판단: 날짜별 변경 > 매주 설정 > 기본값 */
export function decide({ settings, rules, overrides }, ymd, g, c, p) {
  const o = overrides.find((x) => x.on_date === ymd && x.grade === g && x.class_no === c && x.period === p);
  if (o) return { allowed: o.allowed, note: o.note, source: "date" };
  const wd = weekdayOf(ymd);
  const r = rules.find((x) => x.grade === g && x.class_no === c && x.weekday === wd && x.period === p);
  if (r) return { allowed: r.allowed, note: r.note, source: "weekly" };
  return { allowed: !!settings.default_allowed, note: null, source: "default" };
}

/** 화면 표시용 구분: ok(초록 가능) / ban(빨강 불가: 선생님이 정한 불가) / def(회색 기본 불가) */
export function kindOf(d) {
  if (d.allowed) return "ok";
  return d.source === "default" ? "def" : "ban";
}
export const KIND_LABEL = { ok: "사용 가능", ban: "사용 불가", def: "기본 불가" };

export function esc(s) {
  return String(s ?? "").replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch]));
}

export function toast(message, kind = "") {
  let box = document.getElementById("toast");
  if (!box) { box = document.createElement("div"); box.id = "toast"; box.setAttribute("role", "status"); document.body.append(box); }
  box.textContent = message;
  box.className = `show ${kind}`;
  clearTimeout(box._t);
  box._t = setTimeout(() => { box.className = ""; }, 3200);
}
