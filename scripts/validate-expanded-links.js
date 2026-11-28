// Real local HTTP workflow and live collection; no injected service responses.
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const { fetchAmazonProduct } = require('../src/amazonFetcher');
const { parseAmazonUrl } = require('../src/urlParser');
const { auditScript } = require('../src/contentQuality');
const { verifyExportContent } = require('./verify-export-content');

const phase = process.argv.find(arg => arg.startsWith('--phase='))?.slice(8);
if (!['collection', 'workflow'].includes(phase)) throw new Error('Use --phase=collection or --phase=workflow --generate');
if (phase === 'workflow' && !process.argv.includes('--generate')) throw new Error('Real model calls require --generate');
// Explicit targeted follow-ups never replace the locked first-run cohort.
const selectedIds = process.argv.find(arg => arg.startsWith('--sample-ids='))?.slice(13).split(',');
const followup = process.argv.includes('--followup');
if (Boolean(selectedIds) !== followup) throw new Error('Targeted runs require both --followup and --sample-ids=...');
const base = 'http://localhost:3000';
const root = path.resolve(__dirname, '..');
const manifestPath = path.join(root, 'docs/validation/expanded-links-manifest.json');
const manifestBytes = fs.readFileSync(manifestPath);
const manifest = JSON.parse(manifestBytes);
const startedAt = new Date().toISOString();
const output = path.join(root, 'artifacts', `expanded-${phase}${followup ? '-followup' : ''}-${startedAt.replace(/[:.]/g, '-')}.json`);
const report = { startedAt, mode: phase, manifestSha256: createHash('sha256').update(manifestBytes).digest('hex'),
  runKind: followup ? 'targeted_fresh_task_followup' : 'locked_first_run', selectedIds: selectedIds || null,
  scope: 'Local Windows; live Amazon/model I/O. No manual material, no test fixture. First task attempts are distinct from explicit retries.',
  concurrency: 2, samples: [] };
const save = () => fs.writeFileSync(output, JSON.stringify(report, null, 2) + '\n');
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
let cookie;

async function api(route, options = {}, isolated = false) {
  const response = await fetch(base + route, { ...options, signal: AbortSignal.timeout(15_000),
    headers: { ...(cookie && !isolated ? { cookie } : {}), ...(options.body ? { 'Content-Type': 'application/json' } : {}), ...options.headers } });
  const text = await response.text();
  return { response, text };
}

async function collect(sample) {
  const start = Date.now();
  try {
    const parsed = parseAmazonUrl(sample.url);
    const product = await fetchAmazonProduct(parsed.canonicalUrl, parsed.asin, { signal: AbortSignal.timeout(55_000) });
    return { ...sample, ok: true, elapsedMs: Date.now() - start, title: product.title, price: product.price,
      identity: product.source.identity, channel: product.source.channel, attempts: product.source.attempts,
      featureCount: product.features.length, specCount: Object.keys(product.specs).length,
      evidenceCount: product.evidence?.length || 0, warnings: product.warnings, rawProduct: product };
  } catch (error) {
    return { ...sample, ok: false, elapsedMs: Date.now() - start,
      code: ['TimeoutError', 'AbortError'].includes(error.name) ? 'TIMEOUT' : error.code || 'UNEXPECTED_ERROR',
      attempts: error.attempts || [], reason: String(error.message).slice(0, 240) };
  }
}

async function workflow(sample) {
  const start = Date.now();
  const item = { ...sample, startedAt: new Date().toISOString(), stages: [] };
  report.samples.push(item); save();
  try {
    const { response, text } = await api('/api/tasks', { method: 'POST', body: JSON.stringify({ url: sample.url }) });
    const data = JSON.parse(text);
    assert.equal(response.status, 202, `Task admission: ${response.status}/${data.error?.code || data.code || 'unknown'}`);
    assert.equal(data.reused, false, 'Unexpected active task reuse');
    const id = data.task.id;
    item.taskId = id;
    let task = data.task;
    while (['queued', 'running'].includes(task.status)) {
      const snapshot = `${task.status}/${task.stage}`;
      if (item.stages.at(-1)?.stage !== snapshot) { item.stages.push({ stage: snapshot, at: new Date().toISOString() }); save(); }
      if (Date.now() - start > 240_000) throw new Error('Task did not settle within runner observation limit');
      await delay(1500);
      const next = await api(`/api/tasks/${id}`);
      assert.equal(next.response.status, 200);
      task = JSON.parse(next.text).task;
    }
    item.task = task;
    item.status = task.status;
    item.elapsedMs = Date.now() - start;
    item.calls = task.diagnostics?.totalModelCalls || 0;
    item.ok = task.status === 'completed';
    const isolation = await api(`/api/tasks/${id}`, {}, true);
    item.isolationPassed = isolation.response.status === 404;
    assert.ok(item.isolationPassed, 'Other anonymous session can read task');
    if (!item.ok) {
      item.code = task.error?.code || task.status;
      item.draftPreserved = Boolean(task.draft?.script);
    } else {
      const result = task.result;
      const quality = auditScript(result.videoScript, { ...task.rawProduct,
        visualConflicts: result.vision?.conflicts || [] }, { speechCharactersPerSecond: 4 }).qualityCheck;
      item.checks = {
        chinese: /[\p{Script=Han}]/u.test(result.videoScript), length: Array.from(result.videoScript).length,
        hardChecksPassed: quality.passed, hooks: result.hooks?.length || 0,
        identity: task.rawProduct.source?.identity?.status, vision: result.vision?.status,
        pricePreserved: result.productInfo.price === task.rawProduct.price,
        storyboardAligned: result.storyboard.map(part => part.spokenLine).join('') === result.videoScript
      };
      assert.ok(item.checks.chinese && item.checks.length <= 150 && item.checks.hardChecksPassed);
      assert.equal(item.checks.hooks, 3);
      assert.ok(item.checks.pricePreserved && item.checks.storyboardAligned);
      item.exports = [];
      for (const format of ['text', 'markdown', 'json']) {
        const exported = await api(`/api/tasks/${id}/export?format=${format}`);
        const hasScript = verifyExportContent(format, exported.text, result.videoScript);
        assert.equal(exported.response.status, 200);
        assert.ok(hasScript, `${format} export does not contain current script`);
        item.exports.push({ format, ok: true, bytes: Buffer.byteLength(exported.text) });
      }
    }
  } catch (error) {
    item.ok = false;
    item.runnerError = String(error.message).slice(0, 300);
    item.elapsedMs = Date.now() - start;
  }
  save();
  console.log(JSON.stringify({ id: sample.id, asin: sample.asin, phase, ok: item.ok,
    elapsedMs: item.elapsedMs, status: item.status, code: item.code, calls: item.calls,
    length: item.checks?.length, vision: item.checks?.vision, runnerError: item.runnerError }));
}

(async () => {
  fs.mkdirSync(path.dirname(output), { recursive: true }); save();
  for (const sample of manifest.samples) {
    assert.equal(parseAmazonUrl(sample.url).asin, sample.asin);
  }
  if (selectedIds) {
    assert.equal(new Set(selectedIds).size, selectedIds.length, 'Duplicate selected ID');
    for (const id of selectedIds) assert.ok(manifest.samples.some(sample => sample.id === id), `Unknown sample ID: ${id}`);
  }
  let chosen = manifest.samples;
  if (phase === 'workflow') {
    const session = await fetch(base + '/');
    cookie = session.headers.getSetCookie().map(value => value.split(';')[0]).join('; ');
    assert.ok(cookie, 'Anonymous session cookie missing');
    const config = JSON.parse((await api('/api/config')).text);
    assert.ok(config.modelConfigured, 'Local model not configured');
    chosen = manifest.workflowIds.map(id => manifest.samples.find(sample => sample.id === id));
  }
  if (selectedIds) chosen = selectedIds.map(id => manifest.samples.find(sample => sample.id === id));
  let next = 0;
  const workers = await Promise.allSettled(Array.from({ length: 2 }, async () => {
    while (next < chosen.length) {
      const sample = chosen[next++];
      if (phase === 'workflow') await workflow(sample);
      else {
        const item = await collect(sample); report.samples.push(item); save();
        console.log(JSON.stringify({ id: sample.id, asin: sample.asin, phase, ok: item.ok,
          elapsedMs: item.elapsedMs, title: item.title, code: item.code,
          identity: item.identity?.status, channel: item.channel }));
      }
    }
  }));
  for (const worker of workers) if (worker.status === 'rejected') throw worker.reason;
  report.finishedAt = new Date().toISOString();
  report.summary = { total: report.samples.length, passed: report.samples.filter(item => item.ok).length,
    failed: report.samples.filter(item => !item.ok).length,
    modelCalls: report.samples.reduce((sum, item) => sum + (item.calls || 0), 0),
    failures: Object.fromEntries([...new Set(report.samples.filter(item => !item.ok).map(item => item.code || 'RUNNER_ASSERTION'))]
      .map(code => [code, report.samples.filter(item => !item.ok && (item.code || 'RUNNER_ASSERTION') === code).length])) };
  if (phase === 'workflow') {
    const { chromium } = require('@playwright/test');
    const browser = await chromium.launch({ executablePath: process.env.BROWSER_EXECUTABLE || 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe' });
    try {
      const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
      await context.addCookies(cookie.split('; ').map(value => {
        const index = value.indexOf('=');
        return { name: value.slice(0, index), value: value.slice(index + 1), url: base, httpOnly: true, sameSite: 'Strict' };
      }));
      const page = await context.newPage();
      const errors = []; page.on('pageerror', error => errors.push(error.message));
      await page.goto(base);
      await page.waitForFunction(() => document.querySelectorAll('.history-item').length > 0);
      for (const sample of report.samples.filter(item => item.ok).slice(0, 3)) {
        const historyItem = page.locator(`.history-row[data-id="${sample.taskId}"] .history-item`);
        await historyItem.click(); await page.locator('#editor-title').waitFor();
        assert.equal(await page.locator('.script').textContent(), sample.task.result.videoScript);
        await page.evaluate(() => { document.activeElement.blur(); window.scrollTo(0, 0); });
        await page.screenshot({ path: path.join(root, 'artifacts', `expanded-real-${sample.id}.png`), fullPage: true });
      }
      await page.setViewportSize({ width: 390, height: 844 });
      report.mobileFits = await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth);
      await page.reload(); await page.locator('#editor-title').waitFor();
      report.refreshRestored = true;
      report.pageErrors = errors;
      assert.ok(report.mobileFits); assert.deepEqual(errors, []);
    } finally { await browser.close(); }
  }
  save();
  console.log('REPORT ' + output);
  console.log(JSON.stringify(report.summary));
})().catch(error => { report.runnerError = error.message; save(); console.error(error.message); process.exitCode = 1; });
