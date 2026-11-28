const test = require('node:test');
const assert = require('node:assert/strict');
const { parseAmazonUrl } = require('../src/urlParser');
const { parseAmazonHtml, parseJinaMarkdown, fetchAmazonProduct, buildManualProduct } = require('../src/amazonFetcher');
const {enrichProduct}=require('../src/productEvidence');

const requestedAsin = 'B0CXT9RSGQ';
const otherAsin = 'B012345678';
const chairHtml = '<span id="productTitle">Chair</span><div id="feature-bullets"><ul><li><span class="a-list-item">Foldable canopy</span></li></ul></div>';

test('canonical URL retains only supported variant parameters', () => {
  const input = 'https://amazon.de/gp/product/b0cxt9rsgq?tag=tracking&variant=Blue%20Chair&th=1&psc=1&variation=2&ref_=tracking';
  assert.equal(parseAmazonUrl(input).canonicalUrl, 'https://www.amazon.de/dp/B0CXT9RSGQ?th=1&psc=1&variation=2&variant=Blue+Chair');
});

test('selected ASIN takes precedence over a parent canonical link', () => {
  const html = `<link rel="canonical" href="https://www.amazon.com/dp/${otherAsin}"><input type="hidden" id="ASIN" value="${requestedAsin}">${chairHtml}`;
  const { identity } = parseAmazonHtml(html, requestedAsin).source;
  assert.equal(identity.status, 'verified');
  assert.equal(identity.observedAsin, requestedAsin);
});

test('explicit current ASIN mismatches and conflicts reject the page', () => {
  const selected = `<form id="addToCart"><input type="hidden" name="ASIN" value="${requestedAsin}"></form>`;
  const details = `<div id="prodDetails"><table><tr><th>ASIN</th><td>${otherAsin}</td></tr></table></div>`;
  for (const html of [details, selected + details, `<link rel="canonical" href="https://www.amazon.com/dp/${otherAsin}">`]) {
    assert.throws(() => parseAmazonHtml(html + chairHtml, requestedAsin), { code: 'PRODUCT_IDENTITY_MISMATCH' });
  }
});

test('recommendation links leave a missing ASIN unverified', () => {
  const html = `${chairHtml}<a href="/dp/${otherAsin}">Recommended chair</a>`;
  const product = enrichProduct(parseAmazonHtml(html, requestedAsin));
  const { identity } = product.source;
  assert.equal(identity.status, 'unverified');
  assert.equal(identity.observedAsin, null);
  assert.ok(identity.detail && product.warnings.includes(identity.detail));
});

test('canonical and detail ASIN conflicts reject a page without a selected form', () => {
  const canonical = '<link rel="canonical" href="https://www.amazon.com/dp/' + otherAsin + '">';
  const details = '<div id="prodDetails"><table><tr><th>ASIN</th><td>' + requestedAsin + '</td></tr></table></div>';
  assert.throws(() => parseAmazonHtml(canonical + chairHtml + details, requestedAsin), { code: 'PRODUCT_IDENTITY_MISMATCH' });
});

test('a named product canonical URL can identify a mismatch', () => {
  const canonical = '<link rel="canonical" href="https://www.amazon.com/Other-Chair/dp/' + otherAsin + '">';
  assert.throws(() => parseAmazonHtml(canonical + chairHtml, requestedAsin), { code: 'PRODUCT_IDENTITY_MISMATCH' });
});

test('recommendation forms do not identify the selected product', () => {
  const recommendation = '<div id="similarities_feature_div"><form><input type="hidden" name="ASIN" value="' + otherAsin + '"></form></div>';
  const selected = '<input type="hidden" id="ASIN" value="' + requestedAsin + '">';
  assert.equal(parseAmazonHtml(chairHtml + selected + recommendation, requestedAsin).source.identity.observedAsin, requestedAsin);
  assert.equal(parseAmazonHtml(chairHtml + recommendation, requestedAsin).source.identity.status, 'unverified');
});

test('Markdown checks labeled ASINs only in the product body', () => {
  const markdown = `Title: Chair\nMarkdown Content:\nASIN: ${otherAsin}\n# Chair\n## Product information\n| ASIN | ${requestedAsin} |\n## Customers also viewed\nASIN: ${otherAsin}`;
  assert.equal(parseJinaMarkdown(markdown, requestedAsin).source.identity.status, 'verified');
  assert.throws(() => parseJinaMarkdown(markdown.replace(requestedAsin, otherAsin), requestedAsin), { code: 'PRODUCT_IDENTITY_MISMATCH' });
});

test('collector retries mismatched pages and reports identity when all pages mismatch', async () => {
  const url = `https://www.amazon.com/dp/${requestedAsin}?th=1`;
  const adapter = (name, asin) => ({ name, async fetch(actualUrl) {
    assert.equal(actualUrl, url);
    return { status: 200, html: `${chairHtml}<input type="hidden" id="ASIN" value="${asin}">` };
  } });
  const mismatch = adapter('node', otherAsin);
  const match = adapter('curl', requestedAsin);
  const product = await fetchAmazonProduct(url, requestedAsin, { adapters: [mismatch, match] });
  assert.equal(product.source.channel, 'curl');
  assert.equal(product.source.identity.status, 'verified');
  assert.equal(product.source.attempts[0].code, 'PRODUCT_IDENTITY_MISMATCH');
  await assert.rejects(fetchAmazonProduct(url, requestedAsin, { adapters: [mismatch, adapter('curl', otherAsin)] }), { code: 'PRODUCT_IDENTITY_MISMATCH' });
});

test('an unverified fallback cannot resolve an explicit product identity mismatch', async () => {
  const url = `https://www.amazon.com/dp/${requestedAsin}`;
  const adapters = [
    { name: 'node', fetch: async () => ({ status: 200, html: `${chairHtml}<input id="ASIN" value="${otherAsin}">` }) },
    { name: 'curl', fetch: async () => ({ status: 200, html: chairHtml }) }
  ];
  await assert.rejects(fetchAmazonProduct(url, requestedAsin, { adapters }), error =>
    error.code === 'PRODUCT_IDENTITY_MISMATCH' && error.attempts.length === 2 && error.attempts.every(a => !a.ok));
  const product = await fetchAmazonProduct(url, requestedAsin, { adapters: [
    ...adapters,
    { name: 'jina', fetch: async () => ({ status: 200, html: `${chairHtml}<input id="ASIN" value="${requestedAsin}">` }) }
  ] });
  assert.equal(product.source.channel, 'jina');
  assert.equal(product.source.identity.status, 'verified');
});

test('Node and Jina stop consuming oversized response streams', async t => {
  const calls = [];
  t.mock.method(globalThis, 'fetch', async url => {
    const call = { url, consumed: 0, cancelled: false };
    calls.push(call);
    const chunk = new Uint8Array(1024 * 1024);
    return new Response(new ReadableStream({
      pull(controller) {
        if (call.consumed === 20) return controller.close();
        call.consumed++;
        controller.enqueue(chunk);
      },
      cancel() { call.cancelled = true; }
    }));
  });
  const url = `https://www.amazon.com/dp/${requestedAsin}?th=1`;
  const originalExecFile = require('child_process').execFile;
  // Use a fresh module so its captured Curl function is deterministic.
  const curl = t.mock.method(require('child_process'), 'execFile', (_command, args, _options, callback) => {
    assert.equal(args[args.indexOf('--proto-redir') + 1], '=http,https');
    assert.equal(args.at(-1), url);
    callback(new Error('Curl intentionally unavailable in this fixture'));
  });
  const modulePath = require.resolve('../src/amazonFetcher');
  const cached = require.cache[modulePath];
  delete require.cache[modulePath];
  try {
    const { fetchAmazonProduct: fetchProduct } = require(modulePath);
    await assert.rejects(fetchProduct(url, requestedAsin), error =>
      error.code === 'FETCH_FAILED' &&
      error.attempts.filter(attempt => /大小限制/.test(attempt.reason)).length === 2);
    assert.equal(curl.mock.callCount(), 1);
  } finally {
    require.cache[modulePath] = cached;
    curl.mock.restore();
    assert.equal(require('child_process').execFile, originalExecFile);
  }
  assert.equal(calls.length, 2);
  assert.ok(calls.every(call => call.cancelled && call.consumed < 20));
});

test('PDF zero-width characters and additional official marketplaces normalize safely', () => {
  assert.equal(parseAmazonUrl('https://www.amazon.com/dp/B0CXT9RSGQ\u200b').asin, 'B0CXT9RSGQ');
  assert.equal(parseAmazonUrl('amazon.in/dp/B0CXT9RSGQ').domain, 'www.amazon.in');
  assert.throws(() => parseAmazonUrl('https://amazon.com.evil.test/dp/B0CXT9RSGQ'));
});

test('HTTP 200 parse failure reaches the next collection adapter', async () => {
  const attempts = [];
  const product = await fetchAmazonProduct('https://www.amazon.com/dp/B0CXT9RSGQ', 'B0CXT9RSGQ', {
    adapters: [
      { name: 'node', fetch: async () => { attempts.push('node'); return {status:200,html:'<html>Please try again</html>'}; } },
      { name: 'curl', fetch: async () => { attempts.push('curl'); return {status:200,html:'<span id="productTitle">Camping Chair</span><div id="feature-bullets"><ul><li><span class="a-list-item">Foldable canopy</span></li></ul></div>'}; } }
    ]
  });
  assert.deepEqual(attempts, ['node','curl']);
  assert.equal(product.source.channel, 'curl');
  assert.equal(product.source.attempts[0].ok, false);
  assert.ok(product.evidence.some(e => e.text.includes('Foldable canopy')));
});

test('Markdown extraction excludes navigation prices and boilerplate bullets', () => {
  const product = parseJinaMarkdown('Title: Amazon.com: Test Camping Chair\n\nMarkdown Content:\n- Free shipping on orders over $35\n- Shop all popular departments\n\n# Test Camping Chair\nPrice: $59.99\n\nAbout this item\n- Foldable camping chair with shade canopy\n\nCustomers also bought\n- Some other product', 'B0CXT9RSGQ');
  assert.equal(product.price, '$59.99');
  assert.deepEqual(product.features, ['Foldable camping chair with shade canopy']);
  assert.throws(() => parseJinaMarkdown('Title: Sorry! Something went wrong!\nPlease try again later','B0CXT9RSGQ'));
});

test('manual material is attributed and price currency is preserved', () => {
  const product = buildManualProduct('Camping Chair €59.99\nFoldable canopy', 'B0CXT9RSGQ');
  assert.equal(product.price, '€59.99');
  assert.equal(product.source.type, 'manual');
  assert.ok(product.evidence.every(e => e.sourceType === 'manual'));
});

test('comparison table does not supply the current product specifications', () => {
  const product = parseAmazonHtml('<span id="productTitle">Camping Chair</span><div id="feature-bullets"><li><span class="a-list-item">Foldable canopy</span></li></div><table class="a-bordered"><tr><td>Weight</td><td>999kg</td></tr></table>', 'B0CXT9RSGQ');
  assert.equal(product.specs.Weight, undefined);
});
test('manual shipping thresholds are not product prices',()=>{
 const p=buildManualProduct('Camping Chair\nShipping free over $35\nPrice: $59.99\nFoldable canopy','B0CXT9RSGQ');
 assert.equal(p.price,'$59.99');
 assert.equal(buildManualProduct('Camping Chair\nShipping free over $35\nFoldable canopy','B0CXT9RSGQ').price,'页面未提供');
});
test('conflicting repeated specifications are surfaced and excluded from accepted facts',()=>{
 const p=parseAmazonHtml('<span id="productTitle">Chair</span><div id="feature-bullets"><ul><li><span class="a-list-item">Foldable canopy</span></li></ul></div><div id="prodDetails"><table><tr><th>Weight</th><td>2kg</td></tr><tr><th>Weight</th><td>9kg</td></tr></table></div>','B0CXT9RSGQ');
 assert.equal(p.conflicts.length,1);assert.deepEqual(p.conflicts[0].values,['2kg','9kg']);
 assert.equal(p.specs.Weight,undefined);assert.ok(!p.evidence.some(e=>e.field==='specs.Weight'));
});
test('struck-through prices are never current prices',()=>{
 const p=parseAmazonHtml('<span id="productTitle">Chair</span><div id="corePriceDisplay_desktop_feature_div"><span class="a-price a-text-price"><span class="a-offscreen">$99.99</span></span><span class="a-price"><span class="a-offscreen">$59.99</span></span></div>','B0CXT9RSGQ');
 assert.equal(p.price,'$59.99');
});
test('opposing weight values across description and specifications cannot both become facts',()=>{
 const p=enrichProduct({title:'Chair',features:['Item weight: 2 kg','Foldable canopy'],specs:{Weight:'8 kg'}});
 assert.ok(p.conflicts.length);assert.equal(p.specs.Weight,undefined);
 assert.ok(!p.features.includes('Item weight: 2 kg'));
 assert.ok(p.conflicts.some(c=>c.values.some(v=>v.includes('2 kg'))&&c.values.some(v=>v.includes('8 kg'))));
});

test('Sorry board game is product content while real error pages stay rejected',async()=>{
 const title='Sorry! Board Game for Kids Ages 6 and Up; Classic Hasbro Board Game';
 const html=`<span id="productTitle">${title}</span><input id="ASIN" value="B076HK9H7Z"><div id="feature-bullets"><ul><li><span class="a-list-item">Each player gets four pawns. First player home wins.</span></li></ul></div>`;
 const product=await fetchAmazonProduct('https://www.amazon.com/dp/B076HK9H7Z','B076HK9H7Z',{
  adapters:[{name:'node',fetch:async()=>({status:200,html})}]
 });
 assert.equal(product.title,title);
 assert.equal(product.source.identity.status,'verified');
 const markdown=`Title: Amazon.com: ${title}\n\nMarkdown Content:\n# ${title}\n\nAbout this item\n- Each player gets four pawns. First player home wins.`;
 assert.equal(parseJinaMarkdown(markdown,'B076HK9H7Z').title,title);
 for(const errorTitle of ['Sorry! Something went wrong!','Sorry, we could not find that page','Robot Check','Page Not Found','Amazon.com']){
  await assert.rejects(fetchAmazonProduct('https://www.amazon.com/dp/B076HK9H7Z','B076HK9H7Z',{
   adapters:[{name:'node',fetch:async()=>({status:200,html:html.replace(title,errorTitle)})}]
  }));
 }
});

test('access verification and insufficient data remain actionable after fallback failure',async()=>{
 const url='https://www.amazon.com/dp/B0CXT9RSGQ';
 await assert.rejects(fetchAmazonProduct(url,'B0CXT9RSGQ',{adapters:[
  {name:'node',fetch:async()=>({status:200,html:'<title>Robot Check</title><form action="validateCaptcha"></form>'})},
  {name:'curl',fetch:async()=>({status:503,html:'Unavailable'})},
  {name:'jina',fetch:async()=>{throw new Error('fetch failed');}}
 ]}),error=>error.code==='ROBOT_CHECK'&&error.attempts[0].code==='ROBOT_CHECK'&&error.attempts.length===3);
 await assert.rejects(fetchAmazonProduct(url,'B0CXT9RSGQ',{adapters:[
  {name:'node',fetch:async()=>({status:200,html:'<span id="productTitle">Chair without usable features</span>'})}
 ]}),error=>error.code==='INSUFFICIENT_DATA');
});
