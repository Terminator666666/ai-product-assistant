# 已批准方案的第二轮补齐

用户于2026-11-27要求继续原方案。本轮不改变产品定位，补齐原设计4.2、7.1、8.3、9节未完成的行为。

## 交付一：失败草稿可恢复（主代理分析器、后端代理、前端代理）

- 分析器仍最多两次请求，修复请求包含上次模型内容，不只有错误提示。
- 两次失败时，如果曾取得可识别的非空中文主稿，错误增加 `draft={script,qualityCheck,issues,updatedAt}`。最多保留4000字符，不保存原始完整模型响应；草稿未通过完整结果验收，不成为 `result`。
- manager 保留 `error.draft` 为 `task.draft`，failed状态不变；后续网络错误不丢失前次草稿。retry保留旧草稿直至成功时清除。
- POST `/api/tasks/:id/draft-revisions` `{script}` 保存≤150字中文草稿和本地规则复检，返回 `{ok,task}`，不调用模型、不标记completed。
- GET `/api/tasks/:id/draft-export` 导出Markdown，明确“未完成创作验收的草稿”，包含来源、未完成原因、当前规则检查；主结果export仍拒绝failed。
- 前端失败区域下提供“待修改草稿”、字数、具体问题、编辑保存、复制草稿、导出草稿。规则通过仍注明“仅文字规则通过，完整分析尚未完成”。

## 交付二：任务诊断、用量和配置（后端代理、前端代理）

- `task.diagnostics={attempts:[{number,startedAt,finishedAt,status,stages:[{stage,durationMs}],modelCalls,usage:{inputTokens,outputTokens,reportedCalls},errorCode}],totalModelCalls}`。
- 由实际阶段推进计算时长，重复同stage消息不重置计时；每次retry新增attempt，不覆盖前次。
- 模型分析器 `options.onUsage({model,inputTokens,outputTokens})` 每收到可计量响应回调；未报告的token为未知，不冒充零费用。失败也保留已知用量。
- 前端“任务详情”展示本次阶段时长、尝试次数、累计真实请求次数、已报告token量；完成页也可查看。无费率不展示金额。
- `SPEECH_CHARACTERS_PER_SECOND` 范围2..8默认4；/api/config增加speechCharactersPerSecond。qualityCheck加入估算语速，开头/整稿粗略时长和对应说明。
- 身份隔离适用于全部新接口；变更限流仍生效；错误与用量不含密钥或原始供应商响应。

## 交付三：泛化验收与人工评审材料（独立验证代理）

- 预先锁定30个不同商品候选，至少6品类，不消耗模型额度；以当前采集器执行，原样保留无效/404/拦截失败并单列，不能事后只筛成功。
- 本地测试明确区别最终部署地区盲测。报告首次成功率、可确认标题/功能覆盖、失败通道原因和采集耗时样本，不误称P95长期性能。
- 根据六份已有真实输出生成静态人工评审表，给两名评审的空白判断栏及原稿/来源。不能填写虚假人评，不建立新的对外服务。

## 测试与文件归属

- 主代理：`src/llmAnalyzer.js`,`src/contentQuality.js`,`test/analyzer.test.js`,`test/quality.test.js`，有限真实模型验证、最终集成审查。
- 后端代理：`src/taskManager.js`,`taskStore.js`,`server.js`,`exporter.js`及`test/tasks.test.js`；诊断、草稿API、额度持久化。
- 前端代理：`public/**`；草稿恢复、诊断、语速说明。新浏览器测试由主代理整合`e2e/**`。
- 验证代理：`scripts/benchmark-collection.js`,`docs/validation/collection-*`,`docs/validation/human-review*`，最多并发2；不调用付费模型。
- 先新增针对性失败测试，再实现；通过后运行全套和浏览器流程。实际测试结果与未落实的公网、人评条件分别记录。

## 执行结果

本轮三项交付均已实现。最终61项单元/API回归、5项可重复浏览器流程通过；三项独立审查P2修复并复验。真实削皮器任务以119字、一次模型请求完成，诊断已持久化。两组本地预登记采集分别18/30、30/30，六份真实稿件的人工评审表已备齐但无人评结论。Docker验证另行记录；公网部署账户与GitHub远程仍未配置。
