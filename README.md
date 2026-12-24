# 闽考练习室·通用版

面向福建省考风格的纯静态本地练习页：每日自适应、六模块专项、单多选判分、解析与考场策略、错题本间隔重练、统计与本地导入导出。无依赖、无构建、无账号、无网络请求。

> 内置题库为原创模拟题，用于功能演示与练习，**不是官方真题，也不代表真实考试内容**。使用前请自行确认来源与授权。

## 文件

- `index.html`：页面结构与导航
- `styles.css`：响应式样式，适配手机与桌面
- `app.js`：界面交互、本地状态、导入导出、重置
- `logic.js`：纯逻辑（判分、选题、间隔重练、校验、统计）
- `questions.js`：内置 42 道原创模拟题
- `sample-bank.example.json`：题库导入格式示例
- `test/logic.test.js`：Node 标准库测试

## 本地运行 / 打开

直接双击打开 `index.html` 即可；也可以在项目目录运行任意静态服务，例如：

```bash
python -m http.server 8000
# 然后访问 http://localhost:8000
```

所有资源均为相对路径，部署到 GitHub Pages 子路径（如 `https://<user>.github.io/<repo>/`）无需修改代码。

## GitHub Pages 步骤

1. 将本目录作为仓库推送到 GitHub（不要提交私钥、账号信息或真实题库）。
2. 仓库 Settings → Pages → Source 选择部署分支与目录（根目录 `/` 或 `/docs`）。
3. 等待部署完成后访问生成的 Pages 地址。
4. 用户数据仅在各自浏览器 `localStorage` 中，命名空间为 `minkaoPublicEdition.*`。

## 功能说明

- 每日一练：按昨日完成度与正确率在 10–25 题间调整，并优先覆盖六个模块、回避近期做过的题。
- 专项练习：政治理论、常识、言语理解、数量关系、判断推理、资料分析，每组最多 10 题，题库不足时少选。
- 判分：单选/多选精确匹配；提交后展示正确答案、解析与「考场识别 / 最快下手 / 何时跳题」。
- 错题本：答错自动入本；按 1/2/4/7/15 天安排重练，重练连续答对 3 次后移出。
- 统计：累计作答、正确率、连续打卡、模块正确率、最近记录。
- 数据：可导入校验后的题库 JSON、导出/导入个人学习数据 JSON；清空数据需二次确认。

## 隐私与数据来源

- 不发起网络请求，不使用分析、广告、字体或外部资源。
- 进度、错题、历史、会话与导入题库只保存在当前浏览器 `localStorage`，键名前缀 `minkaoPublicEdition.`。
- 清除浏览器站点数据会丢失本地进度；请定期用「导出学习数据」备份。
- 导入题库会替换当前题库（含内置示例），不与示例题库合并；导入前会做格式、数量、ID 唯一性与答案合法性校验。

## 导入 schema

题库文件必须是 JSON 对象，格式如下（见 `sample-bank.example.json`）：

```json
{
  "format": "minkao-public-bank-v1",
  "version": 1,
  "questions": [
    {
      "id": "唯一ID",
      "subject": "politics|common|language|quantity|judgment|data",
      "type": "single|multiple",
      "stem": "题干",
      "passage": "可选材料/表格，纯文本",
      "options": ["选项A", "选项B"],
      "answer": [0],
      "explanation": "解析",
      "tactics": { "identify": "考场识别", "fast": "最快下手", "skip": "何时跳题" },
      "provenance": "来源说明"
    }
  ]
}
```

限制：题量 1–1000；选项 2–8 个；`single` 恰好 1 个答案，`multiple` 至少 2 个；ID 仅允许字母数字 `_-`、不重复，且不能使用 `__proto__`/`constructor`/`prototype`；文件不超过 2MB。所有字符串按纯文本渲染，不执行 HTML/脚本。

个人学习数据导出格式为：

```json
{
  "format": "minkao-public-progress-v1",
  "exportedAt": "ISO时间",
  "progress": {},
  "history": []
}
```

导入个人数据会覆盖当前浏览器中的学习记录，导入前会二次确认并做字段清洗。

## 测试

需要 Node.js（建议 18+）：

```bash
node --test test/logic.test.js
```

测试覆盖判分、每日题量边界、重复 ID 拦截、跨天/离线日期保留、导入校验与恶意字符串、示例题答案合法性。

## 限制

- 仅 42 道原创模拟题，不能替代系统刷题；可导入自有题库扩展。
- 间隔重练与统计基于本机记录，不同步多设备。
- 浏览器差异可能影响 `localStorage` 容量与文件下载体验。
- 除用户明确授权范围外，本项目不附带额外开源许可；公开分发或再授权请自行确认权利。
