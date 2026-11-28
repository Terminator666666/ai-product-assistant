const { test } = require('node:test');
const assert = require('node:assert/strict');
const { DatabaseSync } = require('node:sqlite');
const { createApp } = require('../src/server');

const url = 'https://www.amazon.com/dp/B09B8V1LZ3';
const script = '桌面总是放不下东西？看看这款支架。';
const initial = {
  productInfo: { name: '支架' },
  productAnalysis: {
    targetUsers: '居家办公用户', useScenarios: '桌面整理', painPoints: '缺少摆放空间',
    sellingPoints: '可折叠支架', positioning: '桌面整理工具',
    prioritizedSellingPoints: [{ feature: '折叠支架', benefit: '方便收起', scenario: '整理桌面', evidenceIds: ['F1'] }]
  },
  videoScript: script,
  videoScriptHook: '桌面总是放不下东西？',
  storyboard: [{ spokenLine: script }],
  qualityCheck: { passed: true },
  usage: { calls: 1 }
};

test('imported review bodies survive failures and cache reuse never leaks another task sample',async t=>{
 const seen=[];let fetches=0;
 const {client}=await fixture(t,{
  fetchAmazonProduct:async(_,asin)=>{fetches++;return {asin,title:'支架',features:['折叠支架'],specs:{}};},
  analyzeProductWithLlm:async p=>{seen.push(p.reviews);return initial;}
 });
 const owner=client();
 const asin='B09B8V1LZ3';
 const reviews={asin,items:[{text:'合成测试材料：桌面收纳更方便了。',rating:4}]};
 const created=await owner('/api/tasks','POST',{url,reviews});
 const first=await until(owner,created.body.task.id,'completed');
 assert.equal(first.rawProduct.reviews.length,1);
 assert.equal(first.reviewImport.length,1);
 const next=await owner('/api/tasks','POST',{url});
 const second=await until(owner,next.body.task.id,'completed');
 assert.equal(second.rawProduct.reviews.length,0);
 assert.equal(second.rawProduct.evidence.some(e=>e.sourceType==='user_review_import'),false);
 assert.equal(fetches,1);assert.equal(seen[0].length,1);assert.equal(seen[1].length,0);
 const bad=await owner('/api/tasks','POST',{url,reviews:{...reviews,asin:'B0CXT9RSGQ'}});
 assert.equal(bad.response.status,400);assert.equal(fetches,1);
});

async function fixture(t, overrides = {}) {
  const app = createApp({
    fetchAmazonProduct: async (_, asin) => ({
      asin, title: '支架', features: ['折叠支架'], specs: {}
    }),
    analyzeProductWithLlm: async () => initial,
    auditScript: (value) => ({
      script: value, hook: value.split('？')[0] + '？', qualityCheck: {
        passed: true, hardChecks: [{ label: '中文检查', detail: '符合长度要求', passed: true }],
        advisories: ['复核画面']
      }
    }),
    ...overrides
  });
  const server = await new Promise(resolve => {
    const instance = app.listen(0, '127.0.0.1', () => resolve(instance));
  });
  t.after(async () => {
    app.locals.close?.();
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
  });
  const origin = 'http://127.0.0.1:' + server.address().port;
  function client(initialCookie, onHeaders) {
    let cookie = initialCookie;
    return async (path, method = 'GET', payload) => {
      const headers = cookie ? { Cookie: cookie } : {};
      if (payload) headers['Content-Type'] = 'application/json';
      const response = await fetch(origin + path, {
        method, headers, body: payload && JSON.stringify(payload)
      });
      const setCookie = response.headers.get('set-cookie');
      if (setCookie) cookie = setCookie.split(';')[0];
      onHeaders?.(response);
      const body = response.headers.get('content-type')?.includes('json')
        ? await response.json() : await response.text();
      return { response, body, cookie };
    };
  }
  return { client, app };
}

async function until(client, id, status) {
  for (let attempts = 0; attempts < 100; attempts++) {
    const { body } = await client('/api/tasks/' + id);
    if (body.task?.status === status) return body.task;
    await new Promise(resolve => setTimeout(resolve, 10));
  }
  assert.fail('Task did not reach ' + status);
}

test('signed sessions isolate task listing, reading and deletion', async t => {
  const { client } = await fixture(t);
  const owner = client();
  const created = await owner('/api/tasks', 'POST', { url });
  assert.equal(created.response.status, 202);
  assert.match(created.response.headers.get('set-cookie'), /HttpOnly/);
  const outsider = client(created.cookie + 'invalid');
  assert.deepEqual((await outsider('/api/tasks')).body.tasks, []);
  const path = '/api/tasks/' + created.body.task.id;
  assert.equal((await outsider(path)).response.status, 404);
  assert.equal((await outsider(path, 'DELETE')).response.status, 404);
  assert.equal((await owner(path)).response.status, 200);
});

test('the document establishes the same session used by concurrent API requests', async t => {
  const { client } = await fixture(t, { env: { LLM_API_KEY: 'private-test-key' } });
  assert.equal((await client()('/styles.css')).response.headers.has('set-cookie'), false);
  for (const documentPath of ['/', '/index.html']) {
    const homepage = await client()(documentPath);
    assert.equal(homepage.response.status, 200);
    assert.match(homepage.response.headers.get('set-cookie') || '', /HttpOnly/);
    assert.equal(homepage.response.headers.get('cache-control'), 'no-store');
    assert.ok(!homepage.body.includes('private-test-key'));
    const [history, created] = await Promise.all([
      client(homepage.cookie)('/api/tasks'),
      client(homepage.cookie)('/api/tasks', 'POST', { url })
    ]);
    assert.equal(history.cookie, homepage.cookie);
    assert.equal(created.cookie, homepage.cookie);
    const ownHistory = await client(homepage.cookie)('/api/tasks');
    assert.ok(ownHistory.body.tasks.some(task => task.id === created.body.task.id));
  }
});

test('same active submission is reused and deletion aborts work', async t => {
  let signal;
  const { client } = await fixture(t, {
    fetchAmazonProduct: (_, __, options) => {
      signal = options.signal;
      return new Promise(() => {});
    }
  });
  const owner = client();
  const { body } = await owner('/api/tasks', 'POST', { url });
  assert.ok(body.task);
  const { id } = body.task;
  await until(owner, id, 'running');
  const repeated = await owner('/api/tasks', 'POST', { url });
  assert.equal(repeated.body.reused, true);
  assert.equal(repeated.body.task.id, id);
  assert.equal((await owner('/api/tasks/' + id, 'DELETE')).response.status, 200);
  assert.equal(signal.aborted, true);
  assert.deepEqual((await owner('/api/tasks')).body.tasks, []);
});

test('the shared deadline stops a hung analyzer and retry reuses captured material', async t => {
  let fetchSignal;
  let analysisSignal;
  let fetchCalls = 0;
  let analysisCalls = 0;
  const { client } = await fixture(t, {
    limits: { timeoutMs: 40 },
    fetchAmazonProduct: async (_, asin, { signal }) => {
      fetchSignal = signal;
      fetchCalls++;
      return { asin, title: '支架', features: [], specs: {} };
    },
    analyzeProductWithLlm: async (_, __, { signal, onModelCall, onUsage, onDraft }) => {
      analysisSignal = signal;
      if (++analysisCalls !== 1) return initial;
      await onModelCall();
      onUsage({ model: 'test-model', inputTokens: 8, outputTokens: 5 });
      onDraft?.({ script, qualityCheck: { passed: false }, issues: ['需要修复'] });
      return new Promise(() => {});
    }
  });
  const owner = client();
  const { body } = await owner('/api/tasks', 'POST', { url });
  assert.ok(body.task);
  const { id } = body.task;
  const failed = await until(owner, id, 'failed');
  assert.equal(failed.error.code, 'TASK_TIMEOUT');
  assert.equal(failed.draft?.script, script);
  assert.deepEqual(failed.diagnostics.attempts[0].usage, { inputTokens: 8, outputTokens: 5, reportedCalls: 1 });
  assert.equal(failed.diagnostics.totalModelCalls, 1);
  assert.equal(fetchSignal, analysisSignal);
  assert.equal(analysisSignal.aborted, true);
  assert.equal((await owner('/api/tasks/' + id + '/retry', 'POST')).response.status, 202);
  await until(owner, id, 'completed');
  assert.equal(fetchCalls, 1);
});

test('restart interrupts unsettled rows and preserves ownership', async t => {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  const instance = await fixture(t, {
    db,
    analyzeProductWithLlm: (_, __, { onDraft }) => {
      onDraft({ script, qualityCheck: { passed: false }, issues: ['需要修复'] });
      return new Promise(() => {});
    }
  });
  const owner = instance.client();
  const { body, cookie } = await owner('/api/tasks', 'POST', { url });
  assert.ok(body.task);
  const running = await until(owner, body.task.id, 'running');
  assert.equal(running.draft.script, script);
  instance.app.locals.close();
  const restarted = await fixture(t, { db });
  const task = await until(restarted.client(cookie), body.task.id, 'interrupted');
  assert.equal(task.error.code, 'TASK_INTERRUPTED');
  assert.equal(task.diagnostics.attempts[0].errorCode, 'TASK_INTERRUPTED');
  assert.equal(task.diagnostics.attempts[0].status, 'interrupted');
  assert.ok(task.diagnostics.attempts[0].finishedAt);
  const path = '/api/tasks/' + task.id;
  assert.equal((await restarted.client()(path + '/draft-export')).response.status, 404);
  assert.equal((await restarted.client()(path + '/draft-revisions', 'POST', { script })).response.status, 404);
  const original = restarted.client(cookie);
  const editedScript = '想整理桌面？试试这款支架。';
  const edited = await original(path + '/draft-revisions', 'POST', { script: editedScript });
  assert.equal(edited.response.status, 200);
  assert.equal(edited.body.task.status, 'interrupted');
  assert.equal(edited.body.task.draft.qualityCheck.passed, true);
  const exported = await original(path + '/draft-export');
  assert.equal(exported.response.status, 200);
  assert.ok(exported.body.includes(editedScript));
  assert.ok(exported.body.includes(task.error.message));
});

test('revisions retain history and stale writes conflict, with version and source in exports', async t => {
  const { client } = await fixture(t);
  const owner = client();
  const { body } = await owner('/api/tasks', 'POST', { url });
  assert.ok(body.task);
  const { id } = body.task;
  const task = await until(owner, id, 'completed');
  const baseVersion = task.versions.at(-1).id;
  const editedScript = '想腾出桌面空间？来看看这款支架。';
  const path = '/api/tasks/' + id;
  const edited = await owner(path + '/revisions', 'POST', { script: editedScript, baseVersion });
  assert.equal(edited.response.status, 200);
  assert.equal(edited.body.task.result.videoScript, editedScript);
  assert.equal(edited.body.task.result.videoScriptLength, [...editedScript].length);
  assert.equal(edited.body.task.versions.length, 2);
  assert.ok(!edited.body.task.result.storyboard.some(segment => segment.spokenLine === script));
  const stale = await owner(path + '/revisions', 'POST', { script, baseVersion });
  assert.equal(stale.response.status, 409);
  for (const format of ['json', 'markdown', 'text']) {
    const { response, body: exported } = await owner(path + '/export?format=' + format);
    assert.match(response.headers.get('content-disposition'), /^attachment/);
    const output = typeof exported === 'string' ? exported : JSON.stringify(exported);
    if (format === 'text') {
      assert.equal(output, editedScript + '\n');
      continue;
    }
    assert.ok(output.includes(editedScript));
    assert.ok(output.includes(edited.body.revision.id));
    assert.ok(output.includes(url));
    if (format === 'markdown') {
      for (const value of ['桌面整理工具', '可折叠支架', '方便收起', 'F1', '中文检查', '符合长度要求', '复核画面']) {
        assert.ok(output.includes(value), value);
      }
    }
  }
  const restored = await owner(path + '/revisions', 'POST', { script, baseVersion: edited.body.revision.id });
  assert.deepEqual(restored.body.task.result.storyboard, initial.storyboard);
  assert.equal(restored.body.task.result.storyboardStatus, 'matched');
});

test('history pages return summaries with stable cursors for equal timestamps', async t => {
  const now = Date.now();
  const { client } = await fixture(t, { now: () => now });
  const owner = client();
  const { body } = await owner('/api/tasks', 'POST', { url });
  await until(owner, body.task.id, 'completed');
  const next = await owner('/api/tasks', 'POST', { url });
  await until(owner, next.body.task.id, 'completed');
  const page = (await owner('/api/tasks?limit=1')).body;
  assert.equal(page.tasks.length, 1);
  assert.deepEqual(page.tasks[0].rawProduct, { title: '支架' });
  assert.equal(Object.hasOwn(page.tasks[0], 'result'), false);
  assert.equal(Object.hasOwn(page.tasks[0], 'versions'), false);
  assert.ok(page.nextCursor);
  const last = (await owner('/api/tasks?limit=1&cursor=' + page.nextCursor)).body;
  assert.equal(last.tasks.length, 1);
  assert.notEqual(last.tasks[0].id, page.tasks[0].id);
  assert.equal(last.nextCursor, null);
});

test('generated results cannot forge source-dependent quality checks', async t => {
  const { auditScript } = require('../src/contentQuality');
  const { client } = await fixture(t, {
    auditScript,
    analyzeProductWithLlm: async () => ({ ...initial, videoScript: '桌面总是乱？看看这款50W支架。' })
  });
  const owner = client();
  const { body } = await owner('/api/tasks', 'POST', { url });
  const failed = await until(owner, body.task.id, 'failed');
  assert.equal(failed.error.code, 'CONTENT_INVALID');
  assert.equal(failed.rawProduct.title, '支架');
  assert.equal(failed.result, null);
});

test('generated results require substantive product analysis fields', async t => {
  const { client } = await fixture(t, {
    analyzeProductWithLlm: async () => ({ ...initial, productAnalysis: {} })
  });
  const owner = client();
  const { body } = await owner('/api/tasks', 'POST', { url });
  const failed = await until(owner, body.task.id, 'failed');
  assert.equal(failed.error.code, 'INVALID_MODEL_RESULT');
});

test('SSE receives progress emitted after the connection opens', async t => {
  let resolveFetch;
  const { client } = await fixture(t, {
    fetchAmazonProduct: () => new Promise(resolve => { resolveFetch = resolve; })
  });
  const owner = client();
  const { body, cookie } = await owner('/api/tasks', 'POST', { url });
  const { id } = body.task;
  await until(owner, id, 'running');
  const listener = client(cookie, () => resolveFetch({ title: '支架' }));
  const events = listener('/api/tasks/' + id + '/events');
  const { response, body: stream } = await events;
  assert.match(response.headers.get('content-type'), /^text\/event-stream/);
  const statuses = stream.split('\n').filter(line => line.startsWith('data: ')).map(line => JSON.parse(line.slice(6)));
  assert.equal(statuses[0].stage, 'fetching');
  assert.ok(statuses.some(task => task.stage === 'analyzing'));
  assert.equal(statuses.at(-1).status, 'completed');
});

test('history expires seven days after submission', async t => {
  let currentTime = Date.now();
  const { client } = await fixture(t, { now: () => currentTime });
  const owner = client();
  const { body } = await owner('/api/tasks', 'POST', { url });
  const { id } = body.task;
  await until(owner, id, 'completed');
  currentTime += 7 * 86400_000;
  assert.deepEqual((await owner('/api/tasks')).body.tasks, []);
  assert.equal((await owner('/api/tasks/' + id)).response.status, 404);
});

test('fresh automatic material is reused within its owner and variant scope', async t => {
  let now = Date.now();
  let fetches = 0;
  let analyses = 0;
  const { client } = await fixture(t, {
    now: () => now,
    fetchAmazonProduct: async () => {
      fetches++;
      return { title: '支架', source: { type: 'amazon_html', url, fetchedAt: new Date(now).toISOString() } };
    },
    analyzeProductWithLlm: async () => {
      analyses++;
      return initial;
    }
  });
  const owner = client();
  async function run(request, entry, extras = {}) {
    const { body } = await request('/api/tasks', 'POST', { url: entry, ...extras });
    return until(request, body.task.id, 'completed');
  }
  const first = await run(owner, url);
  const fresh = await run(owner, url, { preferences: { audience: '家庭用户' } });
  assert.equal(fetches, 1);
  assert.equal(analyses, 2);
  assert.equal(fresh.rawProduct.source.fetchedAt, first.rawProduct.source.fetchedAt);
  assert.match(fresh.rawProduct.warnings.join(' '), /复用15分钟/);
  assert.equal(Object.hasOwn(fresh, 'materialKey'), false);
  await run(client(), url);
  await run(owner, url + '?th=2');
  const manual = await run(owner, url, { manualText: '手动资料支架\n可折叠' });
  assert.equal(manual.rawProduct.source.type, 'manual');
  assert.equal(fetches, 3);
  now += 15 * 60_000 + 1;
  const refreshed = await run(owner, url);
  assert.equal(fetches, 4);
  assert.notEqual(refreshed.rawProduct.source.fetchedAt, first.rawProduct.source.fetchedAt);
});

test('failed model calls consume daily quota before any retry can make a request', async t => {
  let modelCalls = 0;
  const { client } = await fixture(t, {
    limits: { dailyModelCalls: 1 },
    analyzeProductWithLlm: async (_, __, { onModelCall }) => {
      await onModelCall();
      modelCalls++;
      throw new Error('model transport failed');
    }
  });
  const owner = client();
  const { body } = await owner('/api/tasks', 'POST', { url });
  const { id } = body.task;
  await until(owner, id, 'failed');
  await owner('/api/tasks/' + id + '/retry', 'POST');
  const retry = await until(owner, id, 'failed');
  assert.equal(retry.error.code, 'MODEL_DAILY_LIMIT');
  assert.equal(modelCalls, 1);
});

test('legacy analyze rejects empty model data and config never echoes credentials', async t => {
  const { client } = await fixture(t, {
    env: { LLM_API_KEY: 'secret-key', LLM_VISION_ENABLED: 'true', SPEECH_CHARACTERS_PER_SECOND: '6' },
    analyzeProductWithLlm: async () => ({})
  });
  const owner = client();
  const config = await owner('/api/config');
  assert.deepEqual(config.body, { ok: true, modelConfigured: true, visionEnabled: true, retentionDays: 7, limits: { script: 150 }, speechCharactersPerSecond: 6 });
  const legacy = await owner('/api/analyze', 'POST', { url });
  assert.equal(legacy.response.status, 400);
  assert.equal(legacy.body.ok, false);
  assert.equal(typeof legacy.body.error, 'string');
});

test('legacy analyze clears expired queue rows before admitting work', async t => {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  const { client } = await fixture(t, { db, limits: { queue: 1 } });
  const time = new Date(Date.now() - 8 * 86400_000).toISOString();
  db.prepare('INSERT INTO tasks VALUES (?, ?, ?, ?, ?, ?, ?)').run(
    'expired', 'owner', 'fingerprint', 'queued', time, time, '{}'
  );
  const response = await client()('/api/analyze', 'POST', { url });
  assert.equal(response.response.status, 200);
  assert.equal(response.body.result.videoScript, script);
  assert.equal(db.prepare('SELECT id FROM tasks WHERE id = ?').get('expired'), undefined);
});

test('queue bounds reject new jobs without blocking duplicate submissions', async t => {
  const { client } = await fixture(t, {
    limits: { concurrency: 1, queue: 1 },
    fetchAmazonProduct: () => new Promise(() => {})
  });
  const owner = client();
  const first = await owner('/api/tasks', 'POST', { url });
  await until(owner, first.body.task.id, 'running');
  const secondUrl = 'https://www.amazon.com/dp/B0CXT9RSGQ';
  const second = await owner('/api/tasks', 'POST', { url: secondUrl });
  assert.equal(second.body.task.status, 'queued');
  const denied = await owner('/api/tasks', 'POST', { url: secondUrl, manualText: '支架' });
  assert.equal(denied.response.status, 429);
  assert.equal(denied.body.error.code, 'QUEUE_FULL');
  const repeated = await owner('/api/tasks', 'POST', { url: secondUrl });
  assert.equal(repeated.body.task.id, second.body.task.id);
  assert.equal(repeated.body.reused, true);
});

test('failed drafts are private, editable, rate-limited and exportable as Markdown', async t => {
  let analysisRuns = 0;
  const { client } = await fixture(t, {
    limits: { submissionsPerMinute: 4 },
    analyzeProductWithLlm: async () => {
      analysisRuns++;
      throw Object.assign(new Error('private model response'), {
        code: 'INVALID_MODEL_RESULT',
        draft: { script, qualityCheck: { passed: false }, issues: ['缺少证据'], updatedAt: '2026-11-27T00:00:00.000Z' }
      });
    }
  });
  const owner = client();
  const { body } = await owner('/api/tasks', 'POST', { url });
  const id = body.task.id;
  const path = '/api/tasks/' + id;
  const failed = await until(owner, id, 'failed');
  assert.equal(failed.result, null);
  assert.equal(failed.draft.script, script);
  assert.equal((await client()(path + '/draft-export')).response.status, 404);
  assert.equal((await client()(path + '/draft-revisions', 'POST', { script })).response.status, 404);
  assert.equal((await owner(path + '/export')).response.status, 409);
  assert.equal((await owner(path + '/draft-revisions', 'POST', { script: 'a'.repeat(151) })).response.status, 400);
  const edited = await owner(path + '/draft-revisions', 'POST', { script: '想整理桌面？试试这款支架。' });
  assert.equal(edited.response.status, 200);
  assert.equal(edited.body.task.draft.qualityCheck.passed, true);
  assert.deepEqual(edited.body.task.draft.issues, []);
  assert.equal(edited.body.task.status, 'failed');
  assert.equal(analysisRuns, 1);
  assert.equal((await owner(path + '/draft-revisions', 'POST', { script })).response.status, 429);
  const exported = await owner(path + '/draft-export');
  assert.match(exported.response.headers.get('content-disposition'), /^attachment/);
  for (const value of [edited.body.task.draft.script, url, '未完成创作验收的草稿', '模型没有返回可用的中文口播', '中文检查']) {
    assert.ok(exported.body.includes(value), value);
  }
  assert.ok(!exported.body.includes('private model response'));
});

test('diagnostics persist model calls, partial token usage, stages and failed drafts through retries', async t => {
  let now = Date.now();
  let runs = 0;
  const { client } = await fixture(t, {
    now: () => now,
    analyzeProductWithLlm: async (_, __, { onModelCall, onStage, onUsage }) => {
      runs++;
      await onModelCall();
      now += 8;
      onStage('analyzing', '正在请求模型');
      now += 4;
      onStage('checking');
      now += 6;
      if (runs === 1) {
        onUsage?.({ model: 'test-model', inputTokens: 3, outputTokens: null });
        await onModelCall();
        throw Object.assign(new Error(), { code: 'CONTENT_INVALID', draft: { script, qualityCheck: { passed: false }, issues: [] } });
      }
      if (runs === 2) throw Object.assign(new Error(), { code: 'MODEL_HTTP_ERROR' });
      return initial;
    }
  });
  const owner = client();
  const { body } = await owner('/api/tasks', 'POST', { url });
  const { id } = body.task;
  const path = '/api/tasks/' + id;
  const failed = await until(owner, id, 'failed');
  const first = failed.diagnostics.attempts[0];
  assert.deepEqual(first.usage, { inputTokens: 3, outputTokens: null, reportedCalls: 1 });
  assert.deepEqual(first.stages.slice(-2), [
    { stage: 'analyzing', durationMs: 12 }, { stage: 'checking', durationMs: 6 }
  ]);
  assert.equal(first.number, 1);
  assert.equal(first.modelCalls, 2);
  assert.equal(first.errorCode, 'CONTENT_INVALID');
  assert.equal(failed.diagnostics.totalModelCalls, 2);
  const queued = await owner(path + '/retry', 'POST');
  assert.equal(queued.body.task.draft.script, script);
  const retried = await until(owner, id, 'failed');
  assert.equal(retried.draft.script, script);
  assert.deepEqual(retried.diagnostics.attempts[0], first);
  assert.deepEqual(retried.diagnostics.attempts[1].usage,
    { inputTokens: null, outputTokens: null, reportedCalls: 0 });
  assert.equal(retried.diagnostics.attempts[1].number, 2);
  assert.equal(retried.diagnostics.totalModelCalls, 3);
  await owner(path + '/retry', 'POST');
  const completed = await until(owner, id, 'completed');
  assert.equal(completed.draft, null);
  assert.equal(completed.diagnostics.totalModelCalls, 4);
  assert.equal(completed.diagnostics.attempts[2].status, 'completed');
});

test('draft revisions keep image-disputed source attributes out of accepted copy', async t => {
  const { auditScript } = require('../src/contentQuality');
  const conflict = { detail: '主图绿色与标题 Red 不一致', evidenceIds: ['IMAGE1', 'F1'] };
  const { client } = await fixture(t, {
    auditScript,
    enrichProduct: raw => ({ ...raw, evidence: [{ id: 'F1', field: 'title', text: 'Red Chair' }] }),
    analyzeProductWithLlm: async () => {
      throw Object.assign(new Error(), {
        code: 'CONTENT_INVALID',
        draft: { script, visualConflicts: Array(6).fill(conflict), issues: [] }
      });
    }
  });
  const owner = client();
  const { body } = await owner('/api/tasks', 'POST', { url });
  const { id } = body.task;
  await until(owner, id, 'failed');
  const { body: saved } = await owner('/api/tasks/' + id + '/draft-revisions', 'POST', { script: '想找红色椅子？看看这一款。' });
  assert.equal(saved.task.draft.qualityCheck.passed, false);
  assert.deepEqual(saved.task.draft.visualConflicts, Array(5).fill(conflict));
});

test('per-request diagnostics persist failures before recovery and strip arbitrary upstream fields', async t => {
 let runs=0;
 const {client}=await fixture(t,{limits:{maxAttempts:2},analyzeProductWithLlm:async(_,__,o)=>{
  runs++;
  await o.onModelCall({mode:'image',purpose:'generation'});
  o.onCallEvent({number:1,status:'failed',mode:'image',purpose:'generation',startedAt:new Date().toISOString(),finishedAt:new Date().toISOString(),durationMs:4,
   error:{code:'MODEL_HTTP_ERROR',phase:'body',httpStatus:503,responseReceived:true,requestId:'safe-id'},nextAction:'stop',raw:'private-secret'});
  if(runs===1)throw Object.assign(new Error('down'),{code:'MODEL_HTTP_ERROR'});
  await o.onModelCall({mode:'text',purpose:'text_fallback'});
  o.onCallEvent({number:2,status:'passed',mode:'text',purpose:'text_fallback',durationMs:2,nextAction:'none'});
  return initial;
 }});
 const owner=client();
 const created=await owner('/api/tasks','POST',{url});const id=created.body.task.id;
 const first=await until(owner,id,'failed');
 assert.equal(first.diagnostics.attempts[0].requests[0].error.httpStatus,503);
 assert.ok(!JSON.stringify(first).includes('private-secret'));
 await owner(`/api/tasks/${id}/retry`,'POST');
 const recovered=await until(owner,id,'completed');
 assert.equal(recovered.diagnostics.attempts[0].requests[0].error.requestId,'safe-id');
 assert.equal(recovered.diagnostics.attempts[1].requests[1].status,'passed');
});

test('task attempt limit prevents unlimited retries without losing material',async t=>{
 const {client}=await fixture(t,{limits:{maxAttempts:2},analyzeProductWithLlm:async()=>{throw Object.assign(new Error(),{code:'MODEL_UNAVAILABLE'});}});
 const owner=client();const {body}=await owner('/api/tasks','POST',{url});const id=body.task.id;
 await until(owner,id,'failed');
 await owner(`/api/tasks/${id}/retry`,'POST');
 const failed=await until(owner,id,'failed');
 const blocked=await owner(`/api/tasks/${id}/retry`,'POST');
 assert.equal(blocked.response.status,409);assert.equal(blocked.body.error.code,'TASK_RETRY_LIMIT');
 assert.equal(failed.diagnostics.attempts.length,2);assert.equal(failed.rawProduct.title,'支架');
});

test('timeout closes an in-flight model request as failed rather than leaving it started',async t=>{
 const {client}=await fixture(t,{limits:{timeoutMs:80},analyzeProductWithLlm:async(_,__,o)=>{
  await o.onModelCall({mode:'text',purpose:'generation'});
  return new Promise(()=>{});
 }});
 const owner=client();const {body}=await owner('/api/tasks','POST',{url});
 const failed=await until(owner,body.task.id,'failed');
 const request=failed.diagnostics.attempts[0].requests[0];
 assert.equal(request.status,'failed');assert.equal(request.error.code,'TASK_TIMEOUT');
 assert.ok(request.finishedAt);assert.ok(request.durationMs>=0);
});

test('restart marks open request outcome unknown instead of claiming it was never executed',()=>{
 const db=new DatabaseSync(':memory:');
 const {createTaskStore}=require('../src/taskStore');
 const store=createTaskStore({db,now:()=>Date.parse('2026-11-27T10:20:00Z')});
 try{
  const startedAt='2026-11-27T10:00:00.000Z';
  store.insert({id:'restart-request',status:'running',createdAt:startedAt,updatedAt:startedAt,
   diagnostics:{attempts:[{status:'running',requests:[{number:1,status:'started',startedAt}]}]}},'owner','fingerprint');
  store.interrupt();
  const request=store.get('restart-request').diagnostics.attempts[0].requests[0];
  assert.equal(request.status,'interrupted');assert.equal(request.error.code,'TASK_INTERRUPTED');
  assert.equal(request.executionOutcome,'unknown');
  assert.equal(store.get('restart-request').diagnostics.attempts[0].finishedAt,'2026-11-27T10:20:00.000Z');
  assert.equal(request.durationMs,null);
 }finally{db.close();}
});

test('failed collection retains per-channel status without storing raw exception text',async t=>{
 const {client}=await fixture(t,{fetchAmazonProduct:async()=>{throw Object.assign(new Error('private raw response'),{
  code:'PRODUCT_NOT_FOUND',attempts:[
   {channel:'node',ok:false,durationMs:1,reason:'商品页面返回 404'},
   {channel:'curl',ok:false,durationMs:2,reason:'HTTP 503'},
   {channel:'jina',ok:false,durationMs:3,reason:'private raw response'}
  ]});}});
 const owner=client();const {body}=await owner('/api/tasks','POST',{url});
 const task=await until(owner,body.task.id,'needs_input');
 const collection=task.diagnostics.attempts[0].collection;
 assert.equal(collection.mode,'automatic');assert.equal(collection.status,'failed');
 assert.deepEqual(collection.channels.map(c=>c.httpStatus),[404,503,null]);
 assert.ok(!JSON.stringify(task).includes('private raw response'));
});
