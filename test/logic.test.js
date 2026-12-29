const test = require("node:test");
const assert = require("node:assert/strict");
const L = require("../logic.js");
const bank = require("../questions.js");

const questions = bank.questions;
const byId = L.questionByIdMap(questions);

test("sample bank validates and covers six modules without duplicate ids", () => {
  const result = L.validateQuestionsArray(questions);
  assert.equal(result.ok, true, result.errors.join(";"));
  assert.ok(questions.length === 123, `count=${questions.length}`);
  const ids = new Set(questions.map((q) => q.id));
  assert.equal(ids.size, questions.length);
  for (const s of L.SUBJECTS) {
    assert.ok(questions.some((q) => q.subject === s.key), `missing ${s.key}`);
  }
});

test("every sample answer is in range and matches type", () => {
  for (const q of questions) {
    assert.ok(Array.isArray(q.answer) && q.answer.length > 0, q.id);
    assert.ok(q.answer.every((n) => Number.isInteger(n) && n >= 0 && n < q.options.length), q.id);
    if (q.type === "single") assert.equal(q.answer.length, 1, q.id);
    if (q.type === "multiple") assert.ok(q.answer.length >= 2, q.id);
    assert.ok(q.explanation.length > 0, q.id);
    for (const k of ["identify", "fast", "skip"]) assert.ok(q.tactics[k].length > 0, `${q.id}.${k}`);
  }
});

test("grading requires exact answer set", () => {
  const single = byId.get("pol-002");
  const multi = byId.get("pol-004");
  assert.equal(L.gradeAnswer(single, [1]), true);
  assert.equal(L.gradeAnswer(single, [0]), false);
  assert.equal(L.gradeAnswer(multi, [0, 1, 2]), true);
  assert.equal(L.gradeAnswer(multi, [0, 1, 2, 3]), false);
  assert.equal(L.gradeAnswer(multi, [0, 1]), false);
  assert.equal(L.gradeAnswer(multi, []), false);
});

test("daily count stays in 10-25 and adapts to yesterday", () => {
  assert.equal(L.dailyCountForRecord(null), 10);
  const perfect = { completed: true, total: 10, answered: 10, correct: 10 };
  const weak = { completed: true, total: 10, answered: 10, correct: 0 };
  const partial = { completed: false, total: 10, answered: 5, correct: 5 };
  assert.equal(L.dailyCountForRecord(perfect), 17);
  assert.equal(L.dailyCountForRecord(weak), 25);
  assert.equal(L.dailyCountForRecord(partial), 11);
  for (const rec of [perfect, weak, partial, { completed: true, total: 20, answered: 12, correct: 3 }]) {
    const n = L.dailyCountForRecord(rec);
    assert.ok(n >= 10 && n <= 25, `count=${n}`);
  }
  assert.ok(L.dailyCountForRecord(weak) > L.dailyCountForRecord(perfect));
});

test("duplicate ids are rejected during bank validation", () => {
  const bad = {
    format: "minkao-public-bank-v1",
    version: 1,
    questions: [questions[0], { ...questions[0], stem: "改写题干" }]
  };
  const result = L.validateQuestionBank(bad);
  assert.equal(result.ok, false);
  assert.ok(result.errors.some((e) => e.includes("重复")));
});

test("selection avoids seen questions before repeats and never duplicates", () => {
  const progress = {};
  const seenIds = questions.slice(0, questions.length - 1).map((q) => q.id);
  for (const id of seenIds) {
    progress[id] = { ...L.emptyProgressEntry(), attempts: 1, correct: 0, lastSeenAt: 1, lastSeen: "2026-12-23" };
  }
  const picked = L.selectQuestions(questions, { count: 10, spreadSubjects: true, progress, seed: 7 });
  const pickedIds = picked.map((q) => q.id);
  assert.equal(new Set(pickedIds).size, pickedIds.length);
  assert.ok(pickedIds.includes(questions[questions.length - 1].id), "unseen question should be prioritized");
});

test("date keys roll over offline/next day without losing yesterday record", () => {
  assert.equal(L.addDaysKey("2026-12-24", -1), "2026-12-23");
  assert.equal(L.addDaysKey("2026-12-24", 1), "2026-12-25");
  const q = questions[0];
  const session = {
    id: "daily-2026-12-23-x",
    mode: "daily",
    date: "2026-12-23",
    startedAt: Date.parse("2026-12-23T09:00:00+08:00"),
    questionIds: [q.id],
    answers: { [q.id]: [q.answer[0]] }
  };
  const map = new Map([[q.id, q]]);
  const rolled = L.rolloverSession(session, "2026-12-24", map);
  assert.equal(rolled.session, null);
  assert.equal(rolled.historyEntry.date, "2026-12-23");
  assert.equal(rolled.historyEntry.completed, false);
  const same = L.rolloverSession(session, "2026-12-23", map);
  assert.equal(same.session, session);
  assert.equal(same.historyEntry, null);
  const yesterday = L.findYesterdayDaily([rolled.historyEntry], "2026-12-24");
  assert.equal(yesterday.date, "2026-12-23");
  assert.equal(L.findYesterdayDaily([rolled.historyEntry], "2026-12-25"), null);
});

test("import validation rejects malformed and malicious ids", () => {
  const badFormat = { format: "other", questions: [] };
  assert.equal(L.validateQuestionBank(badFormat).ok, false);
  const badId = {
    format: "minkao-public-bank-v1",
    version: 1,
    questions: [{ ...questions[0], id: "<img src=x onerror=alert(1)>" }]
  };
  const result = L.validateQuestionBank(badId);
  assert.equal(result.ok, false);
  assert.ok(result.errors.some((e) => e.includes("id")));
  const protoId = { ...badId, questions: [{ ...questions[0], id: "__proto__" }] };
  assert.equal(L.validateQuestionBank(protoId).ok, false);
});

test("personal export validation rejects malicious ids and accepts clean data", () => {
  const good = {
    format: "minkao-public-progress-v1",
    progress: {
      [questions[0].id]: { attempts: 2, correct: 1, wrongCount: 1, wrongBook: true, nextReview: "2026-12-25", lastSeen: "2026-12-24", lastResult: "wrong" },
      ["__proto__"]: { attempts: 99, correct: 0 },
      ["<script>"]: { attempts: 5 }
    },
    history: [
      { id: "daily-2026-12-24-1", mode: "daily", date: "2026-12-24", total: 10, answered: 10, correct: 7, completed: true, subjectStats: { politics: { answered: 2, correct: 1 } }, durationSec: 600, endedAt: 1760000000000 },
      { mode: "bad", date: "2026-12-24" }
    ]
  };
  const result = L.validatePersonalData(good);
  assert.equal(result.ok, false, "malicious progress ids should fail validation");
  const clean = { ...good, progress: { [questions[0].id]: good.progress[questions[0].id] } };
  const ok = L.validatePersonalData(clean);
  assert.equal(ok.ok, true);
  assert.equal(ok.data.history.length, 1);
  assert.equal(ok.data.progress[questions[0].id].wrongBook, true);
});
