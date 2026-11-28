const { createHash, randomUUID } = require('node:crypto');
const { parseAmazonUrl } = require('./urlParser');
const { ACTIVE } = require('./taskStore');
const {normalizeReviewImport,attachReviewEvidence}=require('./reviewEvidence');
const {safeCallRecord,closeOpenRequests}=require('./modelReliability');

const stageMessages = {
  fetching: '正在采集 Amazon 商品资料。',
  normalizing: '正在整理商品资料和证据。',
  analyzing: '正在分析商品并生成口播。',
  checking: '正在复核口播与商品证据。'
};
const MATERIAL_TTL_MS = 15 * 60_000;
const materialReuseWarning = '复用15分钟内已获取的商品资料；价格并非实时刷新';

function taskError(status, code, message) {
  return Object.assign(new Error(message), { status, code });
}
const notFound = () => taskError(404, 'TASK_NOT_FOUND', '找不到此任务。');
const emptyDiagnostics = () => ({ attempts: [], totalModelCalls: 0 });
const hasChinese = script => /[\p{Script=Han}]/u.test(script);

function normalizeDraft(candidate, timestamp) {
  if (typeof candidate?.script !== 'string') return null;
  const script = [...candidate.script.trim()].slice(0, 4000).join('');
  if (!hasChinese(script)) return null;
  const visualConflicts = (Array.isArray(candidate.visualConflicts) ? candidate.visualConflicts : [])
    .filter(conflict => typeof conflict?.detail === 'string' && Array.isArray(conflict.evidenceIds))
    .slice(0, 5)
    .map(({ detail, evidenceIds }) => ({
      detail: detail.slice(0, 500),
      evidenceIds: evidenceIds.filter(id => typeof id === 'string')
    }));
  return {
    script, qualityCheck: candidate.qualityCheck, issues: candidate.issues || [],
    visualConflicts, updatedAt: candidate.updatedAt || timestamp
  };
}

function withAbort(operation, signal) {
  signal.throwIfAborted();
  return new Promise((resolve, reject) => {
    const aborted = () => reject(signal.reason);
    signal.addEventListener('abort', aborted, { once: true });
    Promise.resolve().then(() => {
      signal.throwIfAborted();
      return operation();
    }).then(resolve, reject).finally(() => signal.removeEventListener('abort', aborted));
  });
}

function inputFrom(body = {}) {
  if (typeof body.url === 'string' && body.url.length > 4096) throw taskError(400, 'INVALID_URL', '商品链接过长。');
  let parsed;
  try {
    parsed = parseAmazonUrl(body.url);
  } catch (error) {
    throw taskError(400, 'INVALID_URL', error.message);
  }
  if (body.manualText != null && typeof body.manualText !== 'string') {
    throw taskError(400, 'INVALID_MATERIAL', '手动资料须为文本。');
  }
  const manualText = body.manualText?.trim() || '';
  if (manualText.length > 30_000) throw taskError(400, 'INVALID_MATERIAL', '手动资料不能超过 30000 个字符。');
  const supplied = body.preferences ?? {};
  if (typeof supplied !== 'object' || Array.isArray(supplied)) {
    throw taskError(400, 'INVALID_PREFERENCES', '创作偏好须以对象提交。');
  }
  const entries = Object.entries(supplied).sort(([a], [b]) => a.localeCompare(b));
  if (entries.length > 16 || entries.some(([key, value]) =>
    !/^[a-zA-Z][a-zA-Z0-9_]{0,31}$/.test(key) || typeof value !== 'string' || value.length > 500
  )) throw taskError(400, 'INVALID_PREFERENCES', '创作偏好字段或长度无效。');
  const preferences = Object.fromEntries(entries.map(([key, value]) => [key, value.trim()]));
  const reviewImport=normalizeReviewImport(body.reviews,parsed.asin,parsed.canonicalUrl);
  const fingerprint = createHash('sha256').update(JSON.stringify([
    parsed.canonicalUrl, manualText, preferences,reviewImport
  ])).digest('hex');
  const materialKey = manualText ? null : createHash('sha256')
    .update(parsed.canonicalUrl).digest('hex');
  return { ...parsed, url: body.url.trim(), manualText, preferences, fingerprint, materialKey,reviewImport };
}

function publicFailure(error, stage) {
  const messages = {
    TASK_TIMEOUT: '任务已到达时限，可以重试。',
    INSUFFICIENT_DATA: '未取得足够商品资料，请补充商品页文本。',
    PRODUCT_NOT_FOUND: '未找到可用商品页，请检查链接或补充商品页文本。',
    PRODUCT_IDENTITY_MISMATCH:'页面对应的商品编号与输入不一致，请核对型号或变体后重试。',
    ROBOT_CHECK: '商城页面要求验证，请补充商品页文本。',
    FETCH_FAILED: '采集商品资料失败，请重试或补充商品页文本。',
    MODEL_DISABLED: '服务尚未配置创作模型。',
    MODEL_NOT_CONFIGURED: '服务尚未配置创作模型。',
    MODEL_CONFIGURATION_INVALID: '创作模型地址配置无效，请联系服务维护者。',
    MODEL_UNAVAILABLE: '创作模型暂不可用，请稍后重试。',
    MODEL_TIMEOUT: '创作模型响应超时，请重试。',
    MODEL_HTTP_ERROR: '创作模型服务请求失败，请稍后重试。',
    MODEL_PROTOCOL_ERROR: '创作模型接口响应格式异常，请稍后重试。',
    MODEL_RESPONSE_TOO_LARGE: '创作模型响应过大，已停止读取，请联系服务维护者。',
    MODEL_EMPTY: '创作模型没有返回正文，请重试。',
    MODEL_DAILY_LIMIT: '今日创作模型调用额度已用完。',
    CONTENT_INVALID: '生成口播未通过质量复核，请重试。',
    INVALID_MODEL_RESULT: '模型没有返回可用的中文口播，请重试。'
  };
  const code = Object.hasOwn(messages, error?.code)
    ? error.code
    : ['fetching', 'normalizing'].includes(stage) ? 'FETCH_FAILED' : 'ANALYSIS_FAILED';
  return { code, message: messages[code] || '商品分析失败，请重试。' };
}

function createTaskManager({ store, limits, fetchProduct, buildManualProduct, enrichProduct,
  analyzeProduct, auditScript, visionEnabled, speechCharactersPerSecond, now = Date.now }) {
  const running = new Map();
  const subscriptions = new Map();
  let closed = false;
  let scheduled = false;

  function publish(id, task) {
    for (const notify of subscriptions.get(id) || []) notify(task);
  }
  function change(task, patch) {
    Object.assign(task, patch, { updatedAt: store.stamp() });
    if (store.save(task)) publish(task.id, task);
  }
  function purge() {
    for (const id of store.purge()) {
      running.get(id)?.abort(new Error('Task expired'));
      publish(id, null);
    }
  }
  store.interrupt();
  purge();
  const cleanup = setInterval(purge, 60 * 60 * 1000);
  cleanup.unref();

  function schedule() {
    if (closed || scheduled) return;
    scheduled = true;
    setImmediate(() => {
      scheduled = false;
      if (closed) return;
      while (running.size < limits.concurrency) {
        const next = store.next();
        if (!next) break;
        void run(next);
      }
    });
  }

  async function run(task) {
    const controller = new AbortController();
    const { signal } = controller;
    const timeout = taskError(408, 'TASK_TIMEOUT', '任务已到达时限。');
    const remaining = limits.timeoutMs - (now() - Date.parse(task.updatedAt));
    const deadlineAt = now() + remaining;
    const diagnostics = task.diagnostics ||= emptyDiagnostics();
    const attempt = {
      number: diagnostics.attempts.length + 1, startedAt: store.stamp(), finishedAt: null,
      status: 'running', stages: [], modelCalls: 0, requests: [],
      usage: { inputTokens: null, outputTokens: null, reportedCalls: 0 }, errorCode: null,
      collection: {mode:task.manualText?'manual':task.rawProduct?'reused':'automatic',status:task.rawProduct?'passed':'running'}
    };
    diagnostics.attempts.push(attempt);
    running.set(task.id, controller);
    const timer = setTimeout(() => controller.abort(timeout), Math.max(0, remaining));
    let stageStarted = now();
    const recordDuration = at => {
      const current = attempt.stages.at(-1);
      if (current) current.durationMs = Math.max(0, at - stageStarted);
    };
    const stage = (name, message) => {
      if (!signal.aborted && !attempt.finishedAt && Object.hasOwn(stageMessages, name)) {
        const at = now();
        recordDuration(at);
        if (attempt.stages.at(-1)?.stage !== name) {
          attempt.stages.push({ stage: name, durationMs: 0 });
          stageStarted = at;
        }
        change(task, { status: 'running', stage: name, message: message || stageMessages[name] });
      }
    };
    const finishAttempt = (status, errorCode = null) => {
      recordDuration(now());
      Object.assign(attempt, { finishedAt: store.stamp(), status, errorCode });
      closeOpenRequests(attempt, errorCode || 'MODEL_DIAGNOSTIC_INCOMPLETE', attempt.finishedAt);
    };
    try {
      if (remaining <= 0) throw timeout;
      if (!task.rawProduct) {
        stage(task.manualText ? 'normalizing' : 'fetching');
        const raw = task.manualText
          ? buildManualProduct(task.manualText, task.asin)
          : await withAbort(() => fetchProduct(task.canonicalUrl, task.asin, { signal, onStage: stage }), signal);
        if (typeof raw?.title !== 'string' || !raw.title.trim()) {
          throw taskError(422, 'INSUFFICIENT_DATA', '商品资料不足。');
        }
        stage('normalizing');
        change(task, { rawProduct: enrichProduct(raw, {
          url: task.canonicalUrl,
          type: task.manualText ? 'manual' : raw.source?.type || 'amazon_html',
          channel: raw.source?.channel
        }) });
        attempt.collection.status='passed';
      }
      // Cache contains product facts, not authority to reuse a previous task's
      // user-provided review sample. Always attach this submission's own input.
      change(task,{rawProduct:attachReviewEvidence(task.rawProduct,task.reviewImport||[])});
      stage('analyzing');
      const onModelCall = (metadata = {}) => {
        signal.throwIfAborted();
        if (attempt.modelCalls >= 2 || !store.consumeModelCall(limits.dailyModelCalls)) {
          throw taskError(429, 'MODEL_DAILY_LIMIT', '今日创作模型调用额度已用完。');
        }
        attempt.modelCalls++;
        diagnostics.totalModelCalls++;
        attempt.requests.push({number:attempt.modelCalls,status:'started',startedAt:store.stamp(),
          mode:metadata.mode==='image'?'image':'text',
          purpose:['repair','transport_retry','text_fallback'].includes(metadata.purpose)?metadata.purpose:'generation'});
        recordDuration(now());
        change(task, {});
      };
      const onCallEvent = event => {
        if (signal.aborted || attempt.finishedAt) return;
        const record = safeCallRecord(event);
        const current = record && attempt.requests.find(item => item.number === record.number);
        if (!current) return;
        Object.assign(current, record);
        recordDuration(now());
        change(task, {});
      };
      const onUsage = ({ inputTokens, outputTokens }) => {
        if (signal.aborted || attempt.finishedAt) return;
        const usage = attempt.usage;
        const reported = Object.entries({ inputTokens, outputTokens })
          .filter(([, value]) => Number.isFinite(value) && value >= 0);
        if (!reported.length) return;
        for (const [key, value] of reported) usage[key] = (usage[key] ?? 0) + value;
        usage.reportedCalls++;
        recordDuration(now());
        change(task, {});
      };
      const onDraft = candidate => {
        if (signal.aborted || attempt.finishedAt) return;
        const draft = normalizeDraft(candidate, store.stamp());
        if (!draft) return;
        recordDuration(now());
        change(task, { draft });
      };
      const generated = await withAbort(() => analyzeProduct(task.rawProduct, undefined, {
        preferences: task.preferences, signal, onStage: stage, onModelCall, onCallEvent, onUsage, onDraft,
        deadlineAt, now,
        visionEnabled, speechCharactersPerSecond
      }), signal);
      const analysisFields = ['targetUsers', 'useScenarios', 'painPoints', 'sellingPoints'];
      if (typeof generated?.videoScript !== 'string' || !generated.videoScript.trim() || !generated.productInfo ||
        !analysisFields.every(key => typeof generated.productAnalysis?.[key] === 'string' && generated.productAnalysis[key].trim())) {
        throw taskError(422, 'INVALID_MODEL_RESULT', '模型结果无效。');
      }
      stage('checking');
      const { script, hook, qualityCheck } = auditScript(generated.videoScript,
        { ...task.rawProduct, visualConflicts: generated.vision?.conflicts || [] }, { speechCharactersPerSecond });
      if (!qualityCheck.passed || !hasChinese(script) || [...script].length > 150) {
        throw taskError(422, 'CONTENT_INVALID', '生成口播未通过质量复核。');
      }
      const result = {
        ...generated, videoScript: script, videoScriptHook: hook,
        videoScriptLength: [...script].length, qualityCheck
      };
      if (script !== generated.videoScript) {
        result.storyboard = [];
        result.storyboardStatus = 'needs_update';
      }
      result.storyboard = result.storyboard || [];
      result.storyboardStatus ||= result.storyboard.length ? 'matched' : 'needs_update';
      const revision = {
        id: randomUUID(), createdAt: store.stamp(), script, qualityCheck,
        storyboard: result.storyboard, storyboardStatus: result.storyboardStatus
      };
      finishAttempt('completed');
      change(task, {
        status: 'completed', stage: 'completed', message: '分析和口播已完成。',
        result, draft: null, error: null, versions: [revision]
      });
    } catch (error) {
      if (closed || (signal.aborted && signal.reason !== timeout)) return;
      const failure = publicFailure(error, task.stage);
      if(attempt.collection.status==='running'){
        attempt.collection.status='failed';
        attempt.collection.errorCode=failure.code;
        attempt.collection.channels=(error.attempts||[]).slice(0,3).map(item=>({
          channel:['node','curl','jina'].includes(item.channel)?item.channel:'other',ok:item.ok===true,
          durationMs:Number.isFinite(item.durationMs)?Math.max(0,item.durationMs):null,
          code:['PRODUCT_IDENTITY_MISMATCH','PRODUCT_NOT_FOUND','ROBOT_CHECK','FETCH_FAILED'].includes(item.code)?item.code:null,
          httpStatus:/404/.test(item.reason||'')?404:Number(String(item.reason||'').match(/^HTTP (\d{3})$/)?.[1])||null
        }));
      }
      const status = ['INSUFFICIENT_DATA', 'PRODUCT_NOT_FOUND', 'PRODUCT_IDENTITY_MISMATCH', 'ROBOT_CHECK', 'FETCH_FAILED'].includes(failure.code)
        ? 'needs_input' : 'failed';
      const draft = normalizeDraft(error?.draft, store.stamp()) || task.draft;
      finishAttempt(status, failure.code);
      change(task, { status, stage: status, message: failure.message, error: failure, draft });
    } finally {
      clearTimeout(timer);
      running.delete(task.id);
      schedule();
    }
  }

  function ensureCapacity() {
    if (store.queueSize() >= limits.queue) throw taskError(429, 'QUEUE_FULL', '当前任务队列已满，请稍后重试。');
  }
  function get(owner, id) {
    const task = store.getOwned(owner, id);
    if (!task) throw notFound();
    return task;
  }
  function subscribe(id, notify) {
    const listeners = subscriptions.get(id) || new Set();
    subscriptions.set(id, listeners);
    listeners.add(notify);
    return () => {
      listeners.delete(notify);
      if (!listeners.size) subscriptions.delete(id);
    };
  }
  return {
    get,
    list(owner, query = {}) {
      const { limit = '50', cursor } = query;
      if (typeof limit !== 'string' || !/^\d{1,3}$/.test(limit) || Number(limit) < 1) {
        throw taskError(400, 'INVALID_PAGE_LIMIT', '历史记录页大小无效。');
      }
      const size = Math.min(100, Number(limit));
      let createdAt = '~';
      let id = '';
      if (cursor !== undefined) {
        const decoded = typeof cursor === 'string' && /^[A-Za-z0-9_-]{1,100}$/.test(cursor)
          ? Buffer.from(cursor, 'base64url').toString('utf8') : '';
        const match = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z)\/([0-9a-f-]{36})$/.exec(decoded);
        if (!match) throw taskError(400, 'INVALID_PAGE_CURSOR', '历史记录页游标无效。');
        [, createdAt, id] = match;
      }
      const rows = store.list(owner, createdAt, id, size + 1);
      const tasks = rows.slice(0, size);
      const last = tasks.at(-1);
      const nextCursor = rows.length > size
        ? Buffer.from(last.createdAt + '/' + last.id).toString('base64url') : null;
      return { tasks, nextCursor };
    },
    purge,
    submit(owner, body) {
      const { asin, canonicalUrl, url, manualText, preferences, fingerprint, materialKey,reviewImport } = inputFrom(body);
      const existing = store.matching(owner, fingerprint);
      if (existing) return { task: existing, reused: true };
      ensureCapacity();
      const createdAt = store.stamp();
      const cutoff = new Date(Date.parse(createdAt) - MATERIAL_TTL_MS).toISOString();
      const previousProduct = materialKey ? store.findRecentMaterial(owner, materialKey, cutoff, createdAt) : null;
      const rawProduct=previousProduct?attachReviewEvidence(previousProduct,reviewImport):null;
      if (rawProduct) rawProduct.warnings = [...new Set([...(rawProduct.warnings || []), materialReuseWarning])];
      const task = {
        id: randomUUID(), status: 'queued', stage: 'queued', message: '任务已进入队列。',
        createdAt, updatedAt: createdAt, url, canonicalUrl, asin, manualText, preferences, materialKey,reviewImport,
        rawProduct, result: null, draft: null, error: null, versions: [],
        diagnostics: {...emptyDiagnostics(),maxAttempts:limits.maxAttempts||5}
      };
      store.insert(task, owner, fingerprint);
      schedule();
      return { task, reused: false };
    },
    retry(owner, id) {
      const task = get(owner, id);
      if (!['failed', 'interrupted', 'needs_input'].includes(task.status)) {
        throw taskError(409, 'TASK_STATE_CONFLICT', '此任务当前无法重试。');
      }
      if ((task.diagnostics?.attempts?.length || 0) >= (limits.maxAttempts || 5)) {
        throw taskError(409, 'TASK_RETRY_LIMIT', '此任务已达到尝试上限，请核对故障原因；已有资料和草稿仍可查看。');
      }
      ensureCapacity();
      change(task, { status: 'queued', stage: 'queued', message: '任务已重新进入队列。', error: null });
      schedule();
      return task;
    },
    revise(owner, id, body = {}) {
      const task = get(owner, id);
      if (task.status !== 'completed') throw taskError(409, 'TASK_STATE_CONFLICT', '任务完成后才能保存版本。');
      if (body.baseVersion != null && body.baseVersion !== task.versions.at(-1)?.id) {
        throw taskError(409, 'VERSION_CONFLICT', '已有更新版本，请刷新后再保存。');
      }
      if (typeof body.script !== 'string' || !body.script.trim() || [...body.script].length > 150) {
        throw taskError(400, 'INVALID_SCRIPT', '口播必须为非空文本，最多 150 个字符。');
      }
      const { script, hook, qualityCheck } = auditScript(body.script.trim(),
        { ...task.rawProduct, visualConflicts: task.result.vision?.conflicts || [] }, { speechCharactersPerSecond });
      if (!script || [...script].length > 150 || !hasChinese(script)) {
        throw taskError(422, 'INVALID_SCRIPT', '请提交非空中文口播，最多 150 个字符。');
      }
      const prior = task.result;
      const changed = script !== prior.videoScript;
      const result = {
        ...prior, videoScript: script, videoScriptHook: hook,
        videoScriptLength: [...script].length, qualityCheck
      };
      if (changed) {
        const stored = task.versions.findLast(version =>
          version.script === script && Array.isArray(version.storyboard));
        const matchingHook = prior.hooks?.find(candidate => candidate.script === script && candidate.storyboard?.length);
        result.storyboard = stored?.storyboard || matchingHook?.storyboard || [];
        result.storyboardStatus = stored?.storyboardStatus || (result.storyboard.length ? 'matched' : 'needs_update');
      }
      const versions = task.versions.map((version, index) =>
        index === task.versions.length - 1 && !Array.isArray(version.storyboard)
          ? { ...version, storyboard: prior.storyboard || [],
            storyboardStatus: prior.storyboardStatus || (prior.storyboard?.length ? 'matched' : 'needs_update') }
          : version);
      const revision = {
        id: randomUUID(), createdAt: store.stamp(), script, qualityCheck,
        storyboard: result.storyboard || [],
        storyboardStatus: result.storyboardStatus || (result.storyboard?.length ? 'matched' : 'needs_update')
      };
      change(task, { result, versions: [...versions, revision] });
      return { task, revision };
    },
    reviseDraft(owner, id, body) {
      const task = get(owner, id);
      if (!['failed', 'interrupted'].includes(task.status) || !task.draft) {
        throw taskError(409, 'TASK_STATE_CONFLICT', '此任务当前没有可修改的草稿。');
      }
      const input = typeof body?.script === 'string' ? body.script : '';
      if (!hasChinese(input) || [...input].length > 150) {
        throw taskError(400, 'INVALID_SCRIPT', '请提交非空中文口播，最多 150 个字符。');
      }
      const { script, qualityCheck } = auditScript(input.trim(),
        { ...task.rawProduct, visualConflicts: task.draft.visualConflicts || [] }, { speechCharactersPerSecond });
      if (!hasChinese(script) || [...script].length > 150) {
        throw taskError(422, 'INVALID_SCRIPT', '请提交非空中文口播，最多 150 个字符。');
      }
      const issues = (qualityCheck.hardChecks || []).filter(check => !check.passed)
        .map(check => [check.label, check.detail].filter(Boolean).join(' · '));
      change(task, { draft: { ...task.draft, script, qualityCheck, issues, updatedAt: store.stamp() } });
      return task;
    },
    remove(owner, id) {
      if (!store.remove(owner, id)) throw notFound();
      running.get(id)?.abort(new Error('Task deleted'));
      publish(id, null);
    },
    subscribe,
    wait(task) {
      const current = store.get(task.id);
      if (!current || !ACTIVE.has(current.status)) return Promise.resolve(current);
      return new Promise(resolve => {
        const unsubscribe = subscribe(task.id, update => {
          if (!update || !ACTIVE.has(update.status)) {
            unsubscribe();
            resolve(update);
          }
        });
      });
    },
    close() {
      if (closed) return;
      closed = true;
      clearInterval(cleanup);
      for (const controller of running.values()) controller.abort(new Error('Service stopped'));
      for (const id of subscriptions.keys()) publish(id, null);
      store.close();
    }
  };
}

function publicTask(task) {
  const { manualText, materialKey, diagnostics = emptyDiagnostics(), draft = null, ...visible } = task;
  return { ...visible, diagnostics, draft };
}

module.exports = { createTaskManager, publicTask, taskError };
