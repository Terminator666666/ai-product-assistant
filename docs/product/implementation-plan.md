# 商品洞察与口播工作台实施计划

已获用户批准，执行至功能改造、集成验证和交付文档完成。当前目录无 Git 工作树，直接在现有项目修改，不初始化仓库、不发布远程。

技术：Node >=22.13，Express，Node 内置 SQLite，浏览器原生 ES modules，模块化 CSS。保留现有模型配置，不输出密钥。内置 SQLite 在所用 Node 版本仍可能发出实验性提示，部署文档明确说明并固定 Node 24。

## 全局约束

- 主稿中文、非空、含标点与空格不超过 150 个 Unicode 字符。
- 价格、型号、客观规格取源数据；商家描述不视为独立实测。
- 来源缺失/冲突明确标记；无评论时不生成评论结论。
- 默认最多两次模型调用，单任务统一截止 180 秒。
- 匿名用户只读写自己的历史，保留 7 天；真实任务状态驱动进展。
- 图片能力未配置时显示未分析，不能假装看过图片。

## 数据合同（各模块共同遵守）

原始资料 RawProduct：现有 `asin,title,category,price,imageUrl,features:string[],specs:object`，新增：

```js
source = { type: 'amazon_html'|'amazon_markdown'|'manual', url, fetchedAt, channel, attempts: [] };
evidence = [{ id: 'F1', field, label, text, sourceType, sourceUrl, location }];
warnings = []; conflicts = [];
```

分析结果 Result 保留原字段，增加：

```js
productAnalysis = {
 targetUsers, useScenarios, painPoints, sellingPoints, positioning,
 prioritizedSellingPoints: [{feature,benefit,scenario,evidenceIds:[]}],
 objections: [{concern,response,evidenceIds:[]}], unsuitableFor: []
};
hooks = [{id,angle,spokenLine,visual,caption,reason,evidenceIds:[],script,storyboard:[]}];
storyboard = [{spokenLine,visual,caption,evidenceIds:[]}];
qualityCheck = {
 passed,lengthOk,hasHook,exaggerationFixed:[],unverifiedNumbers:[],
 hardChecks:[{id,label,passed,detail}], advisories:[]
};
vision = {status:'analyzed'|'disabled'|'unavailable',observations:[],reason};
reviewAnalysis = {status:'not_provided',detail};
usage = {model,calls,inputTokens,outputTokens};
```

任务 Task：`id,status,stage,message,createdAt,updatedAt,url,canonicalUrl,asin,preferences,rawProduct,result,error,versions:[]`。状态 `queued,running,needs_input,completed,failed,interrupted`。error 是 `{code,message}`。versions 条目含 `id,createdAt,script,qualityCheck`。

API：

```text
GET /api/config -> {ok,modelConfigured,visionEnabled,retentionDays:7,limits:{script:150}}
POST /api/tasks {url,manualText?,preferences?} -> 202 {ok,task,reused}
GET /api/tasks -> {ok,tasks}
GET /api/tasks/:id -> {ok,task}
GET /api/tasks/:id/events -> SSE task 事件；轮询接口始终可用
POST /api/tasks/:id/retry -> 202 {ok,task}
POST /api/tasks/:id/revisions {script,baseVersion?} -> {ok,task,revision}
GET /api/tasks/:id/export?format=markdown|json|text -> attachment
DELETE /api/tasks/:id -> {ok}
POST /api/analyze -> 保留同步兼容接口
GET /api/health -> {ok}，不公开密钥
```

## 任务一：采集与证据（主代理）

文件：`src/urlParser.js`, `src/amazonFetcher.js`, `src/productEvidence.js`，测试 `test/collection.test.js`。

- [ ] 写失败回归：零宽字符、HTTP200错误页继续备用、导航包邮价格不污染、手动来源标识。
- [ ] 运行 `node --test test/collection.test.js` 确认暴露旧缺陷。
- [ ] 实现有限请求、通道级校验、严格价格上下文、来源/证据/冲突、可注入采集通道。
- [ ] 运行相同测试，记录通过结果。

接口：`fetchAmazonProduct(url,asin,{signal,onStage,adapters}={})`, `parseAmazonHtml`, `parseJinaMarkdown`, `buildManualProduct`。`enrichProduct(product,{url,type,channel}={})` 补齐资料元数据。

## 任务二：事实核查与模型创作（主代理）

文件：`src/contentQuality.js`, `src/llmAnalyzer.js`，测试 `test/quality.test.js`, `test/analyzer.test.js`。

- [ ] 先验证 $150 不支持 50W、属性与单位、英文/空稿、无效结构、视觉内容和最多两次调用。
- [ ] 实现 `auditScript(script,product)` 返回 `{script,hook,qualityCheck}`，不通过同义词替换掩盖夸大描述。
- [ ] 实现严格 JSON 合同、同一证据约束下修复、价格与规格固定来源、不同角度开头及分镜。
- [ ] 接入可选实际多模态输入、有限安全图片下载及明确降级。
- [ ] 运行针对性测试，旧测试按已批准的新行为更新。

模型接口：`analyzeProductWithLlm(product,llmCaller?,{preferences,signal,onStage}={})`。llmCaller 接收 `(messages,{signal})`，可以返回字符串或 `{content,usage,model}`。

## 任务三：持久任务与 HTTP API（独立后端工作）

文件：`src/taskStore.js`, `src/taskManager.js`, `src/server.js`, `src/exporter.js`，测试 `test/tasks.test.js`。

- [ ] 先测试会话隔离、重启中断、重复任务复用、超时、删除运行中任务、版本与导出。
- [ ] SQLite 数据目录可配置，测试用内存；session HMAC cookie；无敏感配置返回。
- [ ] 真正阶段事件、有限并发/队列/日调用、重试复用已采集资料、任务截止信号传递。
- [ ] 内容编辑通过 contentQuality.auditScript 复检，保留版本与乐观并发冲突。
- [ ] API 严格遵守合同，兼容旧 `/api/analyze`；测试完整通过。

依赖主代理接口：`enrichProduct` 与 `auditScript`；agent 可先用依赖注入或现有实现测试非内容逻辑。

## 任务四：创作工作台（独立前端工作）

文件：`public/index.html`, `public/styles.css`, `public/js/*.js`。只修改 public；不碰后端和 package。

- [ ] ES modules 的输入、任务视图、资料、洞察、编辑器、历史分离。
- [ ] 采用正式应用的视觉：深墨色侧栏、浅暖背景、清晰的绿色主操作，中文层级，移动端抽屉；不使用外部字体或远程 UI 依赖。
- [ ] 链接一键开始，偏好与手动资料折叠；真正状态和可恢复轮询；历史找回/删除/重试。
- [ ] 来源证据可展开，图片分析状态、无评论状态清晰；结果三分区对应题目。
- [ ] 主稿编辑实时 Unicode 字数；未复检不能显示已通过；版本恢复、开头替换、导出。
- [ ] 使用安全 DOM 插入文本；键盘操作、焦点/错误/空状态完善；刷新恢复当前任务。

必须读上述数据合同。没有结果时显示使用说明，不填造假的业务数据。开头替换调用 revisions 保存 script，使用每个 hook 自带的完整 script，不直接拼接。

## 任务五：集成、审查与交付（主代理与独立评审）

- [ ] 全部 `npm test`，HTML/CSS/浏览器交互实测，修复跨模块问题。
- [ ] 加入 Dockerfile、.dockerignore、持久化 compose 和完整配置/运行/部署文档。
- [ ] 补充真实采集样本与受预算约束的模型样本，结果写入验证记录；分别记录目标与实测结果。
- [ ] 独立代码审查，修正重要问题并复验。
- [ ] 最终报告实际完成的功能、测试、启动地址，以及仍需用户提供的部署账户或远程仓库信息。

## 执行记录

2026-11-27：任务一至四已完成并集成；50项自动测试与4项可重复浏览器流程测试通过。真实6品类采集成功，首轮生成4/6，两项失败后复用资料重试成功；本地网页真实完整流程成功，见 docs/validation/verification.md。公开部署账户、GitHub远程、Docker daemon及完整发布盲测/人工验收条件尚未落实，不将其记为完成。
