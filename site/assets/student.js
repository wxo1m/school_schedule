import {
  DAY_NAMES, select, rpc, callPush, loadTimetable, loadSettings, kstNow, toMin, fromMin,
  addDays, weekFor, classList, decide, kindOf, KIND_LABEL, esc, formatDate, toast,
} from "./common.js";

const $ = (id) => document.getElementById(id);
const state = { tt: null, settings: {}, rules: [], overrides: [], notices: [], view: "today" };
let my = JSON.parse(localStorage.getItem("myClass") || "null"); // {g, c}

// ---------- 데이터 ----------
async function loadAll() {
  const [tt, settings] = await Promise.all([loadTimetable(), loadSettings().catch(() => ({}))]);
  state.tt = tt;
  state.settings = settings;
  setupPicker();
  await loadClassData();
}

const inApp = typeof window.PadTimeApp !== "undefined";
function tellApp() { if (inApp && my) { try { window.PadTimeApp.setClass(my.g, my.c); } catch { /* 앱 아님 */ } } }

async function loadClassData() {
  tellApp();
  if (!my) return render();
  const { ymd } = kstNow();
  const week = weekFor(state.tt, ymd);
  const from = week ? week.start : ymd;
  const since = new Date(Date.now() - 7 * 86400000).toISOString();
  try {
    const [rules, overrides, notices] = await Promise.all([
      select(`weekly_rules?grade=eq.${my.g}&class_no=eq.${my.c}&select=*`),
      select(`date_overrides?grade=eq.${my.g}&class_no=eq.${my.c}&on_date=gte.${from}&on_date=lt.${addDays(from, 14)}&select=*`),
      select(`announcements?created_at=gte.${since}&order=created_at.desc&limit=20&select=*`),
    ]);
    Object.assign(state, { rules, overrides, notices });
  } catch {
    showNotice("설정을 불러오지 못했습니다. 인터넷 연결을 확인해 주세요.");
  }
  render();
}

// ---------- 학년/반 선택 ----------
function setupPicker() {
  const list = classList(state.tt);
  const grade = $("grade"), cls = $("classNo");
  if (!list.length) { grade.hidden = cls.hidden = true; return; }
  grade.hidden = cls.hidden = false;
  if (my && !list.some(([g, cs]) => g === my.g && cs.includes(my.c))) my = null;
  grade.innerHTML = (my ? "" : `<option value="">학년</option>`) +
    list.map(([g]) => `<option value="${g}">${g}학년</option>`).join("");
  if (my) grade.value = my.g;
  const fillClasses = () => {
    const cs = (list.find(([g]) => g === Number(grade.value)) || [0, []])[1];
    cls.innerHTML = (my ? "" : `<option value="">반</option>`) + cs.map((c) => `<option value="${c}">${c}반</option>`).join("");
    if (my && cs.includes(my.c)) cls.value = my.c;
  };
  fillClasses();
  grade.onchange = () => { my = null; fillClasses(); cls.value = ""; };
  cls.onchange = async () => {
    if (!grade.value || !cls.value) return;
    my = { g: Number(grade.value), c: Number(cls.value) };
    localStorage.setItem("myClass", JSON.stringify(my));
    setupPicker();
    await loadClassData();
    await refreshPushClass();
  };
}

// ---------- 화면 ----------
function showNotice(text) { const n = $("notice"); n.textContent = text; n.hidden = !text; }

function lessonsFor(ymd) {
  const week = weekFor(state.tt, ymd);
  const wd = new Date(ymd + "T00:00:00Z").getUTCDay();
  if (!week || wd < 1) return null;
  return week.classes[`${my.g}-${my.c}`]?.[wd - 1] || [];
}

function statusChip(d, small = false) {
  const k = kindOf(d);
  return `<span class="chip ${k}${small ? " sm" : ""}">${k === "ok" ? "●" : k === "ban" ? "✕" : "■"} ${KIND_LABEL[k]}</span>`;
}

function render() {
  const tt = state.tt;
  const now = kstNow();
  $("today").textContent = formatDate(now.ymd);
  if (tt?.school?.name) { $("school").textContent = tt.school.name; document.title = `${tt.school.name} 전자기기 사용 시간`; }
  $("source").textContent = tt?.generated_at
    ? `시간표 출처: 컴시간알리미 · ${tt.generated_at.slice(5, 16).replace("T", " ")} 확인` : "";

  const statusMsg = {
    pending: "시간표를 준비하고 있습니다.", no_school: "아직 학교가 설정되지 않았습니다.",
    not_found: "학교를 찾지 못했습니다. 선생님께 알려 주세요.", multiple: "학교 설정이 필요합니다. 선생님께 알려 주세요.",
    error: "시간표를 받지 못했습니다. 선생님께 알려 주세요.",
  };
  showNotice(tt?.status === "stale" ? tt.message : "");
  if (!tt?.weeks?.length) {
    $("hero").innerHTML = `<div class="hero-empty">${esc(statusMsg[tt?.status] || "시간표가 없습니다.")}</div>`;
    $("schedule").innerHTML = ""; $("announcements").innerHTML = "";
    return;
  }
  if (!my) {
    $("hero").innerHTML = `<div class="hero-empty">위에서 <b>학년</b>과 <b>반</b>을 골라 주세요.</div>`;
    $("schedule").innerHTML = ""; $("announcements").innerHTML = "";
    return;
  }
  renderHero(now);
  renderAnnouncements();
  state.view === "today" ? renderToday(now) : renderWeek(now);
}

function renderHero(now) {
  const lessons = lessonsFor(now.ymd);
  const times = state.tt.period_times || [];
  const len = Number(state.settings.lesson_minutes || 45);
  const ctx = { settings: state.settings, rules: state.rules, overrides: state.overrides };
  const head = `<div class="hero-class">${my.g}학년 ${my.c}반</div>`;

  if (!lessons || !lessons.some(Boolean)) {
    $("hero").className = "hero idle";
    $("hero").innerHTML = `${head}<div class="hero-title">오늘은 수업이 없어요</div>`;
    return;
  }
  let current = null, next = null;
  lessons.forEach((l, i) => {
    if (!l || !times[i]) return;
    const s = toMin(times[i]);
    if (now.minutes >= s && now.minutes < s + len) current = i + 1;
    else if (!next && !current && now.minutes < s) next = i + 1;
  });
  const p = current || next;
  if (!p) {
    $("hero").className = "hero idle";
    $("hero").innerHTML = `${head}<div class="hero-title">오늘 수업이 모두 끝났어요</div>`;
    return;
  }
  const l = lessons[p - 1];
  const d = decide(ctx, now.ymd, my.g, my.c, p);
  const s = toMin(times[p - 1]);
  const when = current
    ? `지금 ${p}교시 · ${fromMin(s)}~${fromMin(s + len)}`
    : `다음 ${p}교시 · ${fromMin(s)} 시작 (${s - now.minutes}분 후)`;
  const k = kindOf(d);
  $("hero").className = `hero ${k}`;
  $("hero").innerHTML = `
    ${head}
    <div class="hero-when">${esc(when)}</div>
    <div class="hero-subject">${esc(l.s)}${l.r ? ` <span class="tag">변경</span>` : ""}</div>
    <div class="hero-status">${k === "ok" ? "전자기기 사용 가능" : "전자기기 사용 불가"}</div>
    ${k === "def" ? `<div class="hero-note">따로 허용되지 않은 수업이에요. (기본 불가)</div>` : ""}
    ${d.note ? `<div class="hero-note">${esc(d.note)}</div>` : ""}`;
}

function renderAnnouncements() {
  const mine = state.notices.filter((n) => (!n.grade || n.grade === my.g) && (!n.class_no || n.class_no === my.c)).slice(0, 3);
  $("announcements").innerHTML = mine.map((n) => `
    <div class="announce">
      <div class="announce-title">${esc(n.title)}</div>
      ${n.body ? `<div>${esc(n.body)}</div>` : ""}
      <div class="muted small">${esc(n.created_by || "")} · ${new Date(n.created_at).toLocaleString("ko-KR", { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" })}</div>
    </div>`).join("");
}

function renderToday(now) {
  const lessons = lessonsFor(now.ymd);
  const times = state.tt.period_times || [];
  const ctx = { settings: state.settings, rules: state.rules, overrides: state.overrides };
  if (!lessons || !lessons.some(Boolean)) { $("schedule").innerHTML = `<p class="muted pad">오늘은 수업이 없어요.</p>`; return; }
  const len = Number(state.settings.lesson_minutes || 45);
  $("schedule").innerHTML = `<ol class="periods">${lessons.map((l, i) => {
    if (!l) return "";
    const p = i + 1, d = decide(ctx, now.ymd, my.g, my.c, p);
    const s = times[i] ? toMin(times[i]) : null;
    const isNow = s !== null && now.minutes >= s && now.minutes < s + len;
    return `<li class="${isNow ? "now" : ""}">
      <div class="p-num">${p}<small>교시</small></div>
      <div class="p-body"><div class="p-subj">${esc(l.s)}${l.r ? ` <span class="tag">변경</span>` : ""}</div>
        <div class="muted small">${s !== null ? fromMin(s) : ""}${l.t ? ` · ${esc(l.t)}` : ""}${d.note ? ` · ${esc(d.note)}` : ""}</div></div>
      ${statusChip(d)}
    </li>`;
  }).join("")}</ol>`;
}

function renderWeek(now) {
  const week = weekFor(state.tt, now.ymd) || state.tt.weeks[0];
  const days = week.classes[`${my.g}-${my.c}`] || [];
  const ctx = { settings: state.settings, rules: state.rules, overrides: state.overrides };
  const maxP = Math.max(0, ...days.map((d) => d.length));
  let html = `<div class="table-wrap"><table class="week"><thead><tr><th></th>`;
  days.forEach((_, i) => {
    const ymd = addDays(week.start, i);
    html += `<th class="${ymd === now.ymd ? "today" : ""}">${DAY_NAMES[i + 1]}<br><small>${Number(ymd.slice(8))}일</small></th>`;
  });
  html += `</tr></thead><tbody>`;
  for (let p = 1; p <= maxP; p++) {
    html += `<tr><th>${p}</th>`;
    days.forEach((day, i) => {
      const l = day[p - 1];
      const ymd = addDays(week.start, i);
      if (!l) { html += `<td></td>`; return; }
      const d = decide(ctx, ymd, my.g, my.c, p);
      const k = kindOf(d);
      html += `<td class="cell ${k}" title="${KIND_LABEL[k]}">${esc(l.s)}<span class="mark">${{ ok: "가능", ban: "불가", def: "기본" }[k]}</span></td>`;
    });
    html += `</tr>`;
  }
  html += `</tbody></table></div><p class="muted small pad"><span class="nowrap"><span class="key ok"></span>사용 가능</span> · <span class="nowrap"><span class="key ban"></span>사용 불가(선생님 지정)</span> · <span class="nowrap"><span class="key def"></span>기본 불가</span></p>`;
  $("schedule").innerHTML = html;
}

// ---------- 탭 ----------
function setView(v) {
  state.view = v;
  $("tabToday").setAttribute("aria-selected", v === "today");
  $("tabWeek").setAttribute("aria-selected", v === "week");
  render();
}
$("tabToday").onclick = () => setView("today");
$("tabWeek").onclick = () => setView("week");

// ---------- 웹 푸시 ----------
const isIOS = /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
const isStandalone = matchMedia("(display-mode: standalone)").matches || navigator.standalone === true;
const pushSupported = "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;

function b64ToBytes(b64) {
  const s = atob((b64 + "=".repeat((4 - (b64.length % 4)) % 4)).replace(/-/g, "+").replace(/_/g, "/"));
  return Uint8Array.from(s, (ch) => ch.charCodeAt(0));
}
async function currentSub() {
  if (!pushSupported) return null;
  const reg = await navigator.serviceWorker.getRegistration();
  return reg ? reg.pushManager.getSubscription() : null;
}
async function saveSub(sub) {
  const j = sub.toJSON();
  await rpc("push_subscribe", { p_endpoint: j.endpoint, p_p256dh: j.keys.p256dh, p_auth: j.keys.auth, p_grade: my.g, p_class: my.c });
}
async function refreshPushClass() {
  const sub = await currentSub().catch(() => null);
  if (sub && my) { await saveSub(sub).catch(() => {}); }
  await updatePushUI();
}

async function updatePushUI() {
  const btn = $("pushBtn"), text = $("pushText");
  $("iosHelp").hidden = true;
  if (inApp) {
    const allowed = (() => { try { return window.PadTimeApp.notificationsAllowed(); } catch { return true; } })();
    btn.hidden = allowed;
    btn.textContent = "알림 허용하기"; btn.className = "btn primary";
    btn.onclick = () => window.PadTimeApp.openNotificationSettings();
    text.textContent = allowed
      ? `${my ? `${my.g}학년 ${my.c}반 ` : ""}알림이 켜져 있어요. 선생님이 사용 불가로 정한 수업 전과 선생님 공지를 알려 드려요.`
      : "알림이 꺼져 있어요. 아래 버튼을 눌러 알림을 허용해 주세요.";
    return;
  }
  if (!pushSupported) {
    btn.hidden = true;
    if (isIOS && !isStandalone) { $("iosHelp").hidden = false; text.textContent = "홈 화면에 추가하면 알림을 받을 수 있어요."; }
    else text.textContent = "이 브라우저는 알림을 지원하지 않아요.";
    return;
  }
  btn.hidden = false;
  if (Notification.permission === "denied") {
    btn.hidden = true;
    text.textContent = "알림이 차단되어 있어요. 설정 앱에서 이 앱의 알림을 허용해 주세요.";
    return;
  }
  const sub = await currentSub().catch(() => null);
  btn.dataset.on = sub ? "1" : "";
  btn.textContent = sub ? "알림 끄기" : "알림 받기";
  btn.className = sub ? "btn" : "btn primary";
  text.textContent = sub
    ? `${my ? `${my.g}학년 ${my.c}반 ` : ""}알림을 받고 있어요. 전자기기 사용 불가인 수업 전에 알려 드려요.`
    : "선생님이 전자기기 사용 불가로 정한 수업 전에 알려 드려요.";
}

$("pushBtn").onclick = async () => {
  const btn = $("pushBtn");
  if (!my) { toast("먼저 학년과 반을 골라 주세요."); return; }
  btn.disabled = true;
  try {
    if (btn.dataset.on) {
      const sub = await currentSub();
      if (sub) { await rpc("push_unsubscribe", { p_endpoint: sub.endpoint }).catch(() => {}); await sub.unsubscribe(); }
      toast("알림을 껐어요.");
    } else {
      const perm = await Notification.requestPermission();
      if (perm !== "granted") { toast("알림이 허용되지 않았어요."); return; }
      const reg = await navigator.serviceWorker.register("sw.js");
      await navigator.serviceWorker.ready;
      const key = state.settings.vapid_public;
      if (!key) throw new Error("알림 설정을 불러오지 못했어요.");
      const sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64ToBytes(key) });
      await saveSub(sub);
      await callPush({ mode: "test", endpoint: sub.endpoint }).catch(() => {});
      toast("알림을 켰어요.", "ok");
    }
  } catch (e) {
    toast(e.message || "알림 설정에 실패했어요.", "err");
  } finally {
    btn.disabled = false;
    updatePushUI();
  }
};

// ---------- 시작 ----------
if (pushSupported && !inApp) navigator.serviceWorker.register("sw.js").catch(() => {});
if (!inApp && /Android/i.test(navigator.userAgent)) $("androidApp").hidden = false;
loadAll().catch((e) => { $("hero").innerHTML = `<div class="hero-empty">${esc(e.message)}</div>`; }).finally(updatePushUI);
setInterval(render, 30 * 1000);
setInterval(() => loadAll().catch(() => {}), 5 * 60 * 1000);
document.addEventListener("visibilitychange", () => { if (!document.hidden) loadAll().catch(() => {}); });
