import {
  DAY_NAMES, select, rpc, callPush, loadTimetable, loadSettings, kstNow, addDays, weekFor,
  classList, decide, esc, formatDate, toast, ApiError,
} from "./common.js";

const $ = (id) => document.getElementById(id);
const S = {
  token: localStorage.getItem("padAdminToken"),
  me: null, tt: null, settings: {}, tab: localStorage.getItem("padAdminTab") || "weekly",
  target: JSON.parse(localStorage.getItem("padAdminTarget") || "null"), // {type:'class', key:'2-3'} | {type:'teacher', name}
  date: kstNow().ymd,
  pending: new Map(),
};

// ---------- 로그인 ----------
async function boot() {
  if (S.token) {
    try { S.me = await rpc("admin_me", { p_token: S.token }); } catch { S.token = null; localStorage.removeItem("padAdminToken"); }
  }
  if (!S.me) { $("loginView").hidden = false; $("appView").hidden = true; $("username").focus(); return; }
  $("loginView").hidden = true; $("appView").hidden = false;
  $("who").textContent = `${S.me.display_name} (${S.me.username})${S.me.is_owner ? " · 대표 관리자" : ""}`;
  [S.tt, S.settings] = await Promise.all([loadTimetable(), loadSettings()]);
  if (S.tt.school?.name) $("schoolName").textContent = `${S.tt.school.name} 전자기기 사용 시간 관리`;
  showStatus();
  if (!S.me.is_owner && S.tab === "settings") S.tab = "weekly";
  renderTab();
}

$("loginForm").onsubmit = async (e) => {
  e.preventDefault();
  $("loginError").textContent = "";
  try {
    const r = await rpc("admin_login", { p_username: $("username").value, p_password: $("password").value });
    if (r.error) {
      $("loginError").textContent = r.error === "LOCKED"
        ? "로그인 실패가 많아 10분 동안 잠겼습니다." : "아이디 또는 비밀번호가 맞지 않습니다.";
      return;
    }
    S.token = r.token; localStorage.setItem("padAdminToken", r.token);
    $("password").value = "";
    boot();
  } catch (err) { $("loginError").textContent = err.message; }
};
$("logoutBtn").onclick = async () => {
  await rpc("admin_logout", { p_token: S.token }).catch(() => {});
  localStorage.removeItem("padAdminToken"); S.token = null; S.me = null; boot();
};

function handleError(e) {
  if (e instanceof ApiError && e.code === "AUTH_REQUIRED") { localStorage.removeItem("padAdminToken"); S.token = null; S.me = null; boot(); }
  toast(e.message || "오류가 발생했습니다.", "err");
}

function showStatus() {
  const tt = S.tt, b = $("statusBanner");
  const msg = {
    pending: "시간표를 아직 받지 않았습니다. 잠시 후 다시 확인해 주세요.",
    no_school: "학교가 설정되지 않았습니다. [학교·설정]에서 학교 이름을 입력해 주세요.",
    not_found: tt.message, multiple: "여러 학교가 검색됩니다. [학교·설정]에서 학교를 골라 주세요.",
    error: `시간표를 받지 못했습니다. ${tt.last_error || ""}`, stale: `${tt.message} (오류: ${tt.last_error || "알 수 없음"})`,
  }[tt.status];
  b.textContent = msg || ""; b.hidden = !msg;
}

// ---------- 탭 ----------
$("nav").onclick = (e) => {
  const t = e.target.closest("button")?.dataset.tab;
  if (!t) return;
  if (S.pending.size && !confirm("저장하지 않은 변경이 있습니다. 이동할까요?")) return;
  S.tab = t; localStorage.setItem("padAdminTab", t); S.pending.clear(); renderTab();
};
function renderTab() {
  for (const b of $("nav").querySelectorAll("button")) {
    b.setAttribute("aria-current", b.dataset.tab === S.tab);
    if (b.dataset.tab === "settings") b.hidden = !S.me.is_owner;
  }
  ({ weekly: renderWeekly, date: renderDate, notify: renderNotify, settings: renderSettings, accounts: renderAccounts })[S.tab]()
    .catch(handleError);
}

// ---------- 공통: 대상(반/선생님) 선택 ----------
function teacherList() {
  const set = new Set();
  for (const w of S.tt.weeks || []) for (const days of Object.values(w.classes)) for (const d of days) for (const l of d) if (l?.t) set.add(l.t);
  return [...set].sort((a, b) => a.localeCompare(b, "ko"));
}
function targetPicker() {
  const classes = classList(S.tt);
  if (!S.target) S.target = classes.length ? { type: "class", key: `${classes[0][0]}-${classes[0][1][0]}` } : null;
  const opts = classes.map(([g, cs]) => `<optgroup label="${g}학년">${cs.map((c) =>
    `<option value="class:${g}-${c}">${g}학년 ${c}반</option>`).join("")}</optgroup>`).join("");
  const tOpts = teacherList().map((t) => `<option value="teacher:${esc(t)}">${esc(t)} 선생님</option>`).join("");
  return `<label class="field"><span>대상</span><select id="target">${opts}${tOpts ? `<optgroup label="선생님별 (내 수업)">${tOpts}</optgroup>` : ""}</select></label>`;
}
function bindTarget(rerender) {
  const sel = $("target");
  if (!sel || !S.target) return;
  sel.value = S.target.type === "class" ? `class:${S.target.key}` : `teacher:${S.target.name}`;
  sel.onchange = () => {
    if (S.pending.size && !confirm("저장하지 않은 변경이 있습니다. 대상을 바꿀까요?")) { bindTarget(rerender); return; }
    const [type, v] = sel.value.split(/:(.*)/s);
    S.target = type === "class" ? { type, key: v } : { type, name: v };
    localStorage.setItem("padAdminTarget", JSON.stringify(S.target));
    S.pending.clear(); rerender().catch(handleError);
  };
}
/** 해당 주/요일/교시에 대상이 가진 수업 목록: [{g, c, lesson}] */
function slotLessons(week, dayIdx, p) {
  if (!week || !S.target) return [];
  if (S.target.type === "class") {
    const [g, c] = S.target.key.split("-").map(Number);
    const l = week.classes[S.target.key]?.[dayIdx]?.[p - 1];
    return l ? [{ g, c, lesson: l }] : [];
  }
  const out = [];
  for (const [key, days] of Object.entries(week.classes)) {
    const l = days[dayIdx]?.[p - 1];
    if (l?.t === S.target.name) { const [g, c] = key.split("-").map(Number); out.push({ g, c, lesson: l }); }
  }
  return out;
}
async function selectAll(path) {
  const rows = [];
  for (let offset = 0; ; offset += 1000) {
    const page = await select(`${path}&limit=1000&offset=${offset}`);
    rows.push(...page);
    if (page.length < 1000) return rows;
  }
}
function rulesQuery() {
  if (S.target?.type === "class") { const [g, c] = S.target.key.split("-"); return `grade=eq.${g}&class_no=eq.${c}&`; }
  return "";
}
function noTimetable() {
  $("tab").innerHTML = `<p class="muted">아직 시간표가 없습니다. [학교·설정]에서 학교를 확인해 주세요.</p>`;
}
function saveBar(onSave) {
  if (!S.pending.size) return "";
  setTimeout(() => {
    $("saveBtn").onclick = onSave;
    $("undoBtn").onclick = () => { S.pending.clear(); renderTab(); };
  });
  return `<div class="savebar"><span>${S.pending.size}개 변경됨</span><div class="row">
    <button class="btn small" id="undoBtn" style="background:transparent;color:#fff;border-color:#4b5563">되돌리기</button>
    <button class="btn small primary" id="saveBtn">저장</button></div></div>`;
}
const stateLabel = (v) => (v === true ? "가능" : v === false ? "불가" : "");

// ---------- 매주 설정 ----------
async function renderWeekly() {
  if (!S.tt.weeks?.length) return noTimetable();
  const week = weekFor(S.tt, S.date) || S.tt.weeks[0];
  const rules = await selectAll(`weekly_rules?${rulesQuery()}select=*`);
  const ruleOf = (g, c, wd, p) => rules.find((r) => r.grade === g && r.class_no === c && r.weekday === wd && r.period === p);
  const days = Math.max(...Object.values(week.classes).map((d) => d.length));
  const maxP = Math.max(S.tt.period_times.length, ...Object.values(week.classes).flat().map((d) => d.length));
  const def = S.settings.default_allowed ? "가능" : "불가";

  let rows = "";
  for (let p = 1; p <= maxP; p++) {
    rows += `<tr><th>${p}<div class="muted small">${S.tt.period_times[p - 1] || ""}</div></th>`;
    for (let d = 0; d < days; d++) {
      const items = slotLessons(week, d, p);
      if (!items.length) { rows += `<td><button class="slot" disabled></button></td>`; continue; }
      const keys = items.map(({ g, c }) => `${g}-${c}-${d + 1}-${p}`);
      const saved = ruleOf(items[0].g, items[0].c, d + 1, p);
      const savedVal = saved ? saved.allowed : null;
      const dirty = S.pending.has(keys[0]);
      const val = dirty ? S.pending.get(keys[0]).allowed : savedVal;
      const cls = val === true ? "ok" : val === false ? "no" : "def";
      const label = items.map(({ g, c, lesson }) => S.target.type === "teacher" ? `${g}-${c} ${lesson.s}` : lesson.s).join(", ");
      const meta = S.target.type === "class" ? items[0].lesson.t || "" : "";
      rows += `<td><button class="slot ${cls}${dirty ? " dirty" : ""}" data-keys="${keys.join(",")}" data-subj="${esc(items.map((i) => i.lesson.s).join(","))}" data-val="${val}">
        <span class="s-subj">${esc(label)}</span><span class="s-meta">${esc(meta)}</span>
        <span class="s-state">${val === null ? `기본<span class="wide-only">(${def})</span>` : stateLabel(val)}</span></button></td>`;
    }
    rows += `</tr>`;
  }
  $("tab").innerHTML = `
    <div class="card-head"><h2>매주 반복 설정</h2>${targetPicker()}</div>
    <p class="muted small">칸을 누를 때마다 <b>가능 → 불가 → 기본(${def})</b> 순서로 바뀝니다. 매주 같은 요일·교시에 적용됩니다.
      시간표는 ${formatDate(week.start)} 주 기준으로 보여 줍니다.</p>
    <div class="row" style="margin:8px 0 12px">
      <button class="btn small" data-all="true">보이는 수업 모두 가능</button>
      <button class="btn small" data-all="false">모두 불가</button>
      <button class="btn small" data-all="null">모두 기본으로</button>
    </div>
    <div class="table-wrap"><table class="grid-editor"><thead><tr><th></th>${
      Array.from({ length: days }, (_, d) => `<th>${DAY_NAMES[d + 1]}</th>`).join("")}</tr></thead><tbody>${rows}</tbody></table></div>
    <div class="legend" style="margin-top:10px"><span><i style="background:var(--ok-bg)"></i>가능</span><span><i style="background:#fde8e8"></i>불가</span><span><i></i>기본(${def})</span></div>
    ${saveBar(saveWeekly)}`;
  bindTarget(renderWeekly);

  const setSlot = (btn, v) => {
    const subjects = btn.dataset.subj.split(",");
    btn.dataset.keys.split(",").forEach((k, i) => {
      const [g, c, wd, p] = k.split("-").map(Number);
      const saved = ruleOf(g, c, wd, p);
      if ((saved ? saved.allowed : null) === v) S.pending.delete(k);
      else S.pending.set(k, { grade: g, class_no: c, weekday: wd, period: p, allowed: v, subject: subjects[i] || null });
    });
  };
  $("tab").querySelectorAll(".slot[data-keys]").forEach((btn) => {
    btn.onclick = () => {
      const cur = btn.dataset.val === "true" ? true : btn.dataset.val === "false" ? false : null;
      setSlot(btn, cur === null ? true : cur === true ? false : null);
      renderWeekly().catch(handleError);
    };
  });
  $("tab").querySelectorAll("[data-all]").forEach((b) => {
    b.onclick = () => {
      const v = JSON.parse(b.dataset.all);
      $("tab").querySelectorAll(".slot[data-keys]").forEach((btn) => setSlot(btn, v));
      renderWeekly().catch(handleError);
    };
  });
}
async function saveWeekly() {
  try {
    await rpc("admin_set_rules", { p_token: S.token, p_items: [...S.pending.values()] });
    S.pending.clear(); toast("저장했습니다.", "ok"); renderWeekly().catch(handleError);
  } catch (e) { handleError(e); }
}

// ---------- 날짜별 변경 ----------
async function renderDate() {
  if (!S.tt.weeks?.length) return noTimetable();
  const ymd = S.date;
  const week = weekFor(S.tt, ymd);
  const wd = new Date(ymd + "T00:00:00Z").getUTCDay();
  const [rules, overrides] = await Promise.all([
    selectAll(`weekly_rules?${rulesQuery()}weekday=eq.${wd}&select=*`),
    selectAll(`date_overrides?${rulesQuery()}on_date=eq.${ymd}&select=*`),
  ]);
  const ctx = { settings: S.settings, rules, overrides: [] };
  const first = S.tt.weeks[0].start, last = addDays(S.tt.weeks[S.tt.weeks.length - 1].start, 6);

  let body = "";
  if (!week || wd < 1) body = `<p class="muted">이 날짜의 시간표가 없습니다. (${formatDate(first)} ~ ${formatDate(last)} 사이 평일을 골라 주세요)</p>`;
  else {
    const maxP = Math.max(S.tt.period_times.length, ...Object.values(week.classes).map((d) => d[wd - 1]?.length || 0));
    let items = "";
    for (let p = 1; p <= maxP; p++) {
      for (const { g, c, lesson } of slotLessons(week, wd - 1, p)) {
        const k = `${ymd}-${g}-${c}-${p}`;
        const saved = overrides.find((o) => o.grade === g && o.class_no === c && o.period === p);
        const savedVal = saved ? saved.allowed : null;
        const val = S.pending.has(k) ? S.pending.get(k).allowed : savedVal;
        const base = decide(ctx, ymd, g, c, p);
        const seg = (v, label) => `<button class="btn small ${val === v ? "primary" : ""}" data-k="${k}" data-g="${g}" data-c="${c}" data-p="${p}" data-v="${v}">${label}</button>`;
        items += `<li class="${S.pending.has(k) ? "dirty" : ""}">
          <div><b>${p}교시</b> ${S.target.type === "teacher" ? `${g}학년 ${c}반 · ` : ""}${esc(lesson.s)}
            <div class="muted small">매주 설정: ${base.allowed ? "가능" : "불가"}${base.source === "default" ? "(기본)" : ""}${lesson.t && S.target.type === "class" ? ` · ${esc(lesson.t)}` : ""}</div></div>
          <div class="row seg">${seg(null, "매주 설정대로")}${seg(true, "가능")}${seg(false, "불가")}</div></li>`;
      }
    }
    body = items ? `<ul class="list date-list">${items}</ul>` : `<p class="muted">이 날 수업이 없습니다.</p>`;
  }
  $("tab").innerHTML = `
    <div class="card-head"><h2>날짜별 변경</h2><div class="row">
      <label class="field"><span>날짜</span><input type="date" id="dateInput" value="${ymd}" min="${first}" max="${last}"></label>
      ${targetPicker()}</div></div>
    <p class="muted small">특정 날짜에만 매주 설정과 다르게 정합니다. 예: 수행평가 날만 사용 가능.</p>
    ${body}
    ${saveBar(saveDate)}`;
  bindTarget(renderDate);
  $("dateInput").onchange = (e) => {
    if (S.pending.size && !confirm("저장하지 않은 변경이 있습니다. 날짜를 바꿀까요?")) { e.target.value = S.date; return; }
    S.pending.clear(); S.date = e.target.value || kstNow().ymd; renderDate().catch(handleError);
  };
  $("tab").querySelectorAll("[data-k]").forEach((b) => {
    b.onclick = () => {
      const k = b.dataset.k, v = JSON.parse(b.dataset.v);
      const g = Number(b.dataset.g), c = Number(b.dataset.c), p = Number(b.dataset.p);
      const saved = overrides.find((o) => o.grade === g && o.class_no === c && o.period === p);
      if ((saved ? saved.allowed : null) === v) S.pending.delete(k);
      else S.pending.set(k, { on_date: ymd, grade: g, class_no: c, period: p, allowed: v });
      renderDate().catch(handleError);
    };
  });
}
async function saveDate() {
  try {
    await rpc("admin_set_overrides", { p_token: S.token, p_items: [...S.pending.values()] });
    S.pending.clear(); toast("저장했습니다.", "ok"); renderDate().catch(handleError);
  } catch (e) { handleError(e); }
}

// ---------- 알림 보내기 ----------
async function renderNotify() {
  const [stats, notices] = await Promise.all([
    rpc("admin_subscriber_stats", { p_token: S.token }),
    select("announcements?order=created_at.desc&limit=30&select=*"),
  ]);
  const total = stats.reduce((a, s) => a + s.count, 0);
  const classes = classList(S.tt);
  const gradeOpts = classes.map(([g]) => `<option value="${g}">${g}학년 전체</option>`).join("");
  const classOpts = classes.map(([g, cs]) => cs.map((c) => `<option value="${g}-${c}">${g}학년 ${c}반</option>`).join("")).join("");
  const count = (g, c) => stats.filter((s) => (!g || s.grade === g) && (!c || s.class_no === c)).reduce((a, s) => a + s.count, 0);
  $("tab").innerHTML = `
    <h2>알림 보내기</h2>
    <p class="muted small">알림을 켠 기기 <b>${total}대</b>에 바로 보냅니다. 학생 화면 위쪽에도 7일 동안 표시됩니다.</p>
    <form id="notifyForm" style="display:grid;gap:10px;margin-top:10px">
      <label class="field"><span>받는 대상</span><select id="nTarget"><option value="">전체</option>${gradeOpts}${classOpts}</select></label>
      <label class="field"><span>제목</span><input type="text" id="nTitle" maxlength="60" required placeholder="예: 5교시 전자기기 사용 가능"></label>
      <label class="field"><span>내용 (선택)</span><textarea id="nBody" maxlength="300" placeholder="예: 과학실로 전자기기를 가져오세요."></textarea></label>
      <div class="row"><button class="btn primary" type="submit">보내기</button><span class="muted small" id="nCount"></span></div>
    </form>
    <h2 style="margin-top:22px">보낸 알림</h2>
    <ul class="list">${notices.map((n) => `<li><div><b>${esc(n.title)}</b> <span class="muted small">${n.grade ? `${n.grade}학년${n.class_no ? ` ${n.class_no}반` : ""}` : "전체"}</span>
      ${n.body ? `<div class="small">${esc(n.body)}</div>` : ""}
      <div class="muted small">${esc(n.created_by || "")} · ${new Date(n.created_at).toLocaleString("ko-KR")}</div></div>
      <button class="btn small danger" data-del="${n.id}">삭제</button></li>`).join("") || `<li class="muted">아직 없습니다.</li>`}</ul>`;
  const upd = () => { const [g, c] = $("nTarget").value.split("-").map(Number); $("nCount").textContent = `받는 기기 ${count(g || 0, c || 0)}대`; };
  $("nTarget").onchange = upd; upd();
  $("notifyForm").onsubmit = async (e) => {
    e.preventDefault();
    const [g, c] = $("nTarget").value.split("-").map(Number);
    const btn = e.target.querySelector("button"); btn.disabled = true;
    try {
      const r = await callPush({ mode: "manual", token: S.token, title: $("nTitle").value, body: $("nBody").value, grade: g || null, class_no: c || null });
      toast(`보냈습니다. (성공 ${r.sent}대${r.failed ? `, 실패 ${r.failed}대` : ""})`, "ok");
      renderNotify().catch(handleError);
    } catch (err) { handleError(err); } finally { btn.disabled = false; }
  };
  $("tab").querySelectorAll("[data-del]").forEach((b) => {
    b.onclick = async () => {
      if (!confirm("학생 화면에서 이 알림을 지울까요? (이미 보낸 알림은 취소되지 않습니다)")) return;
      try { await rpc("admin_delete_announcement", { p_token: S.token, p_id: Number(b.dataset.del) }); renderNotify().catch(handleError); }
      catch (e) { handleError(e); }
    };
  });
}

// ---------- 학교·설정 ----------
async function renderSettings() {
  S.settings = await loadSettings();
  const st = S.settings, tt = S.tt;
  const statusText = {
    ok: `연결됨 · ${esc(tt.school?.name)} (${esc(tt.school?.region || "")})`, stale: "마지막 시간표 유지 중 (컴시간 접속 실패)",
    pending: "준비 중", no_school: "학교 미설정", not_found: "학교를 찾지 못함", multiple: "학교 선택 필요", error: "오류",
  }[tt.status] || tt.status;
  const cands = (tt.candidates || []).map((c) =>
    `<li><span>${esc(c.name)} <span class="muted">${esc(c.region)}</span></span><button class="btn small" data-pick='${esc(JSON.stringify(c))}'>이 학교로</button></li>`).join("");
  const savedName = (st.school_name || "").trim();
  const syncedName = tt.school?.name || "";
  const waiting = savedName && (tt.status === "no_school" || tt.status === "pending"
    || (tt.status === "ok" && syncedName !== savedName && !(st.school_code && tt.school?.code === st.school_code))
    || ((tt.status === "multiple" || tt.status === "not_found") && st.school_code));
  $("tab").innerHTML = `
    <h2>학교</h2>
    ${waiting ? `<div class="banner" style="margin:8px 0">
      <b>'${esc(savedName)}' 저장됨 · 시간표 반영 대기 중</b><br>
      평일 낮에는 30분 안에 자동으로 반영됩니다. 바로 반영하려면 아래 버튼을 누르고, GitHub에서 <b>Run workflow</b>를 누르세요.
      이 화면은 반영되면 저절로 바뀝니다.
      <div style="margin-top:8px"><a class="btn small" target="_blank" rel="noopener" href="https://github.com/wxo1m/school_schedule/actions/workflows/deploy.yml">지금 반영하기 (GitHub)</a></div>
    </div>` : ""}
    <p class="small">상태: <b>${waiting ? "반영 대기 중" : statusText}</b>${tt.generated_at ? ` <span class="muted">· ${esc(tt.generated_at.replace("T", " "))} 기준</span>` : ""}</p>
    ${tt.last_error ? `<p class="small muted">오류 내용: ${esc(tt.last_error)}</p>` : ""}
    <form id="schoolForm" class="row" style="margin:10px 0">
      <input type="text" id="schoolInput" placeholder="예: 한빛중학교" value="${esc(st.school_name || "")}" required style="flex:1;min-width:200px">
      <button class="btn primary" type="submit">학교 저장</button>
    </form>
    ${cands ? `<p class="small">검색된 학교 중 하나를 골라 주세요.</p><ul class="list">${cands}</ul>` : ""}
    <p class="muted small">학교를 바꾸면 다음 시간표 확인 때(평일 낮 30분마다) 반영됩니다. 바로 반영하려면 GitHub 저장소의 Actions 탭에서
      "시간표 동기화 및 사이트 배포"를 실행하세요.</p>

    <h2 style="margin-top:22px">수업·알림</h2>
    <form id="optForm" style="display:grid;gap:10px;max-width:420px">
      <label class="field"><span>수업 시간(분)</span><input type="number" id="oLen" min="30" max="60" value="${st.lesson_minutes}"></label>
      <label class="field"><span>알림 보낼 시점 (수업 시작 몇 분 전)</span><input type="number" id="oBefore" min="0" max="15" value="${st.notify_before_min}"></label>
      <label class="check"><input type="checkbox" id="oAuto" ${st.auto_notify ? "checked" : ""}> 수업 시작 전 자동 알림 보내기</label>
      <label class="check"><input type="checkbox" id="oDefault" ${st.default_allowed ? "checked" : ""}> 설정하지 않은 수업도 "사용 가능"으로 표시</label>
      <div><button class="btn primary" type="submit">저장</button></div>
    </form>
    <p class="muted small">자동 알림은 선생님이 <b>불가(빨강)</b>로 정한 수업 시작 전에만 보냅니다. 기본 불가·사용 가능 수업은 알림을 보내지 않습니다.</p>`;
  const save = async (p, msg) => {
    try {
      await rpc("admin_update_settings", { p_token: S.token, p }); toast(msg, "ok");
      if ("school_name" in p) { renderSettings().catch(handleError); watchSync(); } else S.settings = await loadSettings();
    } catch (e) { handleError(e); }
  };
  if (waiting) watchSync();
  $("schoolForm").onsubmit = (e) => { e.preventDefault(); save({ school_name: $("schoolInput").value }, "학교를 저장했습니다."); };
  $("tab").querySelectorAll("[data-pick]").forEach((b) => {
    b.onclick = () => { const c = JSON.parse(b.dataset.pick); save({ school_name: c.name, school_region: c.region, school_code: c.code }, `${c.name}(${c.region})로 정했습니다.`); };
  });
  $("optForm").onsubmit = (e) => {
    e.preventDefault();
    save({ lesson_minutes: Number($("oLen").value), notify_before_min: Number($("oBefore").value),
      auto_notify: $("oAuto").checked, default_allowed: $("oDefault").checked }, "저장했습니다.");
  };
}

// 시간표가 새로 배포되면 학교·설정 화면을 다시 그림
let syncTimer = null;
function watchSync() {
  clearInterval(syncTimer);
  const before = S.tt.generated_at;
  syncTimer = setInterval(async () => {
    if (S.tab !== "settings") { clearInterval(syncTimer); return; }
    const tt = await loadTimetable().catch(() => null);
    if (tt && tt.generated_at !== before) {
      clearInterval(syncTimer);
      S.tt = tt; showStatus();
      if (tt.school?.name) $("schoolName").textContent = `${tt.school.name} 전자기기 사용 시간 관리`;
      toast("시간표가 반영되었습니다.", "ok");
      renderSettings().catch(handleError);
    }
  }, 20000);
}

// ---------- 계정 ----------
async function renderAccounts() {
  const admins = S.me.is_owner ? await rpc("admin_list_admins", { p_token: S.token }) : [];
  $("tab").innerHTML = `
    ${S.me.is_owner ? `
    <h2>선생님 계정</h2>
    <p class="muted small">선생님마다 계정을 만들어 주세요. 선생님은 매주 설정·날짜별 변경·알림 보내기를 할 수 있고, 학교·설정과 계정 관리는 대표 관리자만 할 수 있습니다.</p>
    <ul class="list">${admins.map((a) => `<li><div><b>${esc(a.display_name)}</b> <span class="muted">${esc(a.username)}</span>${a.is_owner ? ` <span class="tag">대표</span>` : ""}</div>
      ${a.id === S.me.id ? `<span class="muted small">나</span>` : `<div class="row"><button class="btn small" data-reset="${a.id}">비밀번호 초기화</button><button class="btn small danger" data-remove="${a.id}" data-name="${esc(a.display_name)}">삭제</button></div>`}</li>`).join("")}</ul>
    <form id="addForm" style="display:grid;gap:10px;max-width:420px;margin-top:12px">
      <h3>계정 추가</h3>
      <label class="field"><span>이름 (표시용)</span><input type="text" id="aName" required maxlength="40" placeholder="예: 김민수 선생님"></label>
      <label class="field"><span>아이디 (영문 소문자·숫자 3~32자)</span><input type="text" id="aUser" required pattern="[a-z0-9_.\\-]{3,32}" autocapitalize="off"></label>
      <label class="field"><span>처음 비밀번호 (8자 이상)</span><input type="text" id="aPass" required minlength="8"></label>
      <label class="check"><input type="checkbox" id="aOwner"> 대표 관리자 권한</label>
      <div><button class="btn primary" type="submit">추가</button></div>
    </form>` : ""}
    <form id="pwForm" style="display:grid;gap:10px;max-width:420px;margin-top:22px">
      <h2>내 비밀번호 바꾸기</h2>
      <label class="field"><span>현재 비밀번호</span><input type="password" id="pOld" required autocomplete="current-password"></label>
      <label class="field"><span>새 비밀번호 (8자 이상)</span><input type="password" id="pNew" required minlength="8" autocomplete="new-password"></label>
      <div><button class="btn primary" type="submit">변경</button></div>
    </form>`;
  $("pwForm").onsubmit = async (e) => {
    e.preventDefault();
    try { await rpc("admin_set_password", { p_token: S.token, p_new: $("pNew").value, p_old: $("pOld").value }); toast("비밀번호를 바꿨습니다.", "ok"); e.target.reset(); }
    catch (err) { handleError(err); }
  };
  if (!S.me.is_owner) return;
  $("addForm").onsubmit = async (e) => {
    e.preventDefault();
    try {
      await rpc("admin_create_admin", { p_token: S.token, p_username: $("aUser").value, p_display_name: $("aName").value, p_password: $("aPass").value, p_is_owner: $("aOwner").checked });
      toast("계정을 추가했습니다. 아이디와 처음 비밀번호를 선생님께 알려 주세요.", "ok"); renderAccounts().catch(handleError);
    } catch (err) { handleError(err); }
  };
  $("tab").querySelectorAll("[data-remove]").forEach((b) => {
    b.onclick = async () => {
      if (!confirm(`${b.dataset.name} 계정을 삭제할까요?`)) return;
      try { await rpc("admin_delete_admin", { p_token: S.token, p_admin_id: b.dataset.remove }); renderAccounts().catch(handleError); } catch (e) { handleError(e); }
    };
  });
  $("tab").querySelectorAll("[data-reset]").forEach((b) => {
    b.onclick = async () => {
      const pw = prompt("새 비밀번호 (8자 이상)");
      if (!pw) return;
      try { await rpc("admin_set_password", { p_token: S.token, p_new: pw, p_admin_id: b.dataset.reset }); toast("비밀번호를 바꿨습니다.", "ok"); } catch (e) { handleError(e); }
    };
  });
}

boot().catch(handleError);
