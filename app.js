(function () {
  "use strict";

  const L = window.MinkaoLogic;
  const SAMPLE = window.MinkaoQuestions.questions;
  const BANK_KEY = "minkaoPublicEdition.bank.v1";
  const BANK_SOURCE_KEY = "minkaoPublicEdition.bankSource.v1";
  const STATE_KEY = "minkaoPublicEdition.state.v1";
  const MAX_HISTORY = 2000;
  const BANK_SOURCE_BUILTIN = "builtin";
  const BANK_SOURCE_IMPORTED = "imported";

  let bankQuestions = SAMPLE.slice();
  let bankMeta = { source: "sample", importedAt: null, count: SAMPLE.length };
  let bankSource = BANK_SOURCE_BUILTIN;
  let importedBank = null;
  let importedBankInvalid = false;
  let state = loadState();
  let view = "daily";
  let review = null;

  const $ = (sel) => document.querySelector(sel);
  const main = $("#main");
  const statusBox = $("#status");

  function el(tag, attrs, children) {
    const node = document.createElement(tag);
    if (attrs) {
      for (const [k, v] of Object.entries(attrs)) {
        if (v === null || v === undefined) continue;
        if (k === "class") node.className = v;
        else if (k === "text") node.textContent = v;
        else if (k === "type") node.type = v;
        else node.setAttribute(k, v);
      }
    }
    for (const child of children || []) {
      if (child === null || child === undefined) continue;
      node.appendChild(typeof child === "string" ? document.createTextNode(child) : child);
    }
    return node;
  }

  function clear(node) {
    while (node.firstChild) node.removeChild(node.firstChild);
  }

  function safeGet(key) {
    try { return localStorage.getItem(key); } catch (_) { return null; }
  }

  function safeSet(key, value) {
    try { localStorage.setItem(key, value); return true; } catch (_) { return false; }
  }

  function safeRemove(key) {
    try { localStorage.removeItem(key); return true; } catch (_) { return false; }
  }

  function defaultState() {
    return { version: 1, session: null, progress: {}, history: [] };
  }

  function loadState() {
    const raw = safeGet(STATE_KEY);
    if (!raw) return defaultState();
    try {
      const data = JSON.parse(raw);
      if (!data || typeof data !== "object") return defaultState();
      const out = defaultState();
      out.progress = data.progress && typeof data.progress === "object" && !Array.isArray(data.progress) ? data.progress : {};
      out.history = Array.isArray(data.history)
        ? data.history.filter((h) => h && typeof h === "object" && ["daily", "drill", "retry"].includes(h.mode) && L.isValidDateKey(h.date)).slice(-MAX_HISTORY)
        : [];
      out.session = data.session && typeof data.session === "object" && ["daily", "drill", "retry"].includes(data.session.mode) && L.isValidDateKey(data.session.date) && Array.isArray(data.session.questionIds)
        ? data.session
        : null;
      if (out.session) {
        if (!out.session.answers || typeof out.session.answers !== "object" || Array.isArray(out.session.answers)) out.session.answers = {};
        if (typeof out.session.index !== "number" || !Number.isFinite(out.session.index)) out.session.index = 0;
        if (typeof out.session.startedAt !== "number" || !Number.isFinite(out.session.startedAt)) out.session.startedAt = Date.now();
      }
      return out;
    } catch (_) {
      return defaultState();
    }
  }

  function saveState() {
    if (state.history.length > MAX_HISTORY) state.history = state.history.slice(-MAX_HISTORY);
    return safeSet(STATE_KEY, JSON.stringify(state));
  }

  function parseStoredBank() {
    const raw = safeGet(BANK_KEY);
    if (!raw) return null;
    try {
      const data = JSON.parse(raw);
      const valid = L.validateQuestionBank(data);
      if (valid.ok) {
        return {
          raw,
          data,
          questions: valid.questions,
          importedAt: data.importedAt || null,
          count: valid.questions.length
        };
      }
    } catch (_) {}
    return { invalid: true };
  }

  function applyBankSource(source) {
    bankSource = source === BANK_SOURCE_IMPORTED && importedBank ? BANK_SOURCE_IMPORTED : BANK_SOURCE_BUILTIN;
    if (bankSource === BANK_SOURCE_IMPORTED) {
      bankQuestions = importedBank.questions;
      bankMeta = { source: "imported", importedAt: importedBank.importedAt, count: importedBank.count };
    } else {
      bankQuestions = SAMPLE.slice();
      bankMeta = { source: "sample", importedAt: null, count: SAMPLE.length };
    }
  }

  function loadBank() {
    const stored = parseStoredBank();
    importedBank = stored && !stored.invalid ? stored : null;
    importedBankInvalid = !!(stored && stored.invalid);
    const requested = safeGet(BANK_SOURCE_KEY);
    const preferred = requested === BANK_SOURCE_BUILTIN || requested === BANK_SOURCE_IMPORTED
      ? requested
      : importedBank ? BANK_SOURCE_IMPORTED : BANK_SOURCE_BUILTIN;
    applyBankSource(preferred);
  }

  function captureBankStorage() {
    return { bankRaw: safeGet(BANK_KEY), sourceRaw: safeGet(BANK_SOURCE_KEY) };
  }

  function restoreBankStorage(snapshot) {
    let ok = true;
    if (snapshot.bankRaw === null || snapshot.bankRaw === undefined) ok = safeRemove(BANK_KEY) && ok;
    else ok = safeSet(BANK_KEY, snapshot.bankRaw) && ok;
    if (snapshot.sourceRaw === null || snapshot.sourceRaw === undefined) ok = safeRemove(BANK_SOURCE_KEY) && ok;
    else ok = safeSet(BANK_SOURCE_KEY, snapshot.sourceRaw) && ok;
    return ok;
  }

  function storeBank(data) {
    const payload = { format: "minkao-public-bank-v1", version: 1, importedAt: new Date().toISOString(), questions: data.questions };
    const serialized = JSON.stringify(payload);
    const snapshot = captureBankStorage();
    if (!safeSet(BANK_KEY, serialized)) return false;
    if (!safeSet(BANK_SOURCE_KEY, BANK_SOURCE_IMPORTED)) {
      restoreBankStorage(snapshot);
      return false;
    }
    importedBank = { raw: serialized, data: payload, questions: data.questions, importedAt: payload.importedAt, count: data.questions.length };
    importedBankInvalid = false;
    applyBankSource(BANK_SOURCE_IMPORTED);
    return true;
  }

  function byIdMap() {
    return L.questionByIdMap(bankQuestions);
  }

  function prepareToday() {
    const today = L.todayKey();
    const map = byIdMap();
    const rolled = L.rolloverSession(state.session, today, map);
    if (rolled.historyEntry) state.history.push(rolled.historyEntry);
    state.session = rolled.session;
    if (state.session) {
      const ids = (state.session.questionIds || []).filter((id) => map.has(id));
      state.session.questionIds = ids;
      if (state.session.answers && typeof state.session.answers === "object") {
        for (const id of Object.keys(state.session.answers)) {
          if (!map.has(id)) delete state.session.answers[id];
        }
      }
      if (!ids.length) state.session = null;
      else if (typeof state.session.index !== "number" || state.session.index < 0 || state.session.index >= ids.length) state.session.index = 0;
    }
    saveState();
  }

  function subjectLabel(key) {
    return L.SUBJECT_LABEL[key] || key || "";
  }

  function compareWrongQuestions(a, b) {
    const pa = state.progress[a.id] || {};
    const pb = state.progress[b.id] || {};
    const na = pa.nextReview || "9999-12-31";
    const nb = pb.nextReview || "9999-12-31";
    if (na !== nb) return na < nb ? -1 : 1;
    return (Number(pa.lastSeenAt) || 0) - (Number(pb.lastSeenAt) || 0) || a.id.localeCompare(b.id);
  }

  function answerLetters(indices, count) {
    const letters = [];
    for (const n of L.normalizeIndices(indices)) {
      if (n >= 0 && n < count) letters.push(String.fromCharCode(65 + n));
    }
    return letters.join("、") || "未答";
  }

  function sessionAllAnswered(session, map) {
    return (session.questionIds || []).every((id) => {
      const q = map.get(id);
      const sel = session.answers && session.answers[id];
      return q && Array.isArray(sel) && sel.length > 0;
    });
  }

  function preferSubjectsFrom(record) {
    const stats = record && record.subjectStats ? record.subjectStats : {};
    return L.SUBJECTS.map((s) => {
      const row = stats[s.key];
      const answered = row && Number(row.answered) > 0 ? Number(row.answered) : 0;
      const correct = row && Number(row.correct) > 0 ? Number(row.correct) : 0;
      const acc = answered ? correct / answered : 0.5;
      return { key: s.key, acc, answered };
    }).sort((a, b) => (a.acc - b.acc) || (b.answered - a.answered)).map((x) => x.key);
  }

  function dailyInfo() {
    const today = L.todayKey();
    const yesterday = L.findYesterdayDaily(state.history, today);
    return { today, yesterday, count: L.dailyCountForRecord(yesterday), prefer: preferSubjectsFrom(yesterday) };
  }

  function hasActiveAnswers(session) {
    if (!session || !session.answers) return false;
    return Object.values(session.answers).some((a) => Array.isArray(a) && a.length > 0);
  }

  function confirmDiscardSession() {
    if (!state.session || !hasActiveAnswers(state.session)) return true;
    return window.confirm("当前练习尚未提交，开始新练习将丢弃本次作答。继续吗？");
  }

  function startDaily() {
    const today = L.todayKey();
    if (state.session && state.session.mode === "daily" && state.session.date === today) {
      showView("session");
      return;
    }
    if (!confirmDiscardSession()) return;
    const info = dailyInfo();
    const chosen = L.selectQuestions(bankQuestions, {
      count: info.count,
      seed: L.hashString(`${today}|daily|${bankMeta.count}`),
      progress: state.progress,
      spreadSubjects: true,
      preferSubjects: info.prefer
    });
    if (!chosen.length) {
      setStatus("当前题库没有可用题目，请先导入题库。", "error");
      return;
    }
    state.session = {
      id: `daily-${today}-${Date.now()}`,
      mode: "daily",
      date: today,
      startedAt: Date.now(),
      index: 0,
      questionIds: chosen.map((q) => q.id),
      answers: {}
    };
    review = null;
    saveState();
    showView("session");
  }

  function startDrill(subject) {
    const today = L.todayKey();
    const chosen = L.selectQuestions(bankQuestions, {
      count: 10,
      subject,
      seed: L.hashString(`${today}|drill|${subject}|${bankMeta.count}`),
      progress: state.progress
    });
    if (!chosen.length) {
      setStatus("该模块暂无题目。", "error");
      return;
    }
    if (!confirmDiscardSession()) return;
    state.session = {
      id: `drill-${today}-${Date.now()}`,
      mode: "drill",
      date: today,
      subject,
      startedAt: Date.now(),
      index: 0,
      questionIds: chosen.map((q) => q.id),
      answers: {}
    };
    review = null;
    saveState();
    showView("session");
  }

  function startRetry(scope) {
    const today = L.todayKey();
    let chosen = [];
    if (scope === "all") {
      const wrong = bankQuestions.filter((q) => state.progress[q.id] && state.progress[q.id].wrongBook);
      wrong.sort(compareWrongQuestions);
      chosen = wrong.slice(0, 25);
    } else {
      chosen = L.selectRetryQuestions(bankQuestions, state.progress, 10, today);
      if (!chosen.length) {
        chosen = bankQuestions.filter((q) => state.progress[q.id] && state.progress[q.id].wrongBook).slice(0, 10);
      }
    }
    if (!chosen.length) {
      setStatus("错题本为空，先完成练习吧。", "error");
      return;
    }
    if (!confirmDiscardSession()) return;
    state.session = {
      id: `retry-${today}-${Date.now()}`,
      mode: "retry",
      date: today,
      startedAt: Date.now(),
      index: 0,
      questionIds: chosen.map((q) => q.id),
      answers: {}
    };
    review = null;
    saveState();
    showView("session");
  }

  function startReviewRetry() {
    if (!review) return;
    const wrongIds = review.results.filter((r) => !r.correct).map((r) => r.id);
    if (!wrongIds.length || !confirmDiscardSession()) return;
    const today = L.todayKey();
    const byId = byIdMap();
    state.session = {
      id: `retry-${today}-${Date.now()}`,
      mode: "retry",
      date: today,
      startedAt: Date.now(),
      index: 0,
      questionIds: wrongIds.filter((id) => byId.has(id)),
      answers: {}
    };
    review = null;
    saveState();
    showView("session");
  }

  function endSession() {
    if (!state.session) return;
    if (!window.confirm("结束将丢弃本次未提交练习，且不计入学习记录。确定继续？")) return;
    const prevStateJson = JSON.stringify(state);
    const prevReview = review;
    state.session = null;
    review = null;
    if (!saveState()) {
      state = JSON.parse(prevStateJson);
      review = prevReview;
      setStatus("练习结束未能保存，已保留当前练习。", "error");
      renderSession();
      return;
    }
    showView("daily");
  }

  function showView(next) {
    view = next;
    if (next !== "session") review = null;
    document.querySelectorAll("[data-view]").forEach((btn) => {
      btn.setAttribute("aria-selected", btn.getAttribute("data-view") === next ? "true" : "false");
    });
    clear(main);
    if (next === "daily") renderDaily();
    else if (next === "drill") renderDrill();
    else if (next === "wrong") renderWrong();
    else if (next === "stats") renderStats();
    else if (next === "data") renderData();
    else if (next === "session") renderSession();
    saveState();
  }

  function renderDaily() {
    const info = dailyInfo();
    const wrap = el("section", { class: "panel" });
    main.appendChild(wrap);
    wrap.appendChild(el("h2", { text: "每日一练" }));
    const meta = el("p", { class: "muted" });
    meta.appendChild(document.createTextNode(`今天 ${info.today} · 本次 ${info.count} 题 · 覆盖六个模块`));
    wrap.appendChild(meta);
    if (info.yesterday) {
      const y = info.yesterday;
      const yr = el("p", { class: "muted" });
      yr.appendChild(document.createTextNode(`昨日完成度 ${Math.round((Number(y.answered) || 0) / Math.max(1, Number(y.total) || 1) * 100)}%，正确率 ${Math.round((Number(y.correct) || 0) / Math.max(1, Number(y.answered) || 1) * 100)}%，已据此调整题量与弱项优先。`));
      wrap.appendChild(yr);
    } else {
      wrap.appendChild(el("p", { class: "muted", text: "暂无昨日记录，今天从基础题量开始。" }));
    }
    const todayEntry = state.history.filter((h) => h && h.mode === "daily" && h.date === info.today && h.completed).slice(-1)[0];
    if (todayEntry) {
      wrap.appendChild(el("p", { class: "notice ok", text: `今日已完成：${todayEntry.correct}/${todayEntry.total} 正确，用时 ${todayEntry.durationSec} 秒。` }));
      wrap.appendChild(el("p", { class: "muted", text: "每日题量已锁定；可到专项练习或错题本继续巩固。" }));
      return;
    }
    if (state.session && state.session.date === info.today && state.session.mode !== "daily") {
      const modeText = state.session.mode === "retry" ? "错题重练" : `专项·${subjectLabel(state.session.subject)}`;
      wrap.appendChild(el("p", { class: "notice", text: `有未完成的${modeText}，已作答 ${Object.keys(state.session.answers || {}).length}/${state.session.questionIds.length} 题。` }));
      const btn = el("button", { class: "btn primary", text: "继续未完成练习", type: "button" });
      btn.addEventListener("click", () => showView("session"));
      wrap.appendChild(btn);
      return;
    }
    if (state.session && state.session.mode === "daily" && state.session.date === info.today) {
      const done = Object.keys(state.session.answers || {}).length;
      wrap.appendChild(el("p", { class: "muted", text: `已有进行中的今日练习，已作答 ${done}/${state.session.questionIds.length} 题。` }));
      const btn = el("button", { class: "btn primary", text: "继续今日练习", type: "button" });
      btn.addEventListener("click", () => showView("session"));
      wrap.appendChild(btn);
      return;
    }
    const btn = el("button", { class: "btn primary", text: "开始今日练习", type: "button" });
    btn.addEventListener("click", startDaily);
    wrap.appendChild(btn);
  }

  function renderDrill() {
    const wrap = el("section", { class: "panel" });
    wrap.appendChild(el("h2", { text: "专项练习" }));
    wrap.appendChild(el("p", { class: "muted", text: "每组最多 10 题，优先避开近期做过的题；题库不足时会按最久未练回补，不足则少选。" }));
    const grid = el("div", { class: "subject-grid" });
    for (const s of L.SUBJECTS) {
      const card = el("article", { class: "subject-card" });
      const count = bankQuestions.filter((q) => q.subject === s.key).length;
      let answered = 0, correct = 0;
      for (const q of bankQuestions) {
        if (q.subject !== s.key) continue;
        const p = state.progress[q.id];
        if (p) { answered += Number(p.attempts) || 0; correct += Number(p.correct) || 0; }
      }
      card.appendChild(el("h3", { text: s.label }));
      card.appendChild(el("p", { class: "muted", text: `题库 ${count} 题 · 已练 ${answered} · 正确 ${correct}` }));
      const btn = el("button", { class: "btn", text: "开始专项", type: "button" });
      btn.disabled = count === 0;
      btn.addEventListener("click", () => startDrill(s.key));
      card.appendChild(btn);
      grid.appendChild(card);
    }
    wrap.appendChild(grid);
    main.appendChild(wrap);
  }

  function renderWrong() {
    const wrap = el("section", { class: "panel" });
    wrap.appendChild(el("h2", { text: "错题本" }));
    const stats = L.computeStats(state.progress, state.history, bankQuestions);
    wrap.appendChild(el("p", { class: "muted", text: `错题 ${stats.wrongBook} 道，其中到期 ${stats.due} 道。错题会按 1/2/4/7/15 天间隔安排重练，连续答对后移出。` }));
    const row = el("div", { class: "btn-row" });
    const dueBtn = el("button", { class: "btn primary", text: "重练到期错题", type: "button" });
    dueBtn.disabled = stats.due === 0;
    dueBtn.addEventListener("click", () => startRetry("due"));
    const allBtn = el("button", { class: "btn", text: "重练全部错题", type: "button" });
    allBtn.disabled = stats.wrongBook === 0;
    allBtn.addEventListener("click", () => startRetry("all"));
    row.append(dueBtn, allBtn);
    wrap.appendChild(row);
    const list = el("div", { class: "wrong-list" });
    const today = L.todayKey();
    const wrong = bankQuestions.filter((q) => state.progress[q.id] && state.progress[q.id].wrongBook)
      .sort(compareWrongQuestions);
    if (!wrong.length) {
      list.appendChild(el("p", { class: "muted", text: "暂无错题。" }));
    } else {
      for (const q of wrong.slice(0, 50)) {
        const p = state.progress[q.id];
        const item = el("article", { class: "wrong-item" });
        const head = el("div", { class: "wrong-head" });
        head.appendChild(el("span", { class: "tag", text: subjectLabel(q.subject) }));
        head.appendChild(el("span", { class: "tag", text: q.type === "multiple" ? "多选" : "单选" }));
        const due = !p.nextReview || p.nextReview <= today;
        head.appendChild(el("span", { class: due ? "tag warn" : "tag", text: due ? "到期" : `下次 ${p.nextReview}` }));
        item.appendChild(head);
        item.appendChild(el("p", { class: "stem", text: q.stem }));
        item.appendChild(el("p", { class: "muted", text: `作答 ${p.attempts || 0} 次 · 错 ${p.wrongCount || 0} 次 · 最近 ${p.lastSeen || "—"}` }));
        list.appendChild(item);
      }
      if (wrong.length > 50) list.appendChild(el("p", { class: "muted", text: `仅显示前 50 条，共 ${wrong.length} 条。` }));
    }
    wrap.appendChild(list);
    main.appendChild(wrap);
  }

  function renderSession() {
    clear(main);
    const session = state.session;
    const map = byIdMap();
    if (!session || !session.questionIds || !session.questionIds.length) {
      state.session = null;
      saveState();
      showView("daily");
      return;
    }
    const index = clampIndex(session.index || 0, session.questionIds.length);
    session.index = index;
    const qid = session.questionIds[index];
    const q = map.get(qid);
    if (!q) {
      session.questionIds.splice(index, 1);
      saveState();
      renderSession();
      return;
    }
    const selected = Array.isArray(session.answers[qid]) ? session.answers[qid] : [];
    const wrap = el("section", { class: "panel quiz" });
    const top = el("div", { class: "quiz-top" });
    const modeText = session.mode === "daily" ? "每日一练" : session.mode === "retry" ? "错题重练" : `专项·${subjectLabel(session.subject)}`;
    top.appendChild(el("span", { class: "tag", text: modeText }));
    top.appendChild(el("span", { class: "muted", text: `${index + 1} / ${session.questionIds.length}` }));
    wrap.appendChild(top);
    const bar = el("div", { class: "progress" });
    const fill = el("div", { class: "progress-fill" });
    fill.style.width = `${((index + 1) / session.questionIds.length) * 100}%`;
    bar.appendChild(fill);
    wrap.appendChild(bar);
    const head = el("div", { class: "quiz-head" });
    head.appendChild(el("span", { class: "tag", text: subjectLabel(q.subject) }));
    head.appendChild(el("span", { class: "tag", text: q.type === "multiple" ? "多选题" : "单选题" }));
    wrap.appendChild(head);
    if (q.passage) wrap.appendChild(el("pre", { class: "passage", text: q.passage }));
    wrap.appendChild(el("p", { class: "stem", text: q.stem }));
    const opts = el("div", { class: "options", role: "group", "aria-label": "选项" });
    q.options.forEach((opt, i) => {
      const btn = el("button", { class: "option", type: "button", "aria-pressed": selected.includes(i) ? "true" : "false" });
      btn.appendChild(el("span", { class: "opt-key", text: String.fromCharCode(65 + i) }));
      btn.appendChild(el("span", { class: "opt-text", text: opt }));
      if (q.type === "multiple") btn.appendChild(el("span", { class: "opt-hint", text: selected.includes(i) ? "已选" : "可多选" }));
      btn.addEventListener("click", () => toggleOption(qid, i));
      opts.appendChild(btn);
    });
    wrap.appendChild(opts);
    const nav = el("div", { class: "btn-row" });
    const prev = el("button", { class: "btn", text: "上一题", type: "button" });
    prev.disabled = index === 0;
    prev.addEventListener("click", () => gotoSession(index - 1));
    const next = el("button", { class: "btn primary", text: index === session.questionIds.length - 1 ? "检查并提交" : "下一题", type: "button" });
    next.addEventListener("click", () => {
      if (index === session.questionIds.length - 1) {
        if (!sessionAllAnswered(session, map)) {
          setStatus("还有题目未作答，请全部选择后再提交。", "error");
          return;
        }
        finishSession();
      } else gotoSession(index + 1);
    });
    const submit = el("button", { class: "btn ghost", text: "提交本组", type: "button" });
    submit.disabled = !sessionAllAnswered(session, map);
    submit.addEventListener("click", finishSession);
    const end = el("button", { class: "btn ghost", text: "结束练习", type: "button" });
    end.addEventListener("click", endSession);
    nav.append(prev, next, submit, end);
    wrap.appendChild(nav);
    wrap.appendChild(el("p", { class: "muted hint", text: "键盘：数字键 1-9 选择/切换选项，← → 翻题。" }));
    main.appendChild(wrap);
    saveState();
  }

  function clampIndex(i, len) {
    return Math.min(Math.max(0, i), Math.max(0, len - 1));
  }

  function toggleOption(qid, i) {
    const session = state.session;
    if (!session) return;
    const q = byIdMap().get(qid);
    if (!q) return;
    const cur = Array.isArray(session.answers[qid]) ? session.answers[qid].slice() : [];
    if (q.type === "multiple") {
      const pos = cur.indexOf(i);
      if (pos >= 0) cur.splice(pos, 1); else cur.push(i);
      cur.sort((a, b) => a - b);
    } else {
      cur.length = 0;
      cur.push(i);
    }
    session.answers[qid] = cur;
    saveState();
    renderSession();
  }

  function gotoSession(i) {
    if (!state.session) return;
    state.session.index = clampIndex(i, state.session.questionIds.length);
    saveState();
    renderSession();
  }

  function finishSession() {
    const session = state.session;
    if (!session) return;
    const map = byIdMap();
    if (!sessionAllAnswered(session, map)) {
      setStatus("还有题目未作答，请全部选择后再提交。", "error");
      return;
    }
    const evaluated = L.evaluateSession(session, map);
    const endedAt = Date.now();
    const today = session.date || L.todayKey();
    for (const r of evaluated.results) {
      state.progress = L.applyResult(state.progress, r.id, {
        correct: r.correct,
        mode: session.mode,
        today,
        todayMs: endedAt
      });
    }
    const entry = L.buildHistoryEntry(session, evaluated, endedAt);
    state.history.push(entry);
    review = {
      mode: session.mode,
      date: session.date,
      entry,
      results: evaluated.results,
      returnView: session.mode === "daily" ? "daily" : session.mode === "retry" ? "wrong" : "drill"
    };
    state.session = null;
    saveState();
    renderReview();
  }

  function renderReview() {
    clear(main);
    if (!review) { showView("daily"); return; }
    const wrap = el("section", { class: "panel" });
    const e = review.entry;
    wrap.appendChild(el("h2", { text: "本组结果" }));
    wrap.appendChild(el("p", { class: "notice ok", text: `模式 ${e.mode === "daily" ? "每日一练" : e.mode === "retry" ? "错题重练" : "专项练习"} · ${e.correct}/${e.total} 正确 · 用时 ${e.durationSec} 秒` }));
    const list = el("div", { class: "review-list" });
    review.results.forEach((r, i) => {
      const q = r.question;
      const card = el("article", { class: `review-card ${r.correct ? "ok" : "bad"}` });
      const head = el("div", { class: "review-head" });
      head.appendChild(el("strong", { text: `${i + 1}. ${subjectLabel(q.subject)} · ${q.type === "multiple" ? "多选" : "单选"}` }));
      head.appendChild(el("span", { class: r.correct ? "tag ok" : "tag warn", text: r.correct ? "正确" : "错误" }));
      card.appendChild(head);
      if (q.passage) card.appendChild(el("pre", { class: "passage", text: q.passage }));
      card.appendChild(el("p", { class: "stem", text: q.stem }));
      card.appendChild(el("p", { class: "muted", text: `你的答案：${answerLetters(r.selected, q.options.length)}；正确答案：${answerLetters(q.answer, q.options.length)}` }));
      card.appendChild(el("p", { text: q.explanation }));
      const tac = el("div", { class: "tactics" });
      tac.appendChild(el("strong", { text: "考场提示：" }));
      tac.appendChild(el("span", { text: `识别——${q.tactics.identify} 最快下手——${q.tactics.fast} 何时跳题——${q.tactics.skip}` }));
      card.appendChild(tac);
      list.appendChild(card);
    });
    wrap.appendChild(list);
    const row = el("div", { class: "btn-row" });
    const back = el("button", { class: "btn primary", text: "返回", type: "button" });
    back.addEventListener("click", () => { const next = review && review.returnView ? review.returnView : "daily"; review = null; showView(next); });
    row.appendChild(back);
    if (review.results.some((r) => !r.correct)) {
      const retry = el("button", { class: "btn", text: "重练本组错题", type: "button" });
      retry.addEventListener("click", startReviewRetry);
      row.appendChild(retry);
    }
    wrap.appendChild(row);
    main.appendChild(wrap);
  }

  function renderStats() {
    const wrap = el("section", { class: "panel" });
    wrap.appendChild(el("h2", { text: "学习统计" }));
    const stats = L.computeStats(state.progress, state.history, bankQuestions);
    const cards = el("div", { class: "stat-cards" });
    const items = [
      ["累计作答", String(stats.attempts)],
      ["正确率", `${Math.round(stats.accuracy * 100)}%`],
      ["连续打卡", `${stats.streak} 天`],
      ["错题/到期", `${stats.wrongBook}/${stats.due}`],
      ["已完成每日", String(stats.dailyCount)]
    ];
    for (const [k, v] of items) {
      const card = el("div", { class: "stat-card" });
      card.appendChild(el("span", { class: "muted", text: k }));
      card.appendChild(el("strong", { text: v }));
      cards.appendChild(card);
    }
    wrap.appendChild(cards);
    wrap.appendChild(el("h3", { text: "模块正确率" }));
    const list = el("div", { class: "subject-stats" });
    for (const s of L.SUBJECTS) {
      const row = stats.bySubject[s.key] || { answered: 0, correct: 0, label: s.label };
      const pct = row.answered ? Math.round((row.correct / row.answered) * 100) : 0;
      const line = el("div", { class: "stat-row" });
      line.appendChild(el("span", { text: s.label }));
      const track = el("div", { class: "bar" });
      const fill = el("div", { class: "bar-fill" });
      fill.style.width = `${pct}%`;
      track.appendChild(fill);
      line.appendChild(track);
      line.appendChild(el("span", { class: "muted", text: `${row.correct}/${row.answered} · ${pct}%` }));
      list.appendChild(line);
    }
    wrap.appendChild(list);
    wrap.appendChild(el("h3", { text: "最近记录" }));
    const recent = el("ul", { class: "history" });
    const rows = state.history.slice(-10).reverse();
    if (!rows.length) recent.appendChild(el("li", { class: "muted", text: "暂无记录。" }));
    for (const h of rows) {
      recent.appendChild(el("li", { text: `${h.date} · ${h.mode === "daily" ? "每日" : h.mode === "retry" ? "错题" : "专项"} · ${h.correct}/${h.total} · ${h.completed ? "已完成" : "未完成"}` }));
    }
    wrap.appendChild(recent);
    main.appendChild(wrap);
  }

  function renderData() {
    clear(main);
    const wrap = el("section", { class: "panel" });
    wrap.appendChild(el("h2", { text: "数据管理" }));
    wrap.appendChild(el("p", { class: "notice", text: "内置题库为原创模拟题，非官方真题；所有进度只保存在本机浏览器，不会上传。" }));
    const bank = el("div", { class: "data-block" });
    bank.appendChild(el("h3", { text: "题库" }));
    bank.appendChild(el("p", { class: "muted", text: `当前来源：${bankMeta.source === "imported" ? "已导入 JSON" : "内置示例"} · 题量 ${bankMeta.count}` }));
    if (bankMeta.importedAt) bank.appendChild(el("p", { class: "muted", text: `导入时间：${bankMeta.importedAt}` }));
    if (importedBank) {
      bank.appendChild(el("p", { class: "muted", text: `已保存导入题库：${importedBank.count} 题${importedBank.importedAt ? ` · 导入时间 ${importedBank.importedAt}` : ""}。切换题库不会删除学习数据。` }));
    } else if (importedBankInvalid) {
      bank.appendChild(el("p", { class: "notice error", text: "已保存的导入题库无效，暂不能切换或导出；可重新导入或清空数据。" }));
    }
    const bankRow = el("div", { class: "btn-row" });
    const bankInput = el("input", { type: "file", accept: ".json,application/json", id: "bank-file", class: "file-input" });
    const bankBtn = el("button", { class: "btn", text: "导入题库 JSON", type: "button" });
    bankBtn.addEventListener("click", () => bankInput.click());
    bankInput.addEventListener("change", () => handleBankFile(bankInput.files && bankInput.files[0]));
    bankRow.append(bankInput, bankBtn);
    bank.appendChild(bankRow);
    const sourceRow = el("div", { class: "btn-row" });
    const builtinBtn = el("button", { class: "btn", text: "切回内置题库", type: "button" });
    builtinBtn.addEventListener("click", () => switchBankSource(BANK_SOURCE_BUILTIN));
    const importedBtn = el("button", { class: "btn", text: "切回已导入题库", type: "button" });
    importedBtn.disabled = !importedBank;
    importedBtn.title = importedBank ? "切换到已保存的导入题库" : "没有有效的已导入题库";
    importedBtn.addEventListener("click", () => switchBankSource(BANK_SOURCE_IMPORTED));
    const exportBankBtn = el("button", { class: "btn", text: "导出已导入题库 JSON", type: "button" });
    exportBankBtn.disabled = !importedBank;
    exportBankBtn.addEventListener("click", exportImportedBank);
    sourceRow.append(builtinBtn, importedBtn, exportBankBtn);
    bank.appendChild(sourceRow);
    bank.appendChild(el("p", { class: "muted hint", text: "切换题库只改变当前使用的题库；进度、错题与每日安排按题目 ID 保留，另一题库的错题会暂时隐藏，切回后恢复。存在未提交练习时请先提交或明确结束。" }));
    wrap.appendChild(bank);
    const personal = el("div", { class: "data-block" });
    personal.appendChild(el("h3", { text: "个人数据" }));
    const pRow = el("div", { class: "btn-row" });
    const exportBtn = el("button", { class: "btn", text: "导出学习数据", type: "button" });
    exportBtn.addEventListener("click", exportPersonal);
    const importInput = el("input", { type: "file", accept: ".json,application/json", id: "progress-file", class: "file-input" });
    const importBtn = el("button", { class: "btn", text: "导入学习数据", type: "button" });
    importBtn.addEventListener("click", () => importInput.click());
    importInput.addEventListener("change", () => handlePersonalFile(importInput.files && importInput.files[0]));
    pRow.append(exportBtn, importBtn, importInput);
    personal.appendChild(pRow);
    wrap.appendChild(personal);
    const danger = el("div", { class: "data-block danger" });
    danger.appendChild(el("h3", { text: "重置" }));
    danger.appendChild(el("p", { class: "muted", text: "清空本机全部学习记录、错题本、每日安排与已导入题库，恢复为内置示例题库。" }));
    const resetBtn = el("button", { class: "btn danger", text: "清空全部数据", type: "button" });
    resetBtn.addEventListener("click", resetAll);
    danger.appendChild(resetBtn);
    wrap.appendChild(danger);
    const status = el("p", { class: "notice", id: "io-status", text: " " });
    wrap.appendChild(status);
    main.appendChild(wrap);
  }

  function bankSourceName(source) {
    return source === BANK_SOURCE_IMPORTED ? "已导入题库" : "内置题库";
  }

  function switchBankSource(source) {
    if (source !== BANK_SOURCE_BUILTIN && source !== BANK_SOURCE_IMPORTED) return;
    if (source === bankSource) {
      setIOStatus(`当前已在使用${bankSourceName(source)}。`, "");
      return;
    }
    if (source === BANK_SOURCE_IMPORTED && !importedBank) {
      setIOStatus("没有有效的已导入题库可切换。", "error");
      return;
    }
    if (state.session) {
      setIOStatus("当前有未提交练习，请先回到练习提交，或在练习页明确结束后再切换题库。", "error");
      return;
    }
    if (!window.confirm(`切换到${bankSourceName(source)}不会删除学习数据、错题本或每日安排。继续吗？`)) {
      setIOStatus("已取消切换。", "");
      return;
    }
    if (!safeSet(BANK_SOURCE_KEY, source)) {
      setIOStatus("题库来源保存失败，未切换。", "error");
      return;
    }
    applyBankSource(source);
    renderData();
    setIOStatus(`已切换到${bankSourceName(source)}；学习数据已保留。`, "ok");
  }

  function exportImportedBank() {
    if (!importedBank) {
      setIOStatus("没有有效的已导入题库可导出。", "error");
      return;
    }
    const text = importedBank.raw || JSON.stringify(importedBank.data, null, 2);
    downloadText(text, `minkao-imported-bank-${L.todayKey()}.json`, "application/json;charset=utf-8");
    setIOStatus("已导出已导入题库 JSON。", "ok");
  }

  function setStatus(msg, type) {
    if (!statusBox) return;
    statusBox.textContent = msg || "";
    statusBox.className = `notice ${type || ""}`.trim();
    if (msg) statusBox.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }

  function setIOStatus(msg, type) {
    const box = document.querySelector("#io-status");
    if (!box) return;
    box.textContent = msg || " ";
    box.className = `notice ${type || ""}`.trim();
  }

  function readFileText(file) {
    return new Promise((resolve, reject) => {
      if (!file) return reject(new Error("未选择文件"));
      if (file.size > L.MAX_IMPORT_BYTES) return reject(new Error("文件过大，最大 2MB"));
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result || ""));
      reader.onerror = () => reject(new Error("文件读取失败"));
      reader.readAsText(file, "utf-8");
    });
  }

  async function handleBankFile(file) {
    try {
      const text = await readFileText(file);
      let data;
      try { data = JSON.parse(text); } catch (_) { throw new Error("JSON 解析失败"); }
      const valid = L.validateQuestionBank(data);
      if (!valid.ok) throw new Error(valid.errors.slice(0, 5).join("；") + (valid.errors.length > 5 ? "；等" : ""));
      if (state.session && hasActiveAnswers(state.session) && !window.confirm("导入题库将替换当前题库并丢弃未提交练习，继续吗？")) {
        setIOStatus("已取消导入。", "");
        return;
      }
      const prevStateJson = JSON.stringify(state);
      const prevReview = review;
      const bankSnapshot = captureBankStorage();
      const hadSession = !!state.session;
      if (!storeBank(valid)) {
        setIOStatus("题库保存失败，未导入。", "error");
        return;
      }
      state.session = null;
      review = null;
      if (hadSession && !saveState()) {
        restoreBankStorage(bankSnapshot);
        loadBank();
        state = JSON.parse(prevStateJson);
        review = prevReview;
        renderData();
        setIOStatus("学习数据保存失败，题库导入已回滚。", "error");
        return;
      }
      renderData();
      setIOStatus(`题库导入成功：${valid.questions.length} 题。`, "ok");
    } catch (err) {
      setIOStatus(`题库导入失败：${err.message || err}`, "error");
    }
  }

  function exportPersonal() {
    const payload = {
      format: "minkao-public-progress-v1",
      exportedAt: new Date().toISOString(),
      progress: state.progress,
      history: state.history
    };
    downloadJson(payload, `minkao-progress-${L.todayKey()}.json`);
    setIOStatus("已导出学习数据 JSON。", "ok");
  }

  function downloadText(text, filename, type) {
    const blob = new Blob([text], { type });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  function downloadJson(obj, filename) {
    downloadText(JSON.stringify(obj, null, 2), filename, "application/json;charset=utf-8");
  }

  async function handlePersonalFile(file) {
    try {
      const text = await readFileText(file);
      let data;
      try { data = JSON.parse(text); } catch (_) { throw new Error("JSON 解析失败"); }
      const valid = L.validatePersonalData(data);
      if (!valid.ok) throw new Error(valid.errors.slice(0, 5).join("；") + (valid.errors.length > 5 ? "；等" : ""));
      const ok = window.confirm("导入将覆盖当前浏览器中的学习记录、错题本、历史，并结束未提交练习。确定继续？");
      if (!ok) { setIOStatus("已取消导入。", ""); return; }
      const prevStateJson = JSON.stringify(state);
      const prevReview = review;
      state.progress = valid.data.progress;
      state.history = valid.data.history;
      state.session = null;
      review = null;
      if (!saveState()) {
        state = JSON.parse(prevStateJson);
        review = prevReview;
        renderData();
        setIOStatus("学习数据保存失败，未导入。", "error");
        return;
      }
      renderData();
      setIOStatus("学习数据导入成功。", "ok");
    } catch (err) {
      setIOStatus(`学习数据导入失败：${err.message || err}`, "error");
    }
  }

  function resetAll() {
    const ok = window.confirm("确定清空本机全部数据吗？该操作不可恢复。\n将删除学习记录、错题本、每日安排与已导入题库。");
    if (!ok) return;
    const snapshot = {
      state: safeGet(STATE_KEY),
      bank: safeGet(BANK_KEY),
      source: safeGet(BANK_SOURCE_KEY)
    };
    const removedState = safeRemove(STATE_KEY);
    const removedBank = safeRemove(BANK_KEY);
    const removedSource = safeRemove(BANK_SOURCE_KEY);
    if (!removedState || !removedBank || !removedSource) {
      if (snapshot.state === null || snapshot.state === undefined) safeRemove(STATE_KEY); else safeSet(STATE_KEY, snapshot.state);
      if (snapshot.bank === null || snapshot.bank === undefined) safeRemove(BANK_KEY); else safeSet(BANK_KEY, snapshot.bank);
      if (snapshot.source === null || snapshot.source === undefined) safeRemove(BANK_SOURCE_KEY); else safeSet(BANK_SOURCE_KEY, snapshot.source);
      renderData();
      setIOStatus("清空失败：浏览器存储不可用，数据未改变。", "error");
      return;
    }
    state = defaultState();
    bankSource = BANK_SOURCE_BUILTIN;
    importedBank = null;
    importedBankInvalid = false;
    bankQuestions = SAMPLE.slice();
    bankMeta = { source: "sample", importedAt: null, count: SAMPLE.length };
    review = null;
    setStatus("已重置为初始状态。", "ok");
    showView("daily");
  }

  function bind() {
    document.querySelectorAll("[data-view]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const v = btn.getAttribute("data-view");
        if (v === "session") {
          if (state.session) showView("session");
          else showView("daily");
        } else showView(v);
      });
    });
    document.addEventListener("keydown", (ev) => {
      if (view !== "session" || !state.session || review) return;
      const tag = (ev.target && ev.target.tagName) || "";
      if (["INPUT", "TEXTAREA", "SELECT"].includes(tag)) return;
      const map = byIdMap();
      const session = state.session;
      const q = map.get(session.questionIds[session.index || 0]);
      if (!q) return;
      if (/^[1-9]$/.test(ev.key)) {
        const idx = Number(ev.key) - 1;
        if (idx < q.options.length) {
          ev.preventDefault();
          toggleOption(q.id, idx);
        }
      } else if (ev.key === "ArrowLeft") {
        ev.preventDefault();
        gotoSession((session.index || 0) - 1);
      } else if (ev.key === "ArrowRight") {
        ev.preventDefault();
        gotoSession((session.index || 0) + 1);
      }
    });
  }

  function init() {
    loadBank();
    prepareToday();
    bind();
    setStatus("");
    showView("daily");
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();
})();
