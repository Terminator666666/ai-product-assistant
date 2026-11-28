const test = require('node:test');
const assert = require('node:assert/strict');
const { parseAmazonUrl } = require('../src/urlParser');
const { parseAmazonHtml, buildManualProduct } = require('../src/amazonFetcher');
const {
  analyzeProductWithLlm,
  enforceScriptLimit,
  sanitizeAndAuditScript,
  parseJsonResult
} = require('../src/llmAnalyzer');
const { createApp } = require('../src/server');

test('R1: 多格式、多站点与带换行空白的 Amazon 商品链接解析', () => {
  const res1 = parseAmazonUrl('https://www.amazon.com/dp/B0F6YQ96L5');
  assert.equal(res1.asin, 'B0F6YQ96L5');
  assert.equal(res1.canonicalUrl, 'https://www.amazon.com/dp/B0F6YQ96L5');

  const res2 = parseAmazonUrl('  https://www.amazon.com/VTOY-Chairs%EF%BC%8CCamping-\nFoldable-ShadeforCamping/dp/B0CXT9RSGQ?th=1  ');
  assert.equal(res2.asin, 'B0CXT9RSGQ');
  assert.equal(res2.canonicalUrl, 'https://www.amazon.com/dp/B0CXT9RSGQ?th=1');

  const res3 = parseAmazonUrl('amazon.co.jp/gp/product/b09b8v1lz3/ref=ox_sc_act');
  assert.equal(res3.asin, 'B09B8V1LZ3');
  assert.equal(res3.canonicalUrl, 'https://www.amazon.co.jp/dp/B09B8V1LZ3');

  const res4 = parseAmazonUrl('https://www.amazon.co.uk/gp/aw/d/B0CXT9RSGQ');
  assert.equal(res4.asin, 'B0CXT9RSGQ');
  assert.equal(res4.canonicalUrl, 'https://www.amazon.co.uk/dp/B0CXT9RSGQ');
});

test('R4: 拦截空输入、非 Amazon 官方站点、搜索列表页等非法链接', () => {
  assert.throws(() => parseAmazonUrl(''), /请输入/);
  assert.throws(() => parseAmazonUrl('https://www.google.com/dp/B0CXT9RSGQ'), /Amazon 站点/);
  assert.throws(() => parseAmazonUrl('https://www.amazon.com/s?k=camping+chair'), /商品编号/);
});

test('R3 & R6: 通用提取名称、类目、价格、高清主图、卖点与多品类规格，拦截验证码页', () => {
  const sampleHtml = `
    <html><body>
      <span id="productTitle">  Sample Smart Speaker  </span>
      <img id="landingImage" data-old-hires="https://m.media-amazon.com/images/I/speaker-hd.jpg" />
      <div id="wayfinding-breadcrumbs_feature_div">
        <ul><li><a href="#">Electronics</a></li><li><a href="#">Speakers</a></li></ul>
      </div>
      <div id="corePriceDisplay_desktop_feature_div">
        <span class="a-price"><span class="a-offscreen">$49.99</span></span>
      </div>
      <div id="feature-bullets">
        <ul><li><span class="a-list-item">Crisp vocals and balanced bass</span></li></ul>
      </div>
      <div id="productOverview_feature_div">
        <table><tr><td>Brand</td><td>EchoTest</td></tr></table>
      </div>
      <div id="prodDetails">
        <table><tr><th>Weight</th><td>304g</td></tr></table>
      </div>
    </body></html>
  `;
  const parsed = parseAmazonHtml(sampleHtml, 'B09B8V1LZ3');
  assert.equal(parsed.title, 'Sample Smart Speaker');
  assert.equal(parsed.category, 'Electronics > Speakers');
  assert.equal(parsed.price, '$49.99');
  assert.equal(parsed.imageUrl, 'https://m.media-amazon.com/images/I/speaker-hd.jpg');
  assert.deepEqual(parsed.features, ['Crisp vocals and balanced bass']);
  assert.equal(parsed.specs.Brand, 'EchoTest');
  assert.equal(parsed.specs.Weight, '304g');

  assert.throws(() => parseAmazonHtml('<html>Robot Check validateCaptcha</html>', 'B0CXT9RSGQ'), /验证/);
});

test('R5: JSON 容错与参数核查；夸大描述标记待修复，不替换成无依据赞美', () => {
  const wrappedJson = parseJsonResult('好的，分析结果如下：\n```json\n{"ok":true}\n```\n希望对你有帮助');
  assert.equal(wrappedJson.ok, true);

  // 验证超 150 字时优先在句末标点优雅收尾，而非半句硬切断
  const overLimitText = `${'户外露营最怕太阳晒成黑炭！'.repeat(11)}这句还没说完就被截断`;
  assert.ok(overLimitText.length > 150);
  const graceful = enforceScriptLimit(overLimitText, 150);
  assert.ok(graceful.length <= 150);
  assert.ok(graceful.endsWith('！'));

  // 验证违禁夸大词自动替换与未证实参数核验
  const audit = sanitizeAndAuditScript(
    '还在怕露营暴晒？这款全网第一露营椅100%防晒，仅重2.5kg且承重999kg！',
    { title: 'Chair 2.5kg', price: '$59', features: [], specs: {} }
  );
  assert.ok(audit.script.includes('全网第一'));
  assert.equal(audit.qualityCheck.passed, false);
  assert.equal(audit.qualityCheck.flaggedExaggerations.length, 2);
  assert.deepEqual(audit.qualityCheck.unverifiedNumbers, ['100%', '999kg']);

});

test('R7: 端到端接口主流程及手动补充文本兜底分支均正常返回', async () => {
  let fetchCalled = 0;
  const app = createApp({
    fetchAmazonProduct: async (_, asin) => {
      fetchCalled += 1;
      return {
        asin,
        title: 'Test Product',
        category: 'Electronics',
        price: '$29.99',
        imageUrl: 'https://m.media-amazon.com/images/I/test.jpg',
        features: ['Fast charging'],
        specs: { Color: 'Black' }
      };
    },
    analyzeProductWithLlm: async (rawProduct) => ({
      productInfo: {
        name: rawProduct.title,
        category: rawProduct.category,
        price: rawProduct.price,
        imageUrl: rawProduct.imageUrl,
        coreFeatures: rawProduct.features,
        specifications: ['Color: Black']
      },
      productAnalysis: {
        targetUsers: '多设备通勤用户',
        useScenarios: '差旅与办公桌面',
        painPoints: '充电慢、插头占空间',
        sellingPoints: '小体积快充'
      },
      videoScript: '出差想让充电更方便？这款产品支持快充，出发前先核对设备兼容性与接口需求。',
      videoScriptHook: '出门带三个充电头太重？',
      videoScriptLength: 40,
      qualityCheck: { lengthOk: true, hasHook: true, exaggerationFixed: [], unverifiedNumbers: [], passed: true }
    })
  });

  const server = await new Promise((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const port = server.address().port;
  try {
    // 1. 自动抓取主分支
    const resp1 = await fetch(`http://127.0.0.1:${port}/api/analyze`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url: 'https://www.amazon.com/dp/B09B8V1LZ3' })
    });
    const data1 = await resp1.json();
    assert.equal(resp1.status, 200);
    assert.equal(data1.ok, true);
    assert.equal(fetchCalled, 1);
    assert.equal(data1.result.productInfo.imageUrl, 'https://m.media-amazon.com/images/I/test.jpg');

    // 2. 手动粘贴文本兜底分支（不触发远端抓取）
    const manualProd = buildManualProduct('Manual Chair $39.99\nFoldable sun shade', 'B0CXT9RSGQ');
    assert.equal(manualProd.price, '$39.99');

    const resp2 = await fetch(`http://127.0.0.1:${port}/api/analyze`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        url: 'https://www.amazon.com/dp/B0CXT9RSGQ',
        manualText: 'Portable Sun Shade Chair $59.99\nUPF 50+ canopy'
      })
    });
    const data2 = await resp2.json();
    assert.equal(resp2.status, 200);
    assert.equal(data2.ok, true);
    assert.equal(fetchCalled, 1);
    assert.equal(data2.rawProduct.category, '手动补充文本');
  } finally {
    server.close();
  }
});
