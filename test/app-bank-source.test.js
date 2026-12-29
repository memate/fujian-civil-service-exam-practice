const test = require("node:test");
const assert = require("node:assert/strict");
const L = require("../logic.js");
const questionBank = require("../questions.js");
const sampleBank = require("../sample-bank.example.json");

const APP_PATH = require.resolve("../app.js");
const BANK_KEY = "minkaoPublicEdition.bank.v1";
const BANK_SOURCE_KEY = "minkaoPublicEdition.bankSource.v1";
const STATE_KEY = "minkaoPublicEdition.state.v1";

class FakeStorage {
  constructor(initial = {}, options = {}) {
    this.map = new Map(Object.entries(initial));
    this.failSet = new Set(options.failSet || []);
    this.failSetAll = !!options.failSetAll;
    this.failRemove = new Set(options.failRemove || []);
    this.failRemoveAll = !!options.failRemoveAll;
  }
  getItem(key) {
    return this.map.has(key) ? this.map.get(key) : null;
  }
  setItem(key, value) {
    if (this.failSetAll || this.failSet.has(key)) throw new Error("storage set failed");
    this.map.set(key, String(value));
  }
  removeItem(key) {
    if (this.failRemoveAll || this.failRemove.has(key)) throw new Error("storage remove failed");
    this.map.delete(key);
  }
  dump() {
    return Object.fromEntries(this.map.entries());
  }
}

class FakeNode {
  constructor(doc, tag) {
    this.ownerDocument = doc;
    this.tagName = String(tag).toUpperCase();
    this.childNodes = [];
    this.parentNode = null;
    this.attributes = {};
    this.listeners = {};
    this.style = {};
    this.className = "";
    this.disabled = false;
    this._text = "";
  }
  get firstChild() { return this.childNodes[0] || null; }
  get textContent() {
    if (this.childNodes.length) return this.childNodes.map((n) => n.textContent).join("");
    return this._text;
  }
  set textContent(value) {
    this.childNodes = [];
    this._text = String(value);
  }
  appendChild(child) {
    if (child.parentNode) child.parentNode.removeChild(child);
    child.parentNode = this;
    this.childNodes.push(child);
    return child;
  }
  append(...children) {
    for (const child of children) this.appendChild(typeof child === "string" ? this.ownerDocument.createTextNode(child) : child);
  }
  removeChild(child) {
    const index = this.childNodes.indexOf(child);
    if (index >= 0) {
      this.childNodes.splice(index, 1);
      child.parentNode = null;
    }
    return child;
  }
  remove() {
    if (this.parentNode) this.parentNode.removeChild(this);
  }
  setAttribute(name, value) {
    this.attributes[name] = String(value);
  }
  getAttribute(name) {
    return Object.prototype.hasOwnProperty.call(this.attributes, name) ? this.attributes[name] : null;
  }
  addEventListener(type, fn) {
    (this.listeners[type] || (this.listeners[type] = [])).push(fn);
  }
  dispatch(type, event = {}) {
    event.target = event.target || this;
    for (const fn of this.listeners[type] || []) fn(event);
  }
  click() {
    this.dispatch("click", { target: this });
  }
  scrollIntoView() {}
}

class FakeDocument {
  constructor() {
    this.readyState = "complete";
    this.body = new FakeNode(this, "body");
    this.listeners = {};
  }
  createElement(tag) {
    return new FakeNode(this, tag);
  }
  createTextNode(text) {
    const node = new FakeNode(this, "#text");
    node._text = String(text);
    return node;
  }
  addEventListener(type, fn) {
    (this.listeners[type] || (this.listeners[type] = [])).push(fn);
  }
  _elements() {
    const out = [];
    const walk = (node) => {
      for (const child of node.childNodes) {
        if (child.tagName === "#text") continue;
        out.push(child);
        walk(child);
      }
    };
    walk(this.body);
    return out;
  }
  _matches(node, selector) {
    if (!node || !node.attributes) return false;
    if (selector.startsWith("#")) return node.getAttribute("id") === selector.slice(1);
    if (selector.startsWith("[")) {
      const match = selector.match(/^\[([^\]=]+)(?:="([^"]*)")?\]$/);
      if (!match) return false;
      const value = node.getAttribute(match[1]);
      return match[2] === undefined ? value !== null : value === match[2];
    }
    if (selector.startsWith(".")) return (node.className || "").split(/\s+/).includes(selector.slice(1));
    return node.tagName === selector.toUpperCase();
  }
  querySelector(selector) {
    return this._elements().find((node) => this._matches(node, selector)) || null;
  }
  querySelectorAll(selector) {
    return this._elements().filter((node) => this._matches(node, selector));
  }
}

class FakeBlob {
  constructor(parts, options = {}) {
    this.parts = parts;
    this.type = options.type || "";
  }
}

function shell(document) {
  const views = [
    ["daily", "每日一练"],
    ["drill", "专项练习"],
    ["wrong", "错题本"],
    ["stats", "学习统计"],
    ["data", "数据管理"]
  ];
  for (const [view, label] of views) {
    const btn = document.createElement("button");
    btn.setAttribute("data-view", view);
    btn.textContent = label;
    document.body.appendChild(btn);
  }
  const status = document.createElement("p");
  status.setAttribute("id", "status");
  document.body.appendChild(status);
  const main = document.createElement("main");
  main.setAttribute("id", "main");
  document.body.appendChild(main);
  return { status, main };
}

function installGlobals(options = {}) {
  const storage = new FakeStorage(options.storage || {}, options.storageOptions || {});
  const document = new FakeDocument();
  shell(document);
  const downloads = [];
  const confirms = [];
  const confirmImpl = options.confirm || (() => true);
  global.window = global;
  global.document = document;
  global.localStorage = storage;
  global.Blob = FakeBlob;
  global.URL = {
    createObjectURL(blob) {
      const id = `blob:${downloads.length}`;
      downloads.push({ id, blob });
      return id;
    },
    revokeObjectURL() {}
  };
  global.FileReader = class {
    readAsText(file) {
      this.result = file && typeof file.text === "string" ? file.text : "";
      queueMicrotask(() => {
        if (this.onload) this.onload();
      });
    }
  };
  global.confirm = (message) => {
    confirms.push(message);
    return confirmImpl(message);
  };
  return { document, storage, downloads, confirms };
}

function loadApp(options = {}) {
  const env = installGlobals(options);
  delete require.cache[APP_PATH];
  require(APP_PATH);
  return env;
}

function elements(document) {
  return document._elements();
}

function findButton(document, text) {
  return elements(document).find((node) => node.tagName === "BUTTON" && node.textContent.includes(text)) || null;
}

function clickButton(document, text) {
  const button = findButton(document, text);
  assert.ok(button, `button not found: ${text}`);
  button.click();
  return button;
}

function goView(document, view) {
  const tab = elements(document).find((node) => node.getAttribute("data-view") === view);
  assert.ok(tab, `${view} tab not found`);
  tab.click();
}

function goData(document) {
  goView(document, "data");
}

function ioStatus(document) {
  const box = document.querySelector("#io-status");
  return box ? box.textContent.trim() : "";
}

function currentSourceText(document) {
  return elements(document).map((node) => node.textContent).find((text) => text.includes("当前来源：")) || "";
}

async function chooseFile(document, file) {
  const input = document.querySelector("#bank-file");
  assert.ok(input, "bank file input not found");
  input.files = [file];
  input.dispatch("change", { target: input });
  await new Promise((resolve) => setImmediate(resolve));
  await new Promise((resolve) => setImmediate(resolve));
}

function bankFile(bank, sizeOverride) {
  const text = JSON.stringify(bank);
  return { name: "bank.json", size: sizeOverride === undefined ? text.length : sizeOverride, text };
}

function validBank(id = "imp-001", stem = "导入题干") {
  return {
    format: "minkao-public-bank-v1",
    version: 1,
    questions: [
      {
        id,
        subject: "politics",
        type: "single",
        stem,
        options: ["选项甲", "选项乙"],
        answer: [0],
        explanation: "导入题解析",
        tactics: { identify: "识别", fast: "快速", skip: "跳过" },
        provenance: "隔离测试"
      }
    ]
  };
}

function storedBankPayload(bank) {
  return JSON.stringify({ ...bank, importedAt: "2026-12-29T00:00:00.000Z" });
}

function seedState(progress, extra = {}) {
  return JSON.stringify({
    version: 1,
    session: extra.session || null,
    progress,
    history: extra.history || [
      {
        id: "daily-2026-12-28-1",
        mode: "daily",
        date: "2026-12-28",
        total: 10,
        answered: 10,
        correct: 8,
        completed: true,
        subjectStats: {},
        durationSec: 60,
        endedAt: 1760000000000
      }
    ]
  });
}

test("sample bank demo distinguishes socialist fundamental task from essence", () => {
  const demo = sampleBank.questions.find((q) => q.id === "demo-pol-001");
  assert.ok(demo);
  assert.equal(demo.options[1], "发展社会生产力");
  assert.deepEqual(demo.answer, [1]);
  assert.match(demo.explanation, /本质/);
  assert.equal(L.gradeAnswer(demo, [1]), true);
  assert.equal(L.gradeAnswer(demo, [3]), false);
});

test("limits stay at 1000 questions and 2MB import file", () => {
  assert.equal(L.MAX_QUESTIONS, 1000);
  assert.equal(L.MAX_IMPORT_BYTES, 2 * 1024 * 1024);
  const template = questionBank.questions[0];
  const tooMany = Array.from({ length: L.MAX_QUESTIONS + 1 }, (_, i) => ({ ...template, id: `q-${i}` }));
  const result = L.validateQuestionsArray(tooMany);
  assert.equal(result.ok, false);
  assert.ok(result.errors.some((error) => error.includes("最多")));
});

test("legacy imported bank loads as imported without writing a source key", () => {
  const bank = validBank("legacy-1", "旧导入题");
  const env = loadApp({ storage: { [BANK_KEY]: storedBankPayload(bank) } });
  goData(env.document);
  assert.match(currentSourceText(env.document), /当前来源：已导入 JSON · 题量 1/);
  const importedBtn = findButton(env.document, "切回已导入题库");
  const exportBtn = findButton(env.document, "导出已导入题库 JSON");
  assert.equal(importedBtn.disabled, false);
  assert.equal(exportBtn.disabled, false);
  assert.equal(env.storage.getItem(BANK_SOURCE_KEY), null);
  assert.equal(env.storage.getItem(BANK_KEY), storedBankPayload(bank));
});

test("import, switch back and forth, refresh, export and preserve learning data", async () => {
  const progress = {
    "pol-001": { attempts: 2, correct: 2, wrongCount: 0, wrongBook: false, nextReview: null, lastSeen: "2026-12-28", lastSeenAt: 1, lastResult: "correct" },
    "imp-001": { attempts: 1, correct: 0, wrongCount: 1, wrongBook: true, nextReview: "2026-12-30", lastSeen: "2026-12-28", lastSeenAt: 2, lastResult: "wrong" }
  };
  const env = loadApp({ storage: { [STATE_KEY]: seedState(progress) } });
  goData(env.document);
  await chooseFile(env.document, bankFile(validBank("imp-001", "导入题干")));
  assert.match(ioStatus(env.document), /题库导入成功/);
  assert.equal(env.storage.getItem(BANK_SOURCE_KEY), "imported");
  const importedRaw = env.storage.getItem(BANK_KEY);
  assert.ok(importedRaw);

  clickButton(env.document, "切回内置题库");
  assert.equal(env.storage.getItem(BANK_SOURCE_KEY), "builtin");
  assert.equal(env.storage.getItem(BANK_KEY), importedRaw);
  assert.match(ioStatus(env.document), /已切换到内置题库/);
  assert.match(currentSourceText(env.document), new RegExp(`当前来源：内置示例 · 题量 ${questionBank.questions.length}`));
  assert.match(elements(env.document).map((node) => node.textContent).join("\n"), /已保存导入题库：1 题/);

  const stateAfterSwitch = JSON.parse(env.storage.getItem(STATE_KEY));
  assert.equal(stateAfterSwitch.progress["imp-001"].wrongBook, true);
  assert.equal(stateAfterSwitch.progress["pol-001"].attempts, 2);
  assert.equal(stateAfterSwitch.history.length, 1);

  goView(env.document, "wrong");
  assert.match(elements(env.document).map((node) => node.textContent).join("\n"), /错题 0 道/);
  goData(env.document);
  clickButton(env.document, "导出已导入题库 JSON");
  assert.equal(env.downloads.length, 1);
  assert.equal(env.downloads[0].blob.parts[0], importedRaw);

  clickButton(env.document, "切回已导入题库");
  assert.equal(env.storage.getItem(BANK_SOURCE_KEY), "imported");
  assert.equal(env.storage.getItem(BANK_KEY), importedRaw);
  assert.match(ioStatus(env.document), /已切换到已导入题库/);
  assert.match(currentSourceText(env.document), /当前来源：已导入 JSON · 题量 1/);
  goView(env.document, "wrong");
  assert.match(elements(env.document).map((node) => node.textContent).join("\n"), /错题 1 道/);

  const refreshed = loadApp({ storage: env.storage.dump() });
  goData(refreshed.document);
  assert.match(currentSourceText(refreshed.document), /当前来源：已导入 JSON · 题量 1/);
  assert.equal(JSON.parse(refreshed.storage.getItem(STATE_KEY)).progress["imp-001"].wrongBook, true);
});

test("unsubmitted session blocks bank switching until explicitly ended", () => {
  const bank = validBank("imp-002", "阻止切换题");
  const session = {
    id: "drill-2026-12-29-block",
    mode: "drill",
    date: L.todayKey(),
    subject: "politics",
    startedAt: Date.now(),
    index: 0,
    questionIds: ["pol-001"],
    answers: {}
  };
  const env = loadApp({
    storage: {
      [BANK_KEY]: storedBankPayload(bank),
      [BANK_SOURCE_KEY]: "builtin",
      [STATE_KEY]: seedState({}, { session, history: [] })
    }
  });
  goData(env.document);
  clickButton(env.document, "切回已导入题库");
  assert.match(ioStatus(env.document), /未提交练习/);
  assert.equal(env.storage.getItem(BANK_SOURCE_KEY), "builtin");
  assert.equal(env.confirms.length, 0);

  const answered = { ...session, answers: { "pol-001": [1] } };
  env.storage.map.set(STATE_KEY, seedState({}, { session: answered, history: [] }));
  const reloaded = loadApp({ storage: env.storage.dump() });
  goData(reloaded.document);
  clickButton(reloaded.document, "切回已导入题库");
  assert.match(ioStatus(reloaded.document), /未提交练习/);
  assert.equal(reloaded.storage.getItem(BANK_SOURCE_KEY), "builtin");

  const dailyTab = elements(reloaded.document).find((node) => node.getAttribute("data-view") === "daily");
  dailyTab.click();
  clickButton(reloaded.document, "继续未完成练习");
  clickButton(reloaded.document, "结束练习");
  assert.equal(JSON.parse(reloaded.storage.getItem(STATE_KEY)).session, null);

  goData(reloaded.document);
  clickButton(reloaded.document, "切回已导入题库");
  assert.equal(reloaded.storage.getItem(BANK_SOURCE_KEY), "imported");
  assert.match(currentSourceText(reloaded.document), /当前来源：已导入 JSON · 题量 1/);
});

test("storage write failure does not switch bank or report success", async () => {
  const bank = validBank("imp-003", "失败切换题");
  const env = loadApp({
    storage: { [BANK_KEY]: storedBankPayload(bank), [BANK_SOURCE_KEY]: "builtin" },
    storageOptions: { failSet: [BANK_SOURCE_KEY] }
  });
  goData(env.document);
  clickButton(env.document, "切回已导入题库");
  assert.match(ioStatus(env.document), /保存失败/);
  assert.equal(env.storage.getItem(BANK_SOURCE_KEY), "builtin");
  assert.match(currentSourceText(env.document), /当前来源：内置示例/);

  const importEnv = loadApp({
    storageOptions: { failSet: [BANK_KEY] }
  });
  goData(importEnv.document);
  await chooseFile(importEnv.document, bankFile(validBank("imp-004", "导入失败题")));
  assert.match(ioStatus(importEnv.document), /题库保存失败/);
  assert.equal(importEnv.storage.getItem(BANK_KEY), null);
  assert.equal(importEnv.storage.getItem(BANK_SOURCE_KEY), null);
  assert.match(currentSourceText(importEnv.document), /当前来源：内置示例/);
});

test("reset removes imported bank and bank source key", () => {
  const env = loadApp({
    storage: {
      [BANK_KEY]: storedBankPayload(validBank("reset-1", "重置题")),
      [BANK_SOURCE_KEY]: "imported",
      [STATE_KEY]: seedState({}, { history: [] })
    }
  });
  goData(env.document);
  clickButton(env.document, "清空全部数据");
  assert.equal(env.storage.getItem(BANK_KEY), null);
  assert.equal(env.storage.getItem(BANK_SOURCE_KEY), null);
  const state = JSON.parse(env.storage.getItem(STATE_KEY));
  assert.deepEqual(state.progress, {});
  assert.deepEqual(state.history, []);
  assert.equal(state.session, null);
});

test("oversized import file is rejected before reading and invalid saved bank cannot be switched", async () => {
  const env = loadApp();
  goData(env.document);
  await chooseFile(env.document, bankFile(validBank("too-big"), L.MAX_IMPORT_BYTES + 1));
  assert.match(ioStatus(env.document), /文件过大/);
  assert.equal(env.storage.getItem(BANK_KEY), null);

  const invalid = loadApp({ storage: { [BANK_KEY]: "{not-json" } });
  goData(invalid.document);
  const importedBtn = findButton(invalid.document, "切回已导入题库");
  const exportBtn = findButton(invalid.document, "导出已导入题库 JSON");
  assert.equal(importedBtn.disabled, true);
  assert.equal(exportBtn.disabled, true);
  assert.match(elements(invalid.document).map((node) => node.textContent).join("\n"), /导入题库无效/);
});
