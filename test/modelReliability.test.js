const test = require('node:test');
const assert = require('node:assert/strict');
const { requestCompletion, retryDecision, safeFailure } = require('../src/modelReliability');

test('transport timeout covers a stalled response body and cancels it', async t => {
  let cancelled = false;
  t.mock.method(global, 'fetch', async () => new Response(new ReadableStream({ cancel() { cancelled = true; } })));
  await assert.rejects(requestCompletion('https://model.test', [], 'test', { timeoutMs: 20 }), e =>
    e.code === 'MODEL_TIMEOUT' && e.transport.phase === 'body' && e.transport.responseReceived);
  assert.equal(cancelled, true);
});

test('transport retains only allowed network metadata for failures after headers', async t => {
  t.mock.method(global, 'fetch', async () => new Response(new ReadableStream({
    start(c) { c.error(Object.assign(new Error('Authorization: private-value'), { code: 'ECONNRESET' })); }
  }), { headers: { 'x-request-id': 'request-123' } }));
  await assert.rejects(requestCompletion('https://model.test', [], 'test'), e => {
    assert.equal(e.code, 'MODEL_UNAVAILABLE');
    assert.equal(e.transport.networkCode, 'ECONNRESET');
    assert.equal(e.transport.requestId, 'request-123');
    assert.ok(!JSON.stringify(safeFailure(e)).includes('private-value'));
    return true;
  });
});

test('oversized and malformed model responses fail with explicit protocol errors', async t => {
  t.mock.method(global, 'fetch', async () => new Response('x'.repeat(2049)));
  await assert.rejects(requestCompletion('https://model.test', [], 'test', { maxBytes: 2048 }), { code: 'MODEL_RESPONSE_TOO_LARGE' });
  t.mock.method(global, 'fetch', async () => new Response('not-json'));
  await assert.rejects(requestCompletion('https://model.test', [], 'test'), { code: 'MODEL_PROTOCOL_ERROR' });
});

test('retry decisions separate repair, transient errors, permanent errors and server cooldown', () => {
  assert.equal(retryDecision(new Error('invalid result'), { random: () => 0 }).action, 'repair');
  assert.equal(retryDecision({ code: 'MODEL_HTTP_ERROR', status: 401 }).action, 'stop');
  const limited = { code: 'MODEL_HTTP_ERROR', status: 429, transport: { retryAfterMs: 2500 } };
  assert.deepEqual(retryDecision(limited, { random: () => 0, remainingMs: 10000 }), { action: 'retry', delayMs: 2500 });
  assert.equal(retryDecision(limited, { remainingMs: 2000 }).action, 'stop');
  assert.equal(retryDecision({ ...limited, transport: { retryAfterMs: 60000 } }).action, 'stop');
  assert.equal(retryDecision({ code: 'MODEL_UNAVAILABLE', transport: { networkCode: 'CERT_HAS_EXPIRED' } }).action, 'stop');
});

test('HTTP response stores bounded identifiers and Retry-After without response body secrets', async t => {
  let cancelled = false;
  t.mock.method(global, 'fetch', async () => new Response(new ReadableStream({ cancel() { cancelled = true; } }), {
    status: 429, headers: { 'retry-after': '2', 'x-request-id': 'bad id with spaces' }
  }));
  await assert.rejects(requestCompletion('https://model.test', [], 'test'), e => {
    assert.equal(e.transport.retryAfterMs, 2000);
    assert.equal(e.transport.requestId, null);
    return e.status === 429;
  });
  assert.equal(cancelled, true);
});

test('invalid model endpoints fail as configuration errors before network or retries',async t=>{
 let fetches=0;
 t.mock.method(global,'fetch',async()=>{fetches++;throw new Error('must not fetch');});
 for(const url of ['definitely invalid URL','file:///D:/secret','https://user:private@model.test/v1']){
  await assert.rejects(requestCompletion(url,[],'test'),e=>{
   assert.equal(retryDecision(e).action,'stop');return e.code==='MODEL_CONFIGURATION_INVALID';
  });
 }
 assert.equal(fetches,0);
});
