const { execFile } = require('child_process');
const cheerio = require('cheerio');
const { enrichProduct, assertUsableProduct, isUnavailableProductTitle } = require('./productEvidence');
const { parseAmazonUrl } = require('./urlParser');

const MAX_RESPONSE_BYTES = 12 * 1024 * 1024;
const PRODUCT_DETAIL_ROWS = '#prodDetails table tr, #productDetails_techSpec_section_1 tr, #productDetails_detailBullets_sections1 tr';
const IDENTITY_MISMATCH = 'PRODUCT_IDENTITY_MISMATCH';

const USER_AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

function cleanText(str) {
  return (str || '').replace(/[\u200e\u200f]/g, '').replace(/\s+/g, ' ').trim();
}

function isCaptchaHtml(html) {
  return /validateCaptcha|Robot Check|api-services-support@amazon\.com/i.test(html || '');
}

function checkIdentity(asin, observations) {
  const requestedAsin = cleanText(asin).toUpperCase();
  const valid = observations.map(({ value, method }) => ({
    observedAsin: cleanText(value).toUpperCase(), method
  })).filter(({ observedAsin }) => /^[A-Z0-9]{10}$/.test(observedAsin));
  if (valid.some(({ observedAsin }) => observedAsin !== requestedAsin)) {
    const observed = [...new Set(valid.map(({ observedAsin }) => observedAsin))].join('、');
    const error = new Error('商品页面识别到 ' + observed + '，与请求的 ' + requestedAsin + ' 不一致。请核对所选商品变体。');
    error.code = IDENTITY_MISMATCH;
    throw error;
  }
  if (valid.length) {
    return { status: 'verified', requestedAsin, ...valid[0], detail: '页面商品编号与请求一致。' };
  }
  return {
    status: 'unverified', requestedAsin, observedAsin: null, method: null,
    detail: '页面未提供可核对的商品编号，请核对所选商品及变体。'
  };
}

function extractHtmlIdentity($, asin) {
  const observations = [];
  const purchaseControls = '#addToCart, #addToCart_feature_div, #buybox, #desktop_buybox, #desktop_qualifiedBuyBox, #mobile_buybox, #buyNow, #buyNow_feature_div';
  const recommendations = '#similarities_feature_div, #sims-feature, #sp_detail, #purchase-sims-feature';
  $('input#ASIN, input[type="hidden"][name="ASIN" i]').each((_, input) => {
    const field = $(input);
    if (field.closest(recommendations).length) return;
    if (field.is('#ASIN') || field.closest(purchaseControls).length) {
      observations.push({ value: field.attr('value'), method: 'selected_input' });
    }
  });
  const hasSelectedAsin = observations.some(({ value }) => /^[A-Z0-9]{10}$/i.test(cleanText(value)));
  $(PRODUCT_DETAIL_ROWS).each((_, row) => {
    const cells = $(row).children('th, td');
    if (cells.length === 2 && /^ASIN\s*[:：]?$/i.test(cleanText(cells.eq(0).text()))) {
      observations.push({ value: cells.eq(1).text(), method: 'product_details' });
    }
  });
  $('#detailBullets_feature_div li').each((_, item) => {
    const match = cleanText($(item).text()).match(/^ASIN\s*[:：]\s*([A-Z0-9]{10})$/i);
    if (match) observations.push({ value: match[1], method: 'product_details' });
  });

  // A variant page can use the parent ASIN in its canonical link.
  if (!hasSelectedAsin) {
    $('head link[rel~="canonical" i]').each((_, link) => {
      try {
        const url = new URL($(link).attr('href'), 'https://www.amazon.com');
        observations.push({ value: parseAmazonUrl(url.href).asin, method: 'canonical_link' });
      } catch {
        // Ignore invalid or non-Amazon canonical URLs.
      }
    });
  }
  return checkIdentity(asin, observations);
}

function extractPrice($) {
  const selectors = [
    '#corePriceDisplay_desktop_feature_div .a-price .a-offscreen',
    '#corePrice_feature_div .a-price .a-offscreen',
    '#corePrice_desktop .a-price .a-offscreen',
    '#apex_desktop .a-price .a-offscreen',
    '.reinventPricePriceToPayMargin .a-offscreen',
    '#priceblock_ourprice',
    '#priceblock_dealprice'
  ];

  for (const selector of selectors) {
    const text = cleanText($(selector).filter((_,el)=>!$(el).closest('.a-text-price').length).first().text());
    if (text && /\d/.test(text)) return text;
  }

  const availabilityText = cleanText($('#availability').text());
  if (/currently unavailable/i.test(availabilityText)) {
    return '页面未提供（暂无货）';
  }
  return '页面未提供';
}

function extractMainImage($) {
  const imgEl = $('#landingImage, #imgBlkFront').first();
  const hiRes = cleanText(imgEl.attr('data-old-hires'));
  if (hiRes && /^https?:\/\//i.test(hiRes)) return hiRes;

  const dynRaw = imgEl.attr('data-a-dynamic-image');
  if (dynRaw) {
    try {
      const urls = Object.keys(JSON.parse(dynRaw));
      if (urls.length > 0 && /^https?:\/\//i.test(urls[0])) return urls[0];
    } catch {
      // 忽略动态图 JSON 解析异常，继续降级
    }
  }

  const src = cleanText(imgEl.attr('src')) || cleanText($('meta[property="og:image"]').attr('content'));
  return /^https?:\/\//i.test(src) ? src : '';
}

function addSpecification(specs, conflicts, key, val) {
  const existing=conflicts.find(c=>c.field===`specs.${key}`);
  if(existing){if(!existing.values.includes(val))existing.values.push(val);return;}
  if(Object.hasOwn(specs,key)&&specs[key]!==val){
    conflicts.push({field:`specs.${key}`,values:[specs[key],val],detail:`${key} 在页面出现不同值，已排除出确定规格；使用前请核对商品变体。`});
    delete specs[key];
  }else specs[key]=val;
}

function extractSpecs($, conflicts) {
  const specs = {};
  const addSpec = (k, v) => {
    const key = cleanText(k).replace(/:$/, '');
    const val = cleanText(v);
    if (key && val && key.length <= 60 && val.length <= 240) {
      addSpecification(specs,conflicts,key,val);
    }
  };

  $('#productOverview_feature_div table tr, #tech table tr').each((_, tr) => {
    const cells = $(tr).find('th, td');
    if (cells.length === 2) {
      addSpec($(cells[0]).text(), $(cells[1]).text());
    }
  });

  $(PRODUCT_DETAIL_ROWS).each((_, tr) => {
    addSpec($(tr).find('th').first().text(), $(tr).find('td').first().text());
  });

  $('#detailBullets_feature_div li').each((_, li) => {
    const raw = cleanText($(li).text());
    const idx = raw.indexOf(':');
    if (idx > 0) addSpec(raw.slice(0, idx), raw.slice(idx + 1));
  });

  return specs;
}

function parseAmazonHtml(html, asin) {
  if (!html || typeof html !== 'string') {
    throw new Error('商品页面内容为空');
  }
  if (isCaptchaHtml(html)) {
    throw Object.assign(new Error('触发 Amazon 访问验证，暂时无法自动获取该页面，可粘贴商品文本继续分析'),{code:'ROBOT_CHECK'});
  }

  const $ = cheerio.load(html);
  $('script, style, noscript').remove();
  const identity = extractHtmlIdentity($, asin);

  const title = cleanText($('#productTitle').first().text());
  if (!title) {
    throw new Error('未能从页面提取到商品标题，商品可能已下架或页面结构异常');
  }

  const categories = [];
  $('#wayfinding-breadcrumbs_feature_div ul li a').each((_, el) => {
    const item = cleanText($(el).text());
    if (item) categories.push(item);
  });

  const features = [];
  $('#feature-bullets ul li span.a-list-item, #productFactsDesktopExpander ul li span.a-list-item').each((_, el) => {
    const text = cleanText($(el).text());
    if (text && !/make sure this fits/i.test(text) && !features.includes(text)) {
      features.push(text);
    }
  });

  const conflicts=[];
  const specs=extractSpecs($,conflicts);
  return enrichProduct({
    asin,
    title,
    category: categories.length > 0 ? categories.join(' > ') : '页面未提供',
    price: extractPrice($),
    imageUrl: extractMainImage($),
    features,
    specs, conflicts
  }, { identity });
}

function parseJinaMarkdown(md, asin) {
  const text = String(md || '').trim();
  if (!text || /Robot Check|Enter the characters you see below/i.test(text)) {
    throw Object.assign(new Error('触发 Amazon 访问验证，暂时无法自动获取该页面'),{code:'ROBOT_CHECK'});
  }
  const titleMatch = text.match(/^Title:\s*(.+)$/m);
  const rawTitle = cleanText(titleMatch ? titleMatch[1].replace(/^Amazon\.[a-z.]+\s*:\s*/i, '').replace(/\s*:\s*Amazon\.[a-z.]+.*$/i, '') : '');
  if (!rawTitle || isUnavailableProductTitle(rawTitle)) {
    throw new Error('商品不存在或暂时无法获取商品详情');
  }
  // Only accept a price explicitly labelled in the product section. Navigation,
  // shipping thresholds and recommended-product prices are not current offers.
  const content = text.split(/Markdown Content:\s*/i).at(-1);
  const headingAt = content.search(/^#{1,3}\s+\S/m);
  const body = (headingAt >= 0 ? content.slice(headingAt) : content).split(/\n(?:#{1,4}\s*)?(?:Customers also|Frequently bought|Products related|Sponsored products|Customer reviews)/i)[0];
  const observations = [];
  let inProduct = false;
  for (const line of body.split('\n')) {
    const heading = line.match(/^#{1,6}\s+(.+?)\s*#*\s*$/)?.[1];
    const section = cleanText(heading || line).replace(/^\*\*|\*\*$/g, '');
    if (section.toLowerCase() === rawTitle.toLowerCase() ||
        /^(?:Product (?:information|details)|Technical Details|Additional Information|商品信息|商品详情)$/i.test(section)) {
      inProduct = true;
    } else if (heading && /^(?:Navigation|Departments|Related|Recommended|Compare|Sponsored|More from)/i.test(section)) {
      inProduct = false;
    }
    if (!inProduct) continue;
    const match = line.match(/^\s*(?:[-*]\s+)?(?:\*\*)?ASIN(?:\*\*)?\s*[:：](?:\*\*)?\s*([A-Z0-9]{10})\s*$/i)
      || line.match(/^\s*\|\s*(?:\*\*)?ASIN(?:\*\*)?\s*\|\s*([A-Z0-9]{10})\s*\|\s*$/i);
    if (match) observations.push({ value: match[1], method: 'markdown_product_details' });
  }
  const identity = checkIdentity(asin, observations);
  const priceMatch = body.match(/^(?:\*\*)?(?:Price|Current price|Deal price|Sale price|价格|售价)\s*[:：](?:\*\*)?\s*((?:(?:US|CA|AU)?\$|€|£|¥|₹)\s*[\d,]+(?:[.,]\d{1,2})?)/im);
  const imgMatch = text.match(/!\[[^\]]*\]\((https:\/\/m\.media-amazon\.com\/images\/I\/[^)\s]+)\)/);
  const featureBlock = body.match(/(?:About this item|Product features|关于此商品)\s*\n([\s\S]*?)(?=\n(?:#{1,5}\s+|Product (?:information|details|description)|Technical Details|Customer|Frequently|\S[^\n]+\n[-=]{3,})|$)/i)?.[1] || '';
  const bullets = featureBlock
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => /^[*•-]\s+\S/.test(l))
    .map((l) => cleanText(l.replace(/^[*•-]\s+/, '')))
    .filter((l) => l.length > 15 && l.length < 400)
    .slice(0, 10);

  const specs = {}, conflicts=[];
  for (const line of body.split('\n')) {
    const match = line.match(/^\|\s*([^|]{2,60})\s*\|\s*([^|]{1,240})\s*\|$/);
    if (match && !/^[-:\s]+$/.test(match[1]) && !/^(?:price|shipping|product|feature)$/i.test(match[1].trim())) addSpecification(specs,conflicts,cleanText(match[1]),cleanText(match[2]));
  }

  return enrichProduct({
    asin,
    title: rawTitle,
    category: '页面未提供',
    price: priceMatch ? priceMatch[1] : '页面未提供',
    imageUrl: imgMatch ? imgMatch[1] : '',
    features: bullets,
    specs, conflicts
  }, { type: 'amazon_markdown', channel: 'jina', identity });
}

function buildManualProduct(manualText, asin) {
  const lines = String(manualText || '').split('\n').map(cleanText).filter(Boolean);
  if (lines.length === 0) throw new Error('补充的商品文本为空');
  const explicitPrice=lines.find(line=>/^(?:Price|Current price|Sale price|价格|售价)\s*[:：]/i.test(line));
  const priceLine=explicitPrice || (!/shipping|delivery|运费|包邮|满\s*\d/i.test(lines[0])?lines[0]:'');
  return enrichProduct({
    asin,
    title: lines[0].slice(0, 200),
    category: '手动补充文本',
    price: (priceLine.match(/(?:(?:US|CA|AU)?\$|¥|€|£|₹)\s*\d+(?:[.,]\d{1,2})?/) || ['页面未提供'])[0],
    imageUrl: '',
    features: lines.slice(1, 12),
    specs: {}
  }, { type: 'manual', channel: 'manual' });
}

function fetchViaCurl(canonicalUrl, signal) {
  return new Promise((resolve, reject) => {
    execFile(
      'curl',
      [
        '-s', '-L', '--compressed', '-m', '18',
        '--proto', '=http,https', '--proto-redir', '=http,https',
        '-w', '\n__HTTP_STATUS__:%{http_code}',
        '-A', USER_AGENT,
        '-H', 'Accept-Language: en-US,en;q=0.9',
        canonicalUrl
      ],
      { maxBuffer: MAX_RESPONSE_BYTES + 64, timeout: 20000, signal, windowsHide: true },
      (err, stdout) => {
        if (err) return reject(err);
        const marker = '\n__HTTP_STATUS__:';
        const idx = stdout.lastIndexOf(marker);
        if (idx === -1) return reject(new Error('无法解析请求状态码'));
        const html = stdout.slice(0, idx);
        if (Buffer.byteLength(html) > MAX_RESPONSE_BYTES) return reject(new Error('商品页面超过大小限制'));
        resolve({
          status: Number(stdout.slice(idx + marker.length).trim()),
          html
        });
      }
    );
  });
}

async function readBoundedText(response) {
  if (!response.body) return '';
  const decoder = new TextDecoder();
  const reader = response.body.getReader();
  const chunks = [];
  let bytes = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > MAX_RESPONSE_BYTES) {
        await reader.cancel().catch(() => {});
        throw new Error('商品页面超过大小限制');
      }
      chunks.push(decoder.decode(value, { stream: true }));
    }
    chunks.push(decoder.decode());
    return chunks.join('');
  } finally {
    reader.releaseLock();
  }
}

async function fetchViaNode(canonicalUrl, signal) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15000);
  try {
    const res = await fetch(canonicalUrl, {
      method: 'GET',
      redirect: 'follow',
      signal: signal ? AbortSignal.any([signal, controller.signal]) : controller.signal,
      headers: {
        'User-Agent': USER_AGENT,
        'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        'Accept-Language': 'en-US,en;q=0.9'
      }
    });
    return { status: res.status, html: await readBoundedText(res) };
  } finally {
    clearTimeout(timer);
  }
}

async function fetchViaJina(canonicalUrl, signal) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15000);
  try {
    const res = await fetch(`https://r.jina.ai/${canonicalUrl}`, {
      signal: signal ? AbortSignal.any([signal, controller.signal]) : controller.signal,
      headers: { 'Accept': 'text/plain', 'X-Return-Format': 'markdown' }
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return { status: res.status, markdown: await readBoundedText(res) };
  } finally {
    clearTimeout(timer);
  }
}

async function fetchAmazonProduct(canonicalUrl, asin, options = {}) {
  const adapters = options.adapters || [
    {name:'node',fetch:fetchViaNode}, {name:'curl',fetch:fetchViaCurl}, {name:'jina',fetch:fetchViaJina}
  ];
  const attempts = [];
  let notFound = false;
  let identityMismatch;
  for (const adapter of adapters) {
    options.signal?.throwIfAborted();
    options.onStage?.('fetching', `正在通过${adapter.name === 'jina' ? '备用文本通道' : '页面通道'}获取商品资料`);
    const start = Date.now();
    try {
      const response = await adapter.fetch(canonicalUrl, options.signal);
      if (response.status === 404) { notFound = true; throw new Error('商品页面返回 404'); }
      if (response.status < 200 || response.status >= 300) throw new Error(`HTTP ${response.status}`);
      options.onStage?.('normalizing', '正在识别商品主体并核对资料来源');
      const parsed = response.markdown !== undefined ? parseJinaMarkdown(response.markdown, asin) : parseAmazonHtml(response.html, asin);
      assertUsableProduct(parsed);
      // Missing identity cannot settle a contradiction observed by another channel.
      if (identityMismatch && parsed.source?.identity?.status !== 'verified') {
        const error = new Error('前序通道识别到不同商品，本通道未提供可核对的商品编号，无法消除变体冲突。请核对链接或补充商品资料。');
        error.code = IDENTITY_MISMATCH;
        throw error;
      }
      attempts.push({channel:adapter.name,ok:true,durationMs:Date.now()-start});
      const product = enrichProduct(parsed,{url:canonicalUrl,channel:adapter.name});
      product.source.attempts = attempts;
      return product;
    } catch (err) {
      options.signal?.throwIfAborted();
      if (err.code === IDENTITY_MISMATCH) identityMismatch = err;
      attempts.push({channel:adapter.name,ok:false,durationMs:Date.now()-start,reason:String(err.message).slice(0,180), ...(err.code && {code:err.code})});
    }
  }
  if (identityMismatch) {
    identityMismatch.attempts = attempts;
    throw identityMismatch;
  }
  const robotCheck=attempts.some(attempt=>attempt.code==='ROBOT_CHECK');
  const insufficient=attempts.some(attempt=>attempt.code==='INSUFFICIENT_DATA');
  const error = new Error(notFound ? '商品页面返回 404，其他通道也未取得有效资料。请核对链接或补充商品资料。'
    : robotCheck ? '商城页面要求访问验证，备用通道也未取得有效资料。请稍后重试或补充商品资料。'
      : insufficient ? '页面商品资料不足，备用通道也未取得足够内容。请补充商品标题与功能描述。'
        : '暂时无法取得有效商品资料。请重试，或展开「补充商品资料」继续；已有输入会保留。');
  error.code = notFound ? 'PRODUCT_NOT_FOUND' : robotCheck ? 'ROBOT_CHECK' : insufficient ? 'INSUFFICIENT_DATA' : 'FETCH_FAILED';
  error.attempts = attempts;
  throw error;
}

module.exports = { parseAmazonHtml, parseJinaMarkdown, buildManualProduct, fetchAmazonProduct };
