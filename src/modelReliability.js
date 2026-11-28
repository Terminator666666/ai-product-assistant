const { setTimeout: pause } = require('node:timers/promises');

const networkCodes = new Set(['ECONNRESET', 'ECONNREFUSED', 'ETIMEDOUT', 'EAI_AGAIN', 'ENOTFOUND',
  'UND_ERR_CONNECT_TIMEOUT', 'UND_ERR_HEADERS_TIMEOUT', 'UND_ERR_BODY_TIMEOUT', 'UND_ERR_SOCKET',
  'CERT_HAS_EXPIRED', 'DEPTH_ZERO_SELF_SIGNED_CERT', 'UNABLE_TO_VERIFY_LEAF_SIGNATURE']);
const permanentNetwork = new Set(['ENOTFOUND', 'CERT_HAS_EXPIRED', 'DEPTH_ZERO_SELF_SIGNED_CERT', 'UNABLE_TO_VERIFY_LEAF_SIGNATURE']);
const identifier = value => typeof value === 'string' && /^[A-Za-z0-9._:-]{1,128}$/.test(value) ? value : null;

function validateModelUrl(url) {
  let parsed;
  try { parsed = new URL(url); } catch { /* Return a safe configuration error below. */ }
  if (!parsed || !['http:', 'https:'].includes(parsed.protocol) || parsed.username || parsed.password || parsed.hash || parsed.search) {
    throw Object.assign(new Error('模型服务地址配置无效，请使用不含凭据、查询参数或片段的HTTP/HTTPS根地址。'), { code: 'MODEL_CONFIGURATION_INVALID' });
  }
  return parsed.href;
}

function networkCode(error) {
  for (let current = error, depth = 0; current && depth < 4; current = current.cause, depth++) {
    if (networkCodes.has(current.code)) return current.code;
  }
  return null;
}

function safeFailure(error) {
  const code = typeof error?.code === 'string' && /^(?:MODEL|TASK|CONTENT|INVALID)_[A-Z_]{1,50}$/.test(error.code)
    ? error.code : 'CONTENT_INVALID';
  const source = error?.transport || {};
  return { code,
    httpStatus: Number.isInteger(source.httpStatus ?? error?.status) ? (source.httpStatus ?? error.status) : null,
    phase: ['connect', 'body', 'protocol', 'validation'].includes(source.phase) ? source.phase : 'validation',
    responseReceived: source.responseReceived === true,
    networkCode: networkCodes.has(source.networkCode) ? source.networkCode : networkCode(error),
    requestId: identifier(source.requestId) };
}

function abortable(operation, signal) {
  signal?.throwIfAborted();
  if (!signal) return Promise.resolve().then(operation);
  return new Promise((resolve, reject) => {
    const abort = () => reject(signal.reason);
    signal.addEventListener('abort', abort, { once: true });
    Promise.resolve().then(() => { signal.throwIfAborted(); return operation(); })
      .then(resolve, reject).finally(() => signal.removeEventListener('abort', abort));
  });
}

async function readResponse(response, signal, maxBytes) {
  if (!response.body) return '';
  const reader = response.body.getReader();
  const chunks = [];
  const decoder = new TextDecoder();
  let bytes = 0, complete = false;
  try {
    for (;;) {
      const { done, value } = await abortable(() => reader.read(), signal);
      if (done) { complete = true; break; }
      bytes += value.byteLength;
      if (bytes > maxBytes) throw Object.assign(new Error('模型响应超过大小限制。'), { code: 'MODEL_RESPONSE_TOO_LARGE' });
      chunks.push(decoder.decode(value, { stream: true }));
    }
    return chunks.join('') + decoder.decode();
  } finally {
    if (!complete) void reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}

async function requestCompletion(url, messages, model, options = {}) {
  url=validateModelUrl(url);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), options.timeoutMs ?? 120000);
  const signal = options.signal ? AbortSignal.any([options.signal, controller.signal]) : controller.signal;
  const transport = { phase: 'connect', responseReceived: false, httpStatus: null, requestId: null };
  try {
    const response = await abortable(() => fetch(url, {
      method: 'POST', signal, redirect: 'error',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${process.env.LLM_API_KEY}` },
      body: JSON.stringify({ model, messages, temperature: 0.4 })
    }), signal);
    Object.assign(transport, { responseReceived: true, httpStatus: response.status, phase: 'body',
      requestId: identifier(response.headers?.get('x-request-id') || response.headers?.get('request-id')) });
    if (!response.ok) {
      void response.body?.cancel().catch(() => {});
      const retry = response.headers?.get('retry-after');
      if (retry) {
        const delay = /^\d+(?:\.\d+)?$/.test(retry) ? Number(retry) * 1000 : Date.parse(retry) - Date.now();
        if (Number.isFinite(delay)) transport.retryAfterMs = Math.max(0, delay);
      }
      throw Object.assign(new Error(`模型服务请求失败（HTTP ${response.status}）。`), { code: 'MODEL_HTTP_ERROR', status: response.status });
    }
    const text = await readResponse(response, signal, options.maxBytes ?? 2 * 1024 * 1024);
    transport.phase = 'protocol';
    let data;
    try { data = JSON.parse(text); } catch { throw Object.assign(new Error('模型接口返回的响应不是有效JSON。'), { code: 'MODEL_PROTOCOL_ERROR' }); }
    return { content: data?.choices?.[0]?.message?.content, model, usage: data?.usage || {}, transport };
  } catch (error) {
    if (options.signal?.aborted) {
      throw Object.assign(new Error('任务已取消或到达时限。'), {
        code: typeof options.signal.reason?.code==='string'?options.signal.reason.code:
          options.signal.reason?.name==='TimeoutError'?'TASK_TIMEOUT':'TASK_ABORTED', transport
      });
    }
    transport.networkCode = networkCode(error);
    const timedOut = controller.signal.aborted;
    const code = timedOut ? 'MODEL_TIMEOUT' : error.code?.startsWith('MODEL_') ? error.code : 'MODEL_UNAVAILABLE';
    throw Object.assign(new Error(timedOut ? '模型响应超时。' : code === 'MODEL_UNAVAILABLE' ? '模型服务连接或正文读取失败。' : error.message), {
      code, transport, ...(error.status && { status: error.status })
    });
  } finally { clearTimeout(timer); }
}

function retryDecision(error, { remainingMs = Infinity, random = Math.random } = {}) {
  const code = error?.code;
  if (['TASK_ABORTED', 'TASK_TIMEOUT', 'MODEL_NOT_CONFIGURED', 'MODEL_CONFIGURATION_INVALID', 'MODEL_DAILY_LIMIT', 'MODEL_RESPONSE_TOO_LARGE'].includes(code)) return { action: 'stop', delayMs: 0 };
  const transport = ['MODEL_UNAVAILABLE', 'MODEL_TIMEOUT', 'MODEL_PROTOCOL_ERROR', 'MODEL_HTTP_ERROR'].includes(code);
  if (!transport) return { action: 'repair', delayMs: 0 };
  if (permanentNetwork.has(error.transport?.networkCode) ||
      (code === 'MODEL_HTTP_ERROR' && ![408, 429, 500, 502, 503, 504].includes(error.status))) return { action: 'stop', delayMs: 0 };
  const delayMs = Math.max(1000 + Math.floor(random() * 500), error.transport?.retryAfterMs || 0);
  // Leave time for an actual request; never cut the server's cooldown short.
  if (delayMs > 30000 || delayMs + 1000 >= remainingMs) return { action: 'stop', delayMs: 0 };
  return { action: 'retry', delayMs };
}

const waitForRetry = (delayMs, signal) => pause(delayMs, undefined, { signal });

function safeCallRecord(event) {
  if (!event || !Number.isInteger(event.number) || event.number < 1 || event.number > 2) return null;
  const record = { number: event.number };
  for (const [key, allowed] of Object.entries({
    status: ['started', 'passed', 'failed', 'interrupted'], mode: ['text', 'image'],
    purpose: ['generation', 'repair', 'transport_retry', 'text_fallback'],
    nextAction: ['none', 'stop', 'repair', 'retry', 'text_fallback']
  })) if (allowed.includes(event[key])) record[key] = event[key];
  for (const key of ['startedAt', 'finishedAt']) {
    if (typeof event[key] === 'string' && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(event[key]) && Number.isFinite(Date.parse(event[key]))) record[key] = event[key];
  }
  for (const key of ['durationMs', 'retryDelayMs']) {
    if (Number.isFinite(event[key]) && event[key] >= 0) record[key] = Math.min(86400000, event[key]);
  }
  if (event.error) record.error = safeFailure({ code: event.error.code, transport: event.error });
  if (event.transport) {
    record.transport = safeFailure({ transport: event.transport });
    delete record.transport.code;
  }
  if (Array.isArray(event.validationIssues)) record.validationIssues = event.validationIssues
    .filter(id => typeof id === 'string' && /^[a-z_]{1,40}$/.test(id)).slice(0,12);
  if (['json','empty','storyboard','hooks','review','analysis','structure','script','unknown'].includes(event.validationCategory)) record.validationCategory=event.validationCategory;
  return record;
}

function closeOpenRequests(attempt, code, finishedAt, status = 'failed') {
  for (const request of attempt?.requests || []) {
    if (request.status !== 'started') continue;
    Object.assign(request, { status, finishedAt, nextAction: 'stop',
      durationMs: status==='interrupted'?null:Math.max(0, Date.parse(finishedAt) - Date.parse(request.startedAt)),
      error: { code }, executionOutcome: 'unknown' });
  }
}
module.exports = { requestCompletion, retryDecision, safeFailure, abortable, waitForRetry, safeCallRecord, closeOpenRequests, validateModelUrl };
