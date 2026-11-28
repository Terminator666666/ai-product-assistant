import { button, details, el, formatDate, items, metadata } from './dom.js';
import { statusLabels } from './history.js';

const stages = [
  ['queued', '排队'],
  ['fetching', '获取页面'],
  ['normalizing', '整理资料'],
  ['analyzing', '分析与创作'],
  ['checking', '检查结果'],
  ['completed', '完成']
];
export const isActive = task => ['queued', 'running'].includes(task.status);
const stageLabels = Object.fromEntries(stages);
const number = new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 3 });

function timing(milliseconds) {
  return Number.isFinite(milliseconds) ? `${number.format(milliseconds / 1000)} 秒` : '暂无记录';
}

function tokens(value) {
  return Number.isFinite(value) ? number.format(value) : '未知';
}

function requestDetails(request) {
  const purposes={generation:'首次生成',repair:'内容修复',transport_retry:'网络重试',text_fallback:'转文字分析'};
  const statuses={started:'请求中',passed:'验收通过',failed:'失败',interrupted:'中断'};
  const phases={connect:'连接',body:'正文读取',protocol:'接口解析',validation:'内容验收'};
  const categories={json:'JSON格式',empty:'正文为空',storyboard:'分镜',hooks:'备选开头',review:'评论引用',analysis:'产品分析',structure:'结果结构',script:'口播规则',unknown:'其他验收'};
  const failure=request.error;
  return el('li',{},
    el('p',{},`调用 ${request.number} · ${purposes[request.purpose]||'请求'} · ${request.mode==='image'?'图片与文字':'文字'} · ${statuses[request.status]||'未知'}`),
    el('p',{class:'muted'},`耗时 ${timing(request.durationMs)}${failure?` · ${failure.code}${failure.httpStatus?` · HTTP ${failure.httpStatus}`:''}${failure.networkCode?` · ${failure.networkCode}`:''} · ${phases[failure.phase]||'未知阶段'}`:''}`),
    request.retryDelayMs>0?el('p',{class:'muted'},`重试等待 ${timing(request.retryDelayMs)}`):null,
    request.validationCategory?el('p',{class:'muted'},`未通过项 · ${categories[request.validationCategory]||'内容验收'}`):null,
    request.executionOutcome==='unknown'?el('p',{class:'muted'},'供应商是否已执行或计费未知，请先核对后再重试。'):null,
    failure?.requestId?el('p',{class:'muted'},`供应商请求编号 · ${failure.requestId}`):null);
}

export function taskDetails(task) {
  const attempts = items(task.diagnostics?.attempts);
  const totals = task.diagnostics?.totalModelCalls;
  return details('任务详情',
    metadata([
      ['任务编号', task.id],
      ['尝试次数', attempts.length ? `${attempts.length}${task.diagnostics?.maxAttempts?` / ${task.diagnostics.maxAttempts}`:''}` : '暂无记录'],
      ['累计模型请求', Number.isFinite(totals) ? `${totals} 次` : '暂无记录'],
      ...(task.error?.code ? [['错误代码', task.error.code]] : [])
    ]),
    attempts.length ? el('ol', { class: 'entry-list task-attempts' }, ...attempts.slice().reverse().map(attempt => {
      const { usage } = attempt;
      const calls = attempt.modelCalls;
      const period = [formatDate(attempt.startedAt), formatDate(attempt.finishedAt)].filter(Boolean).join(' 至 ');
      const steps = items(attempt.stages);
      return el('li', {},
        el('strong', {}, `第 ${attempt.number} 次尝试 · ${statusLabels[attempt.status] || attempt.status}`),
        period ? el('p', { class: 'muted' }, period) : null,
        el('p', {}, Number.isFinite(calls) ? `模型请求 ${calls} 次` : '暂无模型请求记录'),
        el('p', {}, usage?.reportedCalls > 0
          ? `已报告用量（${usage.reportedCalls} / ${calls} 次请求）· 输入 ${tokens(usage.inputTokens)} token，输出 ${tokens(usage.outputTokens)} token`
          : 'Token 用量未报告。'),
        attempt.errorCode ? el('p', { class: 'muted' }, `错误代码 · ${attempt.errorCode}`) : null,
        steps.length ? metadata(steps.map(step => [stageLabels[step.stage] || step.stage, timing(step.durationMs)])) : null,
        items(attempt.requests).length?el('ul',{class:'entry-list'},...attempt.requests.map(requestDetails)):null);
    })) : el('p', { class: 'muted' }, '暂无运行诊断。'));
}

export function elapsed(task) {
  const start = new Date(task.createdAt).getTime();
  const end = isActive(task) ? Date.now() : new Date(task.updatedAt).getTime();
  if (!Number.isFinite(start) || !Number.isFinite(end)) return '';
  const seconds = Math.max(0, Math.floor((end - start) / 1000));
  return seconds >= 60 ? `已耗时 ${Math.floor(seconds / 60)} 分 ${seconds % 60} 秒` : `已耗时 ${seconds} 秒`;
}

export function taskView(task, { retry, supplement }, networkError) {
  const active = isActive(task);
  const stage = stages.findIndex(([id]) => id === (task.stage || task.status));
  const heading = statusLabels[task.status] || '商品分析';
  const taskError = task.error?.message;
  const section = el('section', { class: 'task-summary', 'aria-labelledby': 'task-title' },
    el('div', { class: 'section-head' },
      el('h2', { id: 'task-title', tabindex: '-1' }, heading),
      el('span', { class: 'muted', 'data-elapsed': '' }, elapsed(task))
    ),
    el('p', {}, taskError || task.message || '已提交商品分析任务。')
  );
  if (stage !== -1 && active) {
    section.append(el('ol', { class: 'stages', 'aria-label': '处理步骤' },
      ...stages.map(([, label], index) => el('li', {
        class: index < stage ? 'reached' : null,
        'aria-current': index === stage ? 'step' : null
      }, label))));
  }
  if (networkError) section.append(el('p', { role: 'status', class: 'message error' }, '暂时无法刷新进度，工作台会自动重试。'));
  if (!active) {
    const actionError = el('p', { class: 'message error', role: 'alert', hidden: '' });
    const retryButton = button('重试', () => retry(task, retryButton, actionError), { class: 'primary' });
    const atLimit=task.diagnostics?.maxAttempts && items(task.diagnostics.attempts).length>=task.diagnostics.maxAttempts;
    retryButton.disabled=Boolean(atLimit);
    const extra = button('补充资料', () => supplement(task));
    section.append(el('div', { class: 'actions' }, retryButton, extra));
    if (atLimit) section.append(el('p',{class:'muted'},'已达到此任务的尝试上限，已有资料和草稿仍保留。'));
    section.append(actionError, taskDetails(task));
  }
  return section;
}
