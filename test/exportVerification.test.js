const test = require('node:test');
const assert = require('node:assert/strict');
const { exportTask } = require('../src/exporter');
const { verifyExportContent } = require('../scripts/verify-export-content');

test('live export verification preserves escaped punctuation and checks the actual narration field', () => {
  const script = '周末想玩点什么？看看Sorry!桌游，标记*与&和<符号仍保留。';
  const task = { status: 'completed', asin: 'B076HK9H7Z', canonicalUrl: 'https://www.amazon.com/dp/B076HK9H7Z',
    rawProduct: { title: 'Sorry!', features: [], specs: {}, source: {} },
    result: { videoScript: script }, versions: [{ id: 'v1', script, qualityCheck: {} }] };
  for (const format of ['text', 'markdown', 'json']) {
    const exported = exportTask(task, format);
    assert.equal(verifyExportContent(format, exported.body, script), true);
    assert.equal(verifyExportContent(format, exported.body, script.replace('Sorry!', 'Sorry')), false);
  }
  const md = exportTask(task, 'markdown').body;
  assert.ok(md.includes('Sorry\\!'));
  assert.equal(verifyExportContent('markdown', md.replace('## 中文口播', '## 商品资料'), script), false);
  assert.equal(verifyExportContent('markdown', md.replace('看看', '购买'), script), false);
});
