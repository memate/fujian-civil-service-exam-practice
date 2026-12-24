(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  root.MinkaoLogic = api;
})(typeof self !== "undefined" ? self : globalThis, function () {
  "use strict";

  const SUBJECTS = [
    { key: "politics", label: "政治理论" },
    { key: "common", label: "常识" },
    { key: "language", label: "言语理解" },
    { key: "quantity", label: "数量关系" },
    { key: "judgment", label: "判断推理" },
    { key: "data", label: "资料分析" }
  ];
  const SUBJECT_KEYS = SUBJECTS.map((s) => s.key);
  const SUBJECT_LABEL = Object.fromEntries(SUBJECTS.map((s) => [s.key, s.label]));
  const ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;
  const RESERVED_IDS = new Set(["__proto__", "constructor", "prototype"]);
  function isSafeId(id) {
    return typeof id === "string" && ID_PATTERN.test(id) && !RESERVED_IDS.has(id);
  }
  const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
  const SESSION_MODES = ["daily", "drill", "retry"];
  const REVIEW_INTERVALS = [1, 3, 7, 15, 30];
  const WRONG_INTERVALS = [1, 2, 4, 7, 15];
  const MAX_IMPORT_BYTES = 2 * 1024 * 1024;
  const MAX_QUESTIONS = 1000;

  function clamp(min, max, value) {
    return Math.min(max, Math.max(min, value));
  }

  function pad2(n) {
    return String(n).padStart(2, "0");
  }

  function todayKey(date) {
    const d = date instanceof Date ? date : new Date();
    if (Number.isNaN(d.getTime())) return "";
    return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
  }

  function parseDateKey(key) {
    if (typeof key !== "string" || !DATE_PATTERN.test(key)) return null;
    const [y, m, d] = key.split("-").map(Number);
    const dt = new Date(y, m - 1, d);
    if (dt.getFullYear() !== y || dt.getMonth() !== m - 1 || dt.getDate() !== d) return null;
    return dt;
  }

  function isValidDateKey(key) {
    return parseDateKey(key) !== null;
  }

  function addDaysKey(key, days) {
    const dt = parseDateKey(key);
    if (!dt) return "";
    dt.setDate(dt.getDate() + days);
    return todayKey(dt);
  }

  function hashString(input) {
    let h = 2166136261;
    const s = String(input);
    for (let i = 0; i < s.length; i++) {
      h ^= s.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return h >>> 0;
  }

  function seededRandom(seed) {
    let a = (Number(seed) >>> 0) || 1;
    return function () {
      a |= 0;
      a = (a + 0x6d2b79f5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function normalizeIndices(list) {
    if (!Array.isArray(list)) return [];
    const seen = new Set();
    const out = [];
    for (const item of list) {
      const n = Number(item);
      if (Number.isInteger(n) && !seen.has(n)) {
        seen.add(n);
        out.push(n);
      }
    }
    return out.sort((a, b) => a - b);
  }

  function gradeAnswer(question, selected) {
    if (!question || !Array.isArray(question.answer)) return false;
    const want = normalizeIndices(question.answer);
    const got = normalizeIndices(selected);
    if (want.length !== got.length) return false;
    return want.every((v, i) => v === got[i]);
  }

  function isSingle(question) {
    return question && question.type === "single";
  }

  function isMultiple(question) {
    return question && question.type === "multiple";
  }

  function cleanText(value, max) {
    if (typeof value !== "string") return "";
    return value.replace(/\r\n/g, "\n").trim().slice(0, max);
  }

  function validateQuestion(raw, index) {
    const errors = [];
    const label = `第${index + 1}题`;
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
      return { ok: false, errors: [`${label}不是对象`] };
    }
    const q = {
      id: typeof raw.id === "string" ? raw.id.trim() : "",
      subject: typeof raw.subject === "string" ? raw.subject.trim() : "",
      type: typeof raw.type === "string" ? raw.type.trim() : "",
      stem: cleanText(raw.stem, 1200),
      passage: cleanText(raw.passage, 6000),
      options: [],
      answer: normalizeIndices(raw.answer),
      explanation: cleanText(raw.explanation, 2500),
      tactics: {},
      provenance: cleanText(raw.provenance, 300)
    };
    if (!isSafeId(q.id)) errors.push(`${label} id 缺失或格式非法`);
    if (!SUBJECT_KEYS.includes(q.subject)) errors.push(`${label} subject 非法`);
    if (q.type !== "single" && q.type !== "multiple") errors.push(`${label} type 仅支持 single/multiple`);
    if (!q.stem) errors.push(`${label} stem 缺失`);
    if (!Array.isArray(raw.options) || raw.options.length < 2 || raw.options.length > 8) {
      errors.push(`${label} options 需要 2-8 个`);
    } else {
      q.options = raw.options.map((o, i) => cleanText(o, 800)).filter((o) => o.length > 0);
      if (q.options.length !== raw.options.length || q.options.length < 2) errors.push(`${label} options 含空项`);
    }
    if (!Array.isArray(raw.answer) || raw.answer.length === 0) {
      errors.push(`${label} answer 缺失`);
    } else {
      const rawNums = raw.answer.map(Number);
      const max = q.options.length;
      if (rawNums.some((n) => !Number.isInteger(n))) errors.push(`${label} answer 含非整数`);
      if (rawNums.some((n) => n < 0 || n >= max)) errors.push(`${label} answer 越界`);
      if (new Set(rawNums).size !== rawNums.length) errors.push(`${label} answer 重复`);
      if (q.type === "single" && rawNums.length !== 1) errors.push(`${label} single 必须只有一个答案`);
      if (q.type === "multiple" && rawNums.length < 2) errors.push(`${label} multiple 至少两个答案`);
    }
    if (!q.explanation) errors.push(`${label} explanation 缺失`);
    if (!raw.tactics || typeof raw.tactics !== "object") {
      errors.push(`${label} tactics 缺失`);
    } else {
      for (const key of ["identify", "fast", "skip"]) {
        q.tactics[key] = cleanText(raw.tactics[key], 600);
        if (!q.tactics[key]) errors.push(`${label} tactics.${key} 缺失`);
      }
    }
    return errors.length ? { ok: false, errors } : { ok: true, question: q };
  }

  function validateQuestionsArray(list) {
    const errors = [];
    const questions = [];
    const seen = new Set();
    if (!Array.isArray(list)) return { ok: false, questions: [], errors: ["questions 必须是数组"] };
    if (list.length === 0) errors.push("questions 不能为空");
    if (list.length > MAX_QUESTIONS) errors.push(`questions 最多 ${MAX_QUESTIONS} 题`);
    list.slice(0, MAX_QUESTIONS + 1).forEach((raw, i) => {
      const r = validateQuestion(raw, i);
      if (!r.ok) {
        errors.push(...r.errors);
        return;
      }
      if (seen.has(r.question.id)) {
        errors.push(`id 重复: ${r.question.id}`);
        return;
      }
      seen.add(r.question.id);
      questions.push(r.question);
    });
    return { ok: errors.length === 0, questions, errors };
  }

  function validateQuestionBank(data) {
    if (!data || typeof data !== "object" || Array.isArray(data)) {
      return { ok: false, questions: [], errors: ["题库必须是 JSON 对象"] };
    }
    if (data.format !== "minkao-public-bank-v1") {
      return { ok: false, questions: [], errors: ["format 必须是 minkao-public-bank-v1"] };
    }
    if (data.version !== undefined && data.version !== 1) {
      return { ok: false, questions: [], errors: ["version 仅支持 1"] };
    }
    const result = validateQuestionsArray(data.questions);
    return result;
  }

  function questionByIdMap(questions) {
    const map = new Map();
    for (const q of questions || []) {
      if (q && q.id) map.set(q.id, q);
    }
    return map;
  }

  function seenInfo(progress, qid) {
    const p = progress && progress[qid];
    if (!p) return { unseen: true, lastMs: 0 };
    const lastMs = Number(p.lastSeenAt) || (isValidDateKey(p.lastSeen) ? parseDateKey(p.lastSeen).getTime() : 0);
    return { unseen: false, lastMs };
  }

  function orderSubjects(prefer) {
    const preferKeys = Array.isArray(prefer) ? prefer.filter((k) => SUBJECT_KEYS.includes(k)) : [];
    const rest = SUBJECT_KEYS.filter((k) => !preferKeys.includes(k));
    return preferKeys.concat(rest);
  }

  function candidateSort(seenMap, seed) {
    return function (a, b) {
      const sa = seenInfo(seenMap.progress, a.id);
      const sb = seenInfo(seenMap.progress, b.id);
      if (sa.unseen !== sb.unseen) return sa.unseen ? -1 : 1;
      if (sa.lastMs !== sb.lastMs) return sa.lastMs - sb.lastMs;
      const ha = hashString(`${a.id}|${seed}`);
      const hb = hashString(`${b.id}|${seed}`);
      return ha - hb;
    };
  }

  function selectQuestions(questions, options) {
    const opts = options || {};
    const count = clamp(1, MAX_QUESTIONS, Number(opts.count) || 10);
    const subject = SUBJECT_KEYS.includes(opts.subject) ? opts.subject : null;
    const seed = Number(opts.seed) || hashString(todayKey() + "|minkao");
    const exclude = new Set(Array.isArray(opts.excludeIds) ? opts.excludeIds : []);
    const progress = opts.progress || {};
    const pool = (questions || []).filter((q) => q && q.id && !exclude.has(q.id) && (!subject || q.subject === subject));
    if (!opts.spreadSubjects) {
      const sorted = pool.slice().sort(candidateSort({ progress }, seed));
      return sorted.slice(0, count);
    }
    const bySubject = new Map();
    for (const q of pool) {
      if (!bySubject.has(q.subject)) bySubject.set(q.subject, []);
      bySubject.get(q.subject).push(q);
    }
    const order = orderSubjects(opts.preferSubjects);
    const buckets = order.map((key) => (bySubject.get(key) || []).slice().sort(candidateSort({ progress }, seed + hashString(key)))).filter((b) => b.length);
    const out = [];
    let added = true;
    while (out.length < count && added) {
      added = false;
      for (const bucket of buckets) {
        if (out.length >= count) break;
        if (bucket.length) {
          out.push(bucket.shift());
          added = true;
        }
      }
    }
    return out;
  }

  function selectRetryQuestions(questions, progress, count, today) {
    const pool = (questions || []).filter((q) => {
      const p = progress && progress[q.id];
      return p && p.wrongBook && (!p.nextReview || p.nextReview <= today);
    });
    pool.sort((a, b) => {
      const pa = progress[a.id];
      const pb = progress[b.id];
      const na = pa.nextReview || "0000-00-00";
      const nb = pb.nextReview || "0000-00-00";
      if (na !== nb) return na < nb ? -1 : 1;
      return (pa.lastSeenAt || 0) - (pb.lastSeenAt || 0) || a.id.localeCompare(b.id);
    });
    return pool.slice(0, clamp(1, MAX_QUESTIONS, Number(count) || 10));
  }

  function dailyCountForRecord(record) {
    if (!record) return 10;
    const total = Number(record.total) || 0;
    const answered = Number(record.answered) || 0;
    const correct = Number(record.correct) || 0;
    const completion = total > 0 ? clamp(0, 1, answered / total) : 0;
    const accuracy = answered > 0 ? clamp(0, 1, correct / answered) : 0;
    let count = 12 + Math.round((1 - accuracy) * 8) + Math.round(completion * 5);
    if (!record.completed) count -= 4;
    return clamp(10, 25, count);
  }

  function findYesterdayDaily(history, today) {
    const yesterday = addDaysKey(today, -1);
    if (!yesterday) return null;
    const rows = (history || []).filter((h) => h && h.mode === "daily" && h.date === yesterday);
    rows.sort((a, b) => (Number(b.endedAt) || 0) - (Number(a.endedAt) || 0));
    return rows[0] || null;
  }

  function emptyProgressEntry() {
    return {
      attempts: 0,
      correct: 0,
      wrongCount: 0,
      reviewCorrect: 0,
      lastSeen: null,
      lastSeenAt: 0,
      lastResult: null,
      wrongBook: false,
      nextReview: null
    };
  }

  function applyResult(progress, qid, result) {
    const map = progress && typeof progress === "object" ? progress : {};
    if (!isSafeId(qid)) return map;
    const today = result && result.today ? result.today : todayKey();
    const todayMs = Number(result && result.todayMs) || Date.now();
    const mode = result && SESSION_MODES.includes(result.mode) ? result.mode : "drill";
    const correct = !!(result && result.correct);
    const prev = map[qid] && typeof map[qid] === "object" ? { ...emptyProgressEntry(), ...map[qid] } : emptyProgressEntry();
    const next = { ...prev };
    next.attempts = (Number(prev.attempts) || 0) + 1;
    next.lastSeen = today;
    next.lastSeenAt = todayMs;
    if (correct) {
      next.correct = (Number(prev.correct) || 0) + 1;
      next.lastResult = "correct";
      if (mode === "retry" && prev.wrongBook) {
        next.reviewCorrect = (Number(prev.reviewCorrect) || 0) + 1;
        const idx = clamp(0, REVIEW_INTERVALS.length - 1, next.reviewCorrect - 1);
        next.nextReview = addDaysKey(today, REVIEW_INTERVALS[idx]);
        if (next.reviewCorrect >= 3) {
          next.wrongBook = false;
          next.nextReview = null;
        }
      }
    } else {
      next.wrongCount = (Number(prev.wrongCount) || 0) + 1;
      next.lastResult = "wrong";
      next.wrongBook = true;
      next.reviewCorrect = 0;
      const idx = clamp(0, WRONG_INTERVALS.length - 1, next.wrongCount - 1);
      next.nextReview = addDaysKey(today, WRONG_INTERVALS[idx]);
    }
    map[qid] = next;
    return map;
  }

  function evaluateSession(session, questionById) {
    const answers = session && session.answers && typeof session.answers === "object" ? session.answers : {};
    const ids = Array.isArray(session && session.questionIds) ? session.questionIds : [];
    const results = [];
    const subjectStats = {};
    let answered = 0;
    let correct = 0;
    for (const id of ids) {
      const q = questionById.get(id);
      if (!q) continue;
      const selected = normalizeIndices(answers[id]);
      const isCorrect = selected.length > 0 && gradeAnswer(q, selected);
      if (selected.length > 0) answered += 1;
      if (isCorrect) correct += 1;
      const sub = subjectStats[q.subject] || (subjectStats[q.subject] = { answered: 0, correct: 0 });
      if (selected.length > 0) sub.answered += 1;
      if (isCorrect) sub.correct += 1;
      results.push({ id, question: q, selected, correct: isCorrect, answered: selected.length > 0 });
    }
    return { results, answered, correct, total: results.length, subjectStats };
  }

  function buildHistoryEntry(session, evaluated, endedAt) {
    return {
      id: `${session.mode}-${session.date}-${session.id || hashString(session.questionIds.join(","))}`,
      mode: session.mode,
      date: session.date,
      total: evaluated.total,
      answered: evaluated.answered,
      correct: evaluated.correct,
      completed: evaluated.answered === evaluated.total && evaluated.total > 0,
      subjectStats: evaluated.subjectStats,
      durationSec: Math.max(0, Math.round(((endedAt || Date.now()) - (Number(session.startedAt) || endedAt || Date.now())) / 1000)),
      endedAt: endedAt || Date.now()
    };
  }

  function rolloverSession(session, today, questionById) {
    if (!session || !session.date || session.date === today) return { session, historyEntry: null };
    const evaluated = evaluateSession(session, questionById);
    const entry = buildHistoryEntry(session, evaluated, Date.now());
    entry.completed = false;
    return { session: null, historyEntry: entry };
  }

  function computeStats(progress, history, questions) {
    const bySubject = {};
    for (const s of SUBJECTS) bySubject[s.key] = { label: s.label, answered: 0, correct: 0 };
    let attempts = 0;
    let correct = 0;
    let wrongBook = 0;
    let due = 0;
    const today = todayKey();
    for (const q of questions || []) {
      const p = progress && progress[q.id];
      if (!p) continue;
      attempts += Number(p.attempts) || 0;
      correct += Number(p.correct) || 0;
      if (p.wrongBook) wrongBook += 1;
      if (p.wrongBook && (!p.nextReview || p.nextReview <= today)) due += 1;
      const bucket = bySubject[q.subject] || (bySubject[q.subject] = { label: SUBJECT_LABEL[q.subject] || q.subject, answered: 0, correct: 0 });
      bucket.answered += Number(p.attempts) || 0;
      bucket.correct += Number(p.correct) || 0;
    }
    const daily = (history || []).filter((h) => h && h.mode === "daily" && h.completed);
    let streak = 0;
    if (daily.length) {
      const days = new Set(daily.map((h) => h.date));
      let cursor = days.has(today) ? today : addDaysKey(today, -1);
      while (cursor && days.has(cursor)) {
        streak += 1;
        cursor = addDaysKey(cursor, -1);
      }
    }
    return {
      attempts,
      correct,
      accuracy: attempts ? correct / attempts : 0,
      wrongBook,
      due,
      streak,
      bySubject,
      dailyCount: daily.length
    };
  }

  function sanitizeProgressEntry(raw) {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
    const base = emptyProgressEntry();
    const out = { ...base };
    for (const key of ["attempts", "correct", "wrongCount", "reviewCorrect", "lastSeenAt"]) {
      const n = Number(raw[key]);
      out[key] = Number.isFinite(n) ? clamp(0, 1000000, Math.floor(n)) : base[key];
    }
    out.lastSeen = isValidDateKey(raw.lastSeen) ? raw.lastSeen : null;
    out.lastResult = raw.lastResult === "correct" || raw.lastResult === "wrong" ? raw.lastResult : null;
    out.wrongBook = !!raw.wrongBook;
    out.nextReview = isValidDateKey(raw.nextReview) ? raw.nextReview : null;
    return out;
  }

  function sanitizeHistoryEntry(raw) {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
    const mode = SESSION_MODES.includes(raw.mode) ? raw.mode : null;
    if (!mode || !isValidDateKey(raw.date)) return null;
    const subjectStats = {};
    if (raw.subjectStats && typeof raw.subjectStats === "object" && !Array.isArray(raw.subjectStats)) {
      for (const [k, v] of Object.entries(raw.subjectStats).slice(0, 50)) {
        if (!SUBJECT_KEYS.includes(k) || !v || typeof v !== "object") continue;
        subjectStats[k] = {
          answered: clamp(0, 100000, Math.floor(Number(v.answered) || 0)),
          correct: clamp(0, 100000, Math.floor(Number(v.correct) || 0))
        };
      }
    }
    return {
      id: cleanText(raw.id, 160) || `${mode}-${raw.date}`,
      mode,
      date: raw.date,
      total: clamp(0, MAX_QUESTIONS, Math.floor(Number(raw.total) || 0)),
      answered: clamp(0, MAX_QUESTIONS, Math.floor(Number(raw.answered) || 0)),
      correct: clamp(0, MAX_QUESTIONS, Math.floor(Number(raw.correct) || 0)),
      completed: !!raw.completed,
      subjectStats,
      durationSec: clamp(0, 86400 * 30, Math.floor(Number(raw.durationSec) || 0)),
      endedAt: Number.isFinite(Number(raw.endedAt)) ? Number(raw.endedAt) : Date.now()
    };
  }

  function validatePersonalData(data) {
    const errors = [];
    if (!data || typeof data !== "object" || Array.isArray(data)) {
      return { ok: false, data: null, errors: ["个人数据必须是 JSON 对象"] };
    }
    if (data.format !== "minkao-public-progress-v1") {
      errors.push("format 必须是 minkao-public-progress-v1");
    }
    const progress = {};
    if (!data.progress || typeof data.progress !== "object" || Array.isArray(data.progress)) {
      errors.push("progress 必须是对象");
    } else {
      const entries = Object.entries(data.progress);
      if (entries.length > 20000) errors.push("progress 条目过多");
      for (const [qid, raw] of entries.slice(0, 20000)) {
        if (!isSafeId(qid)) {
          errors.push(`progress id 非法: ${qid}`);
          continue;
        }
        const p = sanitizeProgressEntry(raw);
        if (p) progress[qid] = p;
      }
    }
    const history = [];
    if (!Array.isArray(data.history)) {
      errors.push("history 必须是数组");
    } else {
      if (data.history.length > 5000) errors.push("history 过多");
      for (const raw of data.history.slice(0, 5000)) {
        const h = sanitizeHistoryEntry(raw);
        if (h) history.push(h);
      }
    }
    return { ok: errors.length === 0, data: { format: "minkao-public-progress-v1", progress, history }, errors };
  }

  return {
    SUBJECTS,
    SUBJECT_KEYS,
    SUBJECT_LABEL,
    MAX_IMPORT_BYTES,
    MAX_QUESTIONS,
    clamp,
    todayKey,
    parseDateKey,
    isValidDateKey,
    addDaysKey,
    hashString,
    seededRandom,
    isSafeId,
    normalizeIndices,
    gradeAnswer,
    validateQuestion,
    validateQuestionsArray,
    validateQuestionBank,
    questionByIdMap,
    selectQuestions,
    selectRetryQuestions,
    dailyCountForRecord,
    findYesterdayDaily,
    emptyProgressEntry,
    applyResult,
    evaluateSession,
    buildHistoryEntry,
    rolloverSession,
    computeStats,
    validatePersonalData
  };
});
