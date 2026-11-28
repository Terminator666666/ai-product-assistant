// Register candidates before testing destination product pages. No model calls.
const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const cheerio = require('cheerio');
const { parseAmazonUrl } = require('../src/urlParser');

const directory = path.resolve(__dirname, '../docs/validation');
const destination = path.join(directory, 'expanded-links-manifest.json');
const sources = [
  ['B00004OCNS', '厨房手工具'], ['B00004OCKR', '厨房备餐'],
  ['B00D8STBHY', '桌面游戏'], ['B077SNC4WP', '便携音频'],
  ['B003USJTYK', '家居电器'], ['B01M4MCUAF', '皮肤护理'],
  ['B0CXT9RSGQ', '户外休闲'], ['B003ELVLKU', '电脑外设'],
  ['B00NHQFA1I', '创意玩具'], ['B000MD65L0', '饮水与出行'],
  ['B00006IFHD', '宠物用品候选'], ['B003OEEG2Q', '运动用品候选']
];
const excluded = new Set(['B09B8V1LZ3', 'B0CXT9RSGQ', 'B00004OCIP', 'B003ELVLKU', 'B00NHQFA1I', 'B00TTD9BRC']);
for (const file of ['collection-manifest.json', 'collection-discovered-manifest.json']) {
  for (const sample of JSON.parse(fs.readFileSync(path.join(directory, file))).samples) excluded.add(sample.asin);
}

(async () => {
  if (fs.existsSync(destination)) throw new Error('Manifest already registered; do not overwrite a tested cohort');
  const report = { registeredAt: null, sourceSelectionAt: new Date().toISOString(),
    selection: 'Twelve fixed source ASINs. First five new distinct Amazon.com product links with product labels per source, in HTML DOM order. Excludes the previous 60 candidates and six full-generation products. Source group is not an independently verified product category. Destination pages are not tested before this manifest is locked.',
    bias: 'Recommendation links favor currently related/accessible listings. Cross-market candidates use known ASINs but availability in that market is unverified. No claim of random market sampling.',
    sources: [], samples: [], workflowIds: [] };
  const fetched = [];
  for (let i = 0; i < sources.length; i += 2) {
    const batch = await Promise.allSettled(sources.slice(i, i + 2).map(async ([asin, group]) => {
      const sourceUrl = `https://www.amazon.com/dp/${asin}`;
      const started = Date.now();
      try {
        const response = await fetch(sourceUrl, { signal: AbortSignal.timeout(20_000), headers: {
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
          'Accept-Language': 'en-US,en;q=0.9' } });
        const html = await response.text();
        if (Buffer.byteLength(html) > 12 * 1024 * 1024) throw new Error('Source exceeds size limit');
        const $ = cheerio.load(html);
        const title = $('#productTitle').text().replace(/\s+/g, ' ').trim();
        const links = [];
        $('a[href*="/dp/"]').each((_, node) => {
          const anchor = $(node);
          const label = (anchor.find('.a-truncate-full, .p13n-sc-truncate-desktop-type2, .a-size-base-plus').first().text()
            || anchor.attr('title') || anchor.find('img').attr('alt') || anchor.text()).replace(/\s+/g, ' ').trim();
          if (label.length < 12 || label.length > 1200) return;
          try {
            const parsed = parseAmazonUrl(new URL(anchor.attr('href'), sourceUrl).href);
            if (new URL(parsed.canonicalUrl).hostname !== 'www.amazon.com') return;
            links.push({ asin: parsed.asin, label: label.slice(0, 400), anchorPath: new URL(anchor.attr('href'), sourceUrl).pathname });
          } catch { /* Non-product links, ads and redirectors do not qualify. */ }
        });
        return { sourceUrl, group, title, status: response.status, elapsedMs: Date.now() - started,
          fetchedAt: new Date().toISOString(), sha256: createHash('sha256').update(html).digest('hex'), links };
      } catch (error) {
        return { sourceUrl, group, elapsedMs: Date.now() - started,
          error: error.cause?.code || error.code || error.name, links: [] };
      }
    }));
    for (const item of batch) {
      if (item.status === 'rejected') throw item.reason;
      fetched.push(item.value);
      console.log(JSON.stringify({ source: item.value.sourceUrl, status: item.value.status,
        title: item.value.title, links: item.value.links.length, error: item.value.error }));
    }
  }
  // Select in source order, not completion order; keep failed source discoveries.
  for (const source of fetched) {
    const { links, ...record } = source;
    report.sources.push(record);
    let selected = 0;
    if (!source.title || source.status !== 200) continue;
    for (const link of links) {
      if (excluded.has(link.asin)) continue;
      excluded.add(link.asin);
      report.samples.push({ id: `new-${String(report.samples.length + 1).padStart(2, '0')}`,
        asin: link.asin, group: source.group, cohort: 'new_recommendation',
        url: `https://www.amazon.com/dp/${link.asin}`, discovery: { sourceUrl: source.sourceUrl,
          fetchedAt: source.fetchedAt, anchorPath: link.anchorPath, label: link.label } });
      if (++selected === 5) break;
    }
  }
  // Deliberately include regional availability uncertainty instead of relabeling
  // parser acceptance as successful cross-market collection.
  for (const marketplace of ['www.amazon.co.uk', 'www.amazon.de', 'www.amazon.co.jp', 'www.amazon.ca']) {
    for (const asin of ['B09B8V1LZ3', 'B00004OCIP']) {
      report.samples.push({ id: `market-${report.samples.filter(sample => sample.cohort === 'cross_market_candidate').length + 1}`,
        asin, url: `https://${marketplace}/dp/${asin}`, group: marketplace,
        cohort: 'cross_market_candidate', discovery: { note: 'Known Amazon.com ASIN; not prescreened for regional listing or availability' } });
    }
  }
  const groups = [...new Set(report.samples.filter(sample => sample.cohort === 'new_recommendation').map(sample => sample.group))];
  const selectedWorkflow = [];
  for (let round = 0; selectedWorkflow.length < 12; round++) {
    let added = false;
    for (const group of groups) {
      const sample = report.samples.filter(item => item.group === group && item.cohort === 'new_recommendation')[round];
      if (sample) { selectedWorkflow.push(sample.id); added = true; }
      if (selectedWorkflow.length === 12) break;
    }
    if (!added) break;
  }
  report.workflowIds = selectedWorkflow;
  report.workflowSelection = 'Up to twelve new candidates: first entry per source group in fixed group order, then second entries if necessary. Selected before any collection result; failures remain in the denominator.';
  report.registeredAt = new Date().toISOString();
  fs.writeFileSync(destination, JSON.stringify(report, null, 2) + '\n', { flag: 'wx' });
  console.log(JSON.stringify({ manifest: destination, newCandidates: report.samples.filter(s => s.cohort === 'new_recommendation').length,
    crossMarketCandidates: 8, workflowIds: report.workflowIds, groups: groups.length }));
})().catch(error => { console.error(error.message); process.exitCode = 1; });
