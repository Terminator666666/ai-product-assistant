require('dotenv').config();
const path = require('path');
const express = require('express');
const { createHmac, randomUUID, timingSafeEqual } = require('node:crypto');
const { fetchAmazonProduct, buildManualProduct } = require('./amazonFetcher');
const { analyzeProductWithLlm } = require('./llmAnalyzer');
const { createTaskStore, RETENTION_DAYS, ACTIVE } = require('./taskStore');
const { createTaskManager, publicTask, taskError } = require('./taskManager');
const { exportTask, exportDraft } = require('./exporter');
const { auditScript: checkScript, resolveSpeechRate } = require('./contentQuality');

const cookieName = 'product_session';
const flag = value => /^(true|1)$/i.test(value || '');

function limit(value, fallback, min = 1) {
  const number = Number(value);
  return Number.isSafeInteger(number) && number >= min ? number : fallback;
}

function sessionMiddleware(secret, secure) {
  const sign = id => createHmac('sha256', secret).update(id).digest();
  return (req, res, next) => {
    const value = req.headers.cookie?.split(';').map(part => part.trim())
      .find(part => part.startsWith(cookieName + '='))?.slice(cookieName.length + 1);
    const match = /^([0-9a-f-]{36})\.([0-9a-f]{64})$/.exec(value || '');
    req.owner = match && timingSafeEqual(sign(match[1]), Buffer.from(match[2], 'hex')) ? match[1] : randomUUID();
    res.cookie(cookieName, req.owner + '.' + sign(req.owner).toString('hex'), {
      httpOnly: true, secure, sameSite: 'strict', maxAge: RETENTION_DAYS * 86400_000, path: '/'
    });
    next();
  };
}

function createApp(deps = {}) {
  const env = deps.env || process.env;
  const now = deps.now || Date.now;
  const dataDir = deps.dataDir ?? (Object.keys(deps).length || process.env.NODE_TEST_CONTEXT
    ? undefined : env.DATA_DIR || path.join(__dirname, '..', 'data'));
  const store = deps.store || createTaskStore({ db: deps.db, dataDir, now });
  const visionEnabled = flag(env.LLM_VISION_ENABLED);
  const speechCharactersPerSecond = resolveSpeechRate(env.SPEECH_CHARACTERS_PER_SECOND ?? '');
  const modelConfigured = Boolean(env.LLM_API_KEY?.trim());
  const limits = {
    concurrency: limit(env.TASK_CONCURRENCY, 2),
    queue: limit(env.TASK_QUEUE_LIMIT, 20),
    timeoutMs: limit(env.TASK_TIMEOUT_MS, 180_000),
    dailyModelCalls: limit(env.MODEL_DAILY_CALL_LIMIT, 100, 0),
    maxAttempts: Math.min(10, limit(env.TASK_MAX_ATTEMPTS, 5)),
    submissionsPerMinute: limit(env.TASK_RATE_LIMIT, 12),
    ...deps.limits
  };
  const auditScript = deps.auditScript || checkScript;
  const manager = createTaskManager({
    store, limits, now, visionEnabled, speechCharactersPerSecond,
    fetchProduct: deps.fetchAmazonProduct || fetchAmazonProduct,
    buildManualProduct: deps.buildManualProduct || buildManualProduct,
    analyzeProduct: deps.analyzeProductWithLlm || analyzeProductWithLlm,
    enrichProduct: deps.enrichProduct || ((...args) => require('./productEvidence').enrichProduct(...args)),
    auditScript
  });
  const app = express();
  app.disable('x-powered-by');
  const session = sessionMiddleware(
    deps.sessionSecret || env.SESSION_SECRET || store.sessionSecret(),
    flag(env.SESSION_COOKIE_SECURE)
  );
  const noStore = (req, res, next) => {
    res.set('Cache-Control', 'no-store');
    next();
  };
  app.use(express.json({ limit: '512kb' }));
  app.get(['/', '/index.html'], noStore, session);
  app.use(express.static(path.join(__dirname, '..', 'public')));

  app.get('/api/health', (req, res) => res.json({ ok: true }));
  app.get('/api/config', (req, res) => res.json({
    ok: true, modelConfigured, visionEnabled, retentionDays: RETENTION_DAYS,
    limits: { script: 150 }, speechCharactersPerSecond
  }));
  app.use(['/api/tasks', '/api/analyze'], noStore, session);

  const rates = new Map();
  const pruneRates = () => {
    for (const [key, slot] of rates) {
      if (slot.until <= now()) rates.delete(key);
    }
  };
  const rateCleanup = setInterval(pruneRates, 60_000);
  rateCleanup.unref();
  const throttle = (req, res, next) => {
    const at = now();
    const key = req.ip;
    let slot = rates.get(key);
    if (!slot || slot.until <= at) {
      if (rates.size >= 10_000) {
        pruneRates();
        if (rates.size >= 10_000) return next(taskError(429, 'RATE_LIMIT', '请求过多，请稍后重试。'));
      }
      slot = { until: at + 60_000, count: 0 };
      rates.set(key, slot);
    }
    if (slot.count >= limits.submissionsPerMinute) {
      res.set('Retry-After', String(Math.ceil((slot.until - at) / 1000)));
      return next(taskError(429, 'RATE_LIMIT', '请求过于频繁，请稍后再试。'));
    }
    slot.count++;
    next();
  };
  app.use('/api/tasks', (req, res, next) => {
    manager.purge();
    next();
  });

  app.post('/api/tasks', throttle, (req, res) => {
    const { task, reused } = manager.submit(req.owner, req.body);
    res.status(202).json({ ok: true, task: publicTask(task), reused });
  });
  app.get('/api/tasks', (req, res) => res.json({
    ok: true, ...manager.list(req.owner, req.query)
  }));
  app.get('/api/tasks/:id', (req, res) => res.json({
    ok: true, task: publicTask(manager.get(req.owner, req.params.id))
  }));
  app.get('/api/tasks/:id/events', (req, res) => {
    const task = manager.get(req.owner, req.params.id);
    res.set({
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-store, no-transform',
      'X-Accel-Buffering': 'no'
    });
    res.flushHeaders();
    const send = update => {
      if (update) res.write('event: task\ndata: ' + JSON.stringify(publicTask(update)) + '\n\n');
      if (!update || !ACTIVE.has(update.status)) res.end();
    };
    if (ACTIVE.has(task.status)) {
      const unsubscribe = manager.subscribe(task.id, send);
      const heartbeat = setInterval(() => res.write(': heartbeat\n\n'), 15_000);
      res.once('close', () => {
        clearInterval(heartbeat);
        unsubscribe();
      });
    }
    send(task);
  });
  app.post('/api/tasks/:id/retry', throttle, (req, res) => {
    res.status(202).json({ ok: true, task: publicTask(manager.retry(req.owner, req.params.id)) });
  });
  app.post('/api/tasks/:id/revisions', throttle, (req, res) => {
    const { task, revision } = manager.revise(req.owner, req.params.id, req.body);
    res.json({ ok: true, task: publicTask(task), revision });
  });
  app.post('/api/tasks/:id/draft-revisions', throttle, (req, res) => {
    const task = manager.reviseDraft(req.owner, req.params.id, req.body);
    res.json({ ok: true, task: publicTask(task) });
  });
  app.get('/api/tasks/:id/draft-export', (req, res) => {
    const exported = exportDraft(manager.get(req.owner, req.params.id));
    res.attachment(exported.filename).type(exported.type).send(exported.body);
  });
  app.get('/api/tasks/:id/export', (req, res) => {
    const exported = exportTask(manager.get(req.owner, req.params.id), req.query.format);
    res.attachment(exported.filename).type(exported.type).send(exported.body);
  });
  app.delete('/api/tasks/:id', throttle, (req, res) => {
    manager.remove(req.owner, req.params.id);
    res.json({ ok: true });
  });

  app.post('/api/analyze', throttle, async (req, res) => {
    try {
      manager.purge();
      const { task } = manager.submit(req.owner, req.body);
      const settled = await manager.wait(task);
      if (settled?.status !== 'completed') {
        throw taskError(400, settled?.error?.code, settled?.error?.message || '处理请求时发生错误。');
      }
      const { asin, canonicalUrl, rawProduct, result } = settled;
      res.json({ ok: true, asin, canonicalUrl, rawProduct, result });
    } catch (error) {
      res.status(error.status || 400).json({ ok: false, error: error.status ? error.message : '处理请求时发生错误。' });
    }
  });
  app.use('/api', (req, res, next) => next(taskError(404, 'NOT_FOUND', '找不到此接口。')));
  app.use((error, req, res, next) => {
    if (res.headersSent) return next(error);
    const parseFailure = error.type === 'entity.parse.failed' || error.type === 'entity.too.large';
    const status = parseFailure ? error.status : error.status || 500;
    const code = parseFailure ? 'INVALID_BODY' : error.status ? error.code : 'INTERNAL_ERROR';
    const message = parseFailure ? '请求内容无效或过大。' : error.status ? error.message : '处理请求时发生错误。';
    if (/^\/api\/analyze\/?$/i.test(req.path)) return res.status(status).json({ ok: false, error: message });
    res.status(status).json({ ok: false, error: { code, message } });
  });
  app.locals.close = () => {
    clearInterval(rateCleanup);
    manager.close();
  };

  return app;
}

if (require.main === module) {
  const port = Number(process.env.PORT) || 3000;
  const app = createApp();
  const server = app.listen(port, '0.0.0.0', () => {
    console.log(`Server listening on http://0.0.0.0:${port}`);
  });
  function shutdown() {
    app.locals.close();
    server.close();
  }
  process.once('SIGINT', shutdown);
  process.once('SIGTERM', shutdown);
}

module.exports = { createApp };
