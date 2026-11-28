const { taskError } = require('./taskManager');

const escape = value => String(value ?? '').replace(/[&<>]/g, character =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[character]
).replace(/[\\`*_{}\[\]#|!]/g, '\\$&').replace(/\r?\n/g, ' ');
const field = (label, value) => value ? '- ' + label + ' · ' + escape(value) : null;

function qualityLines(quality) {
  return [
    field('检查规则',quality.ruleVersion||'旧版记录；请在工作台复检当前稿'),
    ...(quality.hardChecks ?? []).map(check => field(check.passed ? '通过' : '待处理',
      [check.label, check.detail].filter(Boolean).join(' · '))),
    ...(quality.unverifiedNumbers ?? []).map(item => field('待核实数字', item)),
    ...(quality.flaggedExaggerations ?? []).map(item => field('待处理表述', item)),
    ...(quality.advisories ?? []).map(item => field('建议', item))
  ];
}

function exportTask(task, format = 'markdown') {
  if (task.status !== 'completed') throw taskError(409, 'TASK_STATE_CONFLICT', '任务完成后才能导出。');
  const { result, rawProduct, asin } = task;
  const version = task.versions.at(-1);
  const source = rawProduct.source;
  const base = `script-${asin}-${version.id}`;
  if (format === 'json') {
    return {
      filename: base + '.json', type: 'application/json',
      body: JSON.stringify({ asin, canonicalUrl: task.canonicalUrl, source, version, rawProduct, result }, null, 2)
    };
  }
  if (format === 'text') {
    return { filename: base + '.txt', type: 'text/plain', body: version.script + '\n' };
  }
  if (format !== 'markdown') {
    throw taskError(400, 'INVALID_EXPORT_FORMAT', '导出格式须为 markdown、json 或 text。');
  }
  const info = result.productInfo ?? {};
  const analysis = result.productAnalysis ?? {};
  const quality = version.qualityCheck ?? {};
  const storyboard = result.storyboard || [];
  const selected=(result.hooks||[]).find(hook=>hook.script===version.script);
  const lines = [
    '## 中文口播', '', escape(version.script), '',
    '## 当前表达角度', '',
    ...(selected?[
      field('当前角度',selected.angle),field('选择理由',selected.reason),
      field('角度依据',(selected.evidenceIds||[]).join('、')),
      '这是选稿建议，实际效果还需要试读和发布验证。'
    ]:['这份稿件没有对应的角度说明，请结合正文重新判断。']), '',
    '## 版本与来源', '',
    field('版本', version.id),
    field('保存时间', version.createdAt),
    field('来源类型', source?.type || '未记录'),
    field('来源通道', source?.channel),
    field('商品链接', source?.url || task.canonicalUrl),
    field('采集时间', source?.fetchedAt || '未记录'), '',
    '## 商品资料', '',
    field('名称', info.name || rawProduct.title),
    field('分类', info.category || rawProduct.category),
    field('价格', info.price || rawProduct.price),
    ...(info.coreFeatures ?? rawProduct.features ?? []).map(feature => field('特点', feature)),
    ...(info.specifications ?? Object.entries(rawProduct.specs ?? {}).map(([key, value]) => key + ' ' + value))
      .map(specification => field('规格', specification)), '',
    '## 商品分析', '',
    field('目标用户', analysis.targetUsers),
    field('使用场景', analysis.useScenarios),
    field('用户痛点', analysis.painPoints),
    field('卖点', analysis.sellingPoints),
    field('定位', analysis.positioning),
    ...(analysis.prioritizedSellingPoints ?? []).map(item => field('优先卖点',
      [item.feature, item.benefit, item.scenario, ...(item.evidenceIds ?? [])].filter(Boolean).join(' · '))),
    ...(analysis.objections ?? []).map(item => field('购买疑问',
      [item.concern, item.response, ...(item.evidenceIds ?? [])].filter(Boolean).join(' · '))),
    ...(analysis.unsuitableFor ?? []).map(item => field('不适用人群', item)), '',
    '## 来源证据', '',
    ...(rawProduct.evidence ?? []).map(item => field(item.id,
      [item.label, item.text, item.location, item.sourceUrl].filter(Boolean).join(' · '))),
    ...(rawProduct.warnings ?? []).map(item => field('来源提示', item)),
    ...(rawProduct.conflicts ?? []).map(item => field('来源冲突', typeof item === 'string' ? item : JSON.stringify(item))), '',
    '## 图片与评论', '',
    field('图片理解状态', result.vision?.status || '未启用'),
    ...(result.vision?.observations || []).map(item=>field('图片观察',item.observation)),
    ...(result.vision?.conflicts || []).map(item=>field('图文差异待确认',item.detail)),
    field('图片说明',result.vision?.reason),
    field('评论说明',result.reviewAnalysis?.detail), '',
    ...(result.reviewAnalysis?.status==='analyzed'?[
      field('导入评论样本',`${result.reviewAnalysis.sampleSize}条；有评分${result.reviewAnalysis.ratedCount}条；有日期${result.reviewAnalysis.datedCount}条`),
      field('样本平均评分',result.reviewAnalysis.averageRating==null?'未提供':String(result.reviewAnalysis.averageRating)),
      field('已提供日期范围',result.reviewAnalysis.dateRange?`${result.reviewAnalysis.dateRange.from} 至 ${result.reviewAnalysis.dateRange.to}`:'未提供'),
      ...(result.reviewAnalysis.themes||[]).flatMap(theme=>[
        field('样本主题',`${theme.label} · ${theme.type} · 当前样本${theme.count}条`),
        ...theme.quotes.map(quote=>field('导入原文',[quote.reviewId,quote.text,quote.sourceUrl].filter(Boolean).join(' · ')))
      ]),''] : []),
    '## 质量复核', '',
    field('结果', quality.passed ? '已通过' : '请查看质量复核结果'),
    ...qualityLines(quality), '',
    '## 分镜', '',
    ...(storyboard.length
      ? storyboard.map(segment => field('镜头',
        [segment.spokenLine, segment.visual, segment.caption, ...(segment.evidenceIds ?? [])].filter(Boolean).join(' · ')))
      : ['当前口播版本暂无对应分镜。'])
  ];
  return { filename: base + '.md', type: 'text/markdown', body: lines.filter(line => line !== null).join('\n') + '\n' };
}

function exportDraft(task) {
  const { draft, rawProduct } = task;
  if (!['failed', 'interrupted'].includes(task.status) || !draft) {
    throw taskError(409, 'TASK_STATE_CONFLICT', '此任务当前没有可导出的草稿。');
  }
  const source = rawProduct?.source;
  const quality = draft.qualityCheck || {};
  const lines = [
    '# 未完成创作验收的草稿', '', escape(draft.script), '',
    '## 来源', '',
    field('保存时间', draft.updatedAt),
    field('名称', rawProduct?.title),
    field('来源类型', source?.type || '未记录'),
    field('来源通道', source?.channel),
    field('商品链接', source?.url || task.canonicalUrl),
    field('采集时间', source?.fetchedAt || '未记录'), '',
    '## 未完成原因', '',
    field('任务状态', task.error?.message),
    ...(draft.issues || []).map(issue => field('待处理', issue)), '',
    '## 当前规则检查', '',
    field('结果', quality.passed ? '仅文字规则通过，完整分析尚未完成' : '请查看规则检查结果'),
    ...qualityLines(quality)
  ];
  return {
    filename: `draft-${task.asin}-${task.id}.md`, type: 'text/markdown',
    body: lines.filter(line => line !== null).join('\n') + '\n'
  };
}

module.exports = { exportTask, exportDraft };
