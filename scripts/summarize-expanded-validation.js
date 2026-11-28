// Publish only explicitly selected validation fields; raw tasks/session data stay local.
const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const root = path.resolve(__dirname, '..');
const read = file => JSON.parse(fs.readFileSync(path.join(root, file), 'utf8'));
const manifestBytes = fs.readFileSync(path.join(root, 'docs/validation/expanded-links-manifest.json'));
const manifest = JSON.parse(manifestBytes);
const collectionFile = 'artifacts/expanded-collection-2026-11-27T12-02-59-825Z.json';
const workflowFile = 'artifacts/expanded-workflow-2026-11-27T12-02-59-823Z.json';
const collection = read(collectionFile), workflow = read(workflowFile);
const hash = createHash('sha256').update(manifestBytes).digest('hex');
for (const report of [collection, workflow]) {
  if (report.manifestSha256 !== hash || !report.finishedAt || report.runnerError) throw new Error('Incomplete or mismatched baseline');
}
const followupFiles = fs.readdirSync(path.join(root, 'artifacts')).filter(file => /^expanded-workflow-followup-.*\.json$/.test(file)).sort();
const followups = followupFiles.map(file => ({ file: 'artifacts/' + file, report: read('artifacts/' + file) }));
for (const { report } of followups) {
  if (!report.finishedAt || report.runnerError || report.manifestSha256 !== hash) throw new Error('Follow-up not finished');
}
const compactWorkflow = s => ({ id: s.id, url: s.url, title: s.task?.rawProduct?.title,
  ok: s.ok, status: s.status, code: s.code || null, runnerError: s.runnerError || null,
  elapsedMs: s.elapsedMs, calls: s.calls, checks: s.checks || null,
  exports: s.exports || [], isolationPassed: s.isolationPassed, draftPreserved: s.draftPreserved || false,
  script: s.task?.result?.videoScript || null, ruleVersion: s.task?.result?.qualityCheck?.ruleVersion || null,
  requests: (s.task?.diagnostics?.attempts || []).flatMap(a => a.requests || []).map(r => ({
    status: r.status, purpose: r.purpose, mode: r.mode, durationMs: r.durationMs,
    error: r.error ? { code: r.error.code, phase: r.error.phase, networkCode: r.error.networkCode,
      httpStatus: r.error.httpStatus, responseReceived: r.error.responseReceived } : null,
    validationCategory: r.validationCategory || null
  })) });
const summary = { scope: 'Local Windows real Amazon/model I/O; no manual material; initial cohort preserved',
  manifestSha256: hash,
  discovery: { sourcePages: manifest.sources.length, usable: manifest.sources.filter(s => s.status === 200).length,
    failures: manifest.sources.filter(s => s.status !== 200).map(s => ({ url: s.sourceUrl, httpStatus: s.status })) },
  collection: { file: collectionFile, summary: collection.summary,
    samples: manifest.samples.map(m => { const s = collection.samples.find(s => s.id === m.id); return {
      id: m.id, url: m.url, asin: m.asin, title: s.title || m.discovery.label || null,
      titleSource: s.title ? 'collected_page' : m.discovery.label ? 'discovery_anchor_only' : 'unknown',
      ok: s.ok, code: s.code || null, elapsedMs: s.elapsedMs, price: s.price || null,
      featureCount: s.featureCount ?? null, specCount: s.specCount ?? null, identity: s.identity?.status || null,
      attempts: (s.attempts || []).map(a => ({ channel: a.channel, ok: a.ok, code: a.code || null, durationMs: a.durationMs })) }; }) },
  workflow: { file: workflowFile, summary: workflow.summary, samples: workflow.samples.map(compactWorkflow),
    browser: { mobileFits: workflow.mobileFits, refreshRestored: workflow.refreshRestored, pageErrors: workflow.pageErrors } },
  followups: followups.map(({file, report}) => ({ file, summary: report.summary,
    samples: report.samples.map(compactWorkflow), browser: { mobileFits: report.mobileFits,
      refreshRestored: report.refreshRestored, pageErrors: report.pageErrors } })),
  targetedCollection: read('artifacts/expanded-postfix-collection.json'),
  dimensionReplay: { file: 'artifacts/expanded-dimension-replay.json',
    matchingDimensionsPass: read('artifacts/expanded-dimension-replay.json').matching.passed,
    swappedDimensionsPass: read('artifacts/expanded-dimension-replay.json').swapped.passed,
    originalDraftPass: read('artifacts/expanded-dimension-replay.json').originalDraft.passed }
};
fs.writeFileSync(path.join(root, 'docs/validation/expanded-links-summary.json'), JSON.stringify(summary, null, 2) + '\n');
const cell = s => String(s ?? '—').replace(/\|/g, '\\|').replace(/[\r\n]/g, ' ');
const seconds = ms => (ms / 1000).toFixed(1);
const completed = workflow.samples.filter(s => s.ok);
const times = completed.map(s => s.elapsedMs).sort((a,b) => a-b);
const priceMissing = collection.samples.filter(s => s.ok && s.price.startsWith('页面未提供')).length;
const lines = [
  '# 扩大真实链接测试与失败复盘', '',
  '日期：2026-11-27，Asia/Shanghai。环境：本地 Windows、Node.js 24.14.0、现有 Amazon 网络和已配置的真实模型服务。外部请求没有注入夹具，没有使用手动资料，没有为了通过而增加任务预算。', '',
  '## 首轮结果与统计边界', '',
  '- 新增目的链接 48 条：美国站 40 条、英国/德国/日本/加拿大各 2 条。采集首轮 **41/48**；美国 **39/40**，加拿大 **2/2**，英国、德国、日本各 **0/2**。',
  '- 从这批链接中预选的 12 条真实完整流程，首轮 **9/12**，实际模型请求 16 次。8 条一次模型请求通过，1 条经内容修复后通过；另 1 条内容失败、2 条模型连接失败。完整流程成绩包含采集、模型、内容规则、三个备选、分镜、导出与会话隔离。',
  `- 9 条成功主稿为 ${Math.min(...completed.map(s=>s.checks.length))}–${Math.max(...completed.map(s=>s.checks.length))} 字，均实际完成图片观察。成功任务端到端耗时 ${seconds(times[0])}–${seconds(times.at(-1))} 秒，中位数 ${seconds(times[Math.floor(times.length/2)])} 秒；只描述本次成功样本，不是 P95、SLA 或长期性能结论。`,
  '- 三条真实结果在浏览器打开，正文与接口完全一致；390px 手机无横向溢出，刷新恢复成功，未捕获页面错误为 0。9 个成功任务各验证 text/Markdown/JSON，另一个匿名会话读取 12 个任务均为 404。',
  `- 41 个可采集页面全部核对 ASIN 一致；其中 ${priceMissing} 个没有可确认价格，保持缺失/暂无货说明，不由模型补价。能采集资料不等于当前可购买，更不等于完整创作成功。`, '',
  '## 链接如何选取', '',
  '先请求 12 个固定来源页面，8 个 HTTP 200、4 个 HTTP 404。对每个可用来源，按 DOM 顺序取前五个带商品名的新 /dp/ 链接，排除此前两组共 60 个候选及早期六个完整生成商品；在测试目的页面前锁定 40 个美国链接，再加入 8 个跨站候选。完整流程按来源轮询预选 12 个，失败不换样。发现阶段的 4 个 404 单列，未混入 48 个目的链接分母。', '',
  '来源标签不等于真实品类：“宠物用品候选”实际来源为 Sharpie 记号笔，推荐得到打印纸；桌游页包含 Kindle。测试覆盖以采集到的真实商品名为准，包含厨房工具、阅读设备、护肤品、家具、键盘、玩具和办公耗材。推荐区有相关性与可访问性偏差；跨站候选仅复用已知美国 ASIN，未证实当地上架。不能称随机抽样，也不能将跨站失败断言为商品下架。', '',
  `锁定清单：[expanded-links-manifest.json](expanded-links-manifest.json)，SHA-256：\`${hash}\`。可分享的逐条结果：[expanded-links-summary.json](expanded-links-summary.json)。原始完整记录仍在本机 artifacts 中，包含任务资料，不默认打入源码包。`, '',
  '## 真实失败：能确认什么、修了什么', '',
  '| 事件 | 证据与原因 | 处理与剩余边界 |', '| --- | --- | --- |',
  '| Sorry! 桌游首轮采集失败 | HTTP 200，正确 ASIN，6 项功能和 40 项规格。旧规则把 Sorry 开头的商品名统统当成错误页；Markdown 也有同类判断。 | 共享精确错误页判定，保留资料不足与 ASIN 拦截。先复现失败再修复；定向真实采集成功 4.9 秒。首轮仍记 39/40。 |',
  '| 英国、德国共 4 条候选失败 | Node、Curl 明确观察到 Amazon 访问验证，Jina 请求失败。 | 返回 ROBOT_CHECK 并保留通道记录；定向英国复测仍被拦截，不冒充成功。需可用数据源或用户补充资料，后者不能计自动采集。 |',
  '| 日本 2 条候选失败 | Node/Jina fetch failed，Curl 约 18 秒后退出码 28。 | 只能确认当前访问超时/请求失败，不能证明商品不存在或确定 DNS/TLS 根因。 |',
  '| U-Taste 打蛋器内容失败 | 两次 HTTP 200。第一次分析的 11.85/3.07 英寸被校验拒绝；原始规格实际写作 11.85"L × 3.07"W。第二次开头未过启发式规则，草稿保留。 | 发现尺寸校验不能识别带引号轴标，新增精确解析，支持中文长宽核对；错轴/功率仍拒绝。原草稿仍未通过开头规则。不能把全部失败说成模型胡编。 |',
  '| OXO 甩干器、TruSkin 面霜连接失败 | 两个任务各两次请求均为 connect 阶段 UND_ERR_CONNECT_TIMEOUT、无 HTTP 响应。 | 预算内等待重试后停止，未返回伪完成。后续新任务均成功，但不能证明外部网络根因已解决。 |',
  '| Sorry! Markdown 导出测试误报 | 独立复测任务状态 completed，文字通过；测试用原始字符串匹配，却未处理正确的 Markdown 转义 Sorry\\!。 | 修正测试核验：提取口播节后仅解码规定的转义，再逐字比较；text/JSON 同样核对当前正文，不靠任意字段包含字符串。原误报保留。 |', '',
  '代码改动没有取消字数、客观参数、商品身份、分析结构、三个开头或分镜检查，没有截断正文、删除失败任务、无限重试、绕过限额，亦未将文字降级标为图片成功。数字规则更新为 2026-11-27.dimensions，旧稿需重新复检。', '',
  '## 48 条目的链接首轮采集明细', '',
  '| 编号 | 链接 | 实际商品名或发现页锚点 | 首轮 | 秒 |', '| --- | --- | --- | --- | --- |',
  ...summary.collection.samples.map(s => `| ${s.id} | [${s.asin}](${s.url}) | ${cell(s.title)}${s.titleSource==='discovery_anchor_only'?'（仅发现页名称）':''} | ${s.ok?'成功，ASIN一致':s.code} | ${seconds(s.elapsedMs)} |`), '',
  '## 12 条预选完整流程明细', '',
  '| 编号 | 商品 | 首轮结果 | 秒 | 模型请求 | 字数 | 图片 |', '| --- | --- | --- | --- | --- | --- | --- |',
  ...summary.workflow.samples.map(s=>`| ${s.id} | [${cell(s.title)}](${s.url}) | ${s.ok?'完整通过':s.code} | ${seconds(s.elapsedMs)} | ${s.calls} | ${s.checks?.length??'—'} | ${s.checks?.vision??'未完成'} |`), '',
  '## 独立后续复测（不改写首轮成绩）', '',
  '这些是新匿名会话中的新任务，重新走真实采集和模型；不是旧任务原地重试，也未复用旧会话权限。首次后续复测发生在尺寸规则修复加载前，因而不能归因于该修复。', '',
  ...summary.followups.flatMap((run,index)=>[
    `### 后续记录 ${index+1}`, '', `原始记录：\`${run.file}\`；模型请求 ${run.summary.modelCalls} 次。`, '',
    '| 编号 | 应用状态 | 全链核验 | 秒 | 图片 | 备注 |', '| --- | --- | --- | --- | --- | --- |',
    ...run.samples.map(s=>`| ${s.id} | ${s.status} | ${s.ok?'通过':'未通过'} | ${seconds(s.elapsedMs)} | ${s.checks?.vision??'未完成'} | ${cell(s.runnerError||s.code||'三个导出及会话隔离通过')} |`), '',
    `浏览器：手机布局 ${run.browser.mobileFits?'通过':'未确认'}，刷新恢复 ${run.browser.refreshRestored?'通过':'未确认'}，页面错误 ${run.browser.pageErrors?.length??'未知'}。`, ''
  ]),
  '最后一次 Sorry! 复测在最终尺寸规则下完成，三个导出均核验通过；主图读取仍超时，保持文字降级。模型首次连接超时后，在原有两次调用预算内重试成功，说明恢复路径可用，也说明外部网络仍会波动。', '',
  '尺寸修复另用首次真实采集资料离线回放：11.85 英寸长度及 3.07 英寸宽度通过，交换轴失败；原来那份普通开头草稿仍失败。这是规则回归，不计新模型成功。', '',
  '自动化回归：`npm test` 105 项通过、0 失败；`npm run test:e2e` 11 项通过、0 失败。新增覆盖商品名错误页边界、通道错误分类、明确轴标尺寸与错轴/功率反例，以及包含 Markdown 特殊符号的导出正文核验。自动化中的外部服务使用受控材料，与上述真实联网成绩分开统计。', '',
  '## 成功主稿供面试走查', '',
  '以下为首轮真实输出，未人工改写。展示内容不代表已有人工评审或投放效果。', '',
  ...summary.workflow.samples.filter(s=>s.ok).flatMap(s=>[`**${s.id} · ${s.checks.length} 字**`, '', s.script, '']),
  '## 如何复现', '',
  '在项目根目录、可用网络和真实模型配置下：', '',
  '```powershell',
  'node scripts/validate-expanded-links.js --phase=collection',
  '# 下一条会按正常额度消耗真实模型请求，先启动 npm start。',
  'node scripts/validate-expanded-links.js --phase=workflow --generate',
  '# 单独复测必须显式标为 followup，不能替换首轮清单。',
  'node scripts/validate-expanded-links.js --phase=workflow --generate --followup --sample-ids=new-14',
  'npm test', 'npm run test:e2e', '```', '',
  '发现脚本 discover-validation-links.js 不覆盖既有锁定清单；再次运行目的测试会生成新时间戳的原始记录。汇总脚本 summarize-expanded-validation.js 读取本次固定首轮与后续记录；源码包不包含原始记录，收件人可阅读汇总，也可自行复跑生成自己的记录。', '',
  '本轮按用户要求只验证本地。PDF 的公网网址与 GitHub 仍是原题提交要求，未完成项保持标注。两名人工内容评审、正式环境与持续可用率不在本次结果内。', ''
];
fs.writeFileSync(path.join(root, 'docs/validation/expanded-links-report.md'), lines.join('\n'));
console.log('Wrote sanitized summary and expanded-links-report.md');
