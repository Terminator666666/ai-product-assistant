const MISSING = '页面未提供';
const {extractQuantities}=require('./contentQuality');
const {attachReviewEvidence,normalizeReviewImport}=require('./reviewEvidence');
const clean = value => String(value ?? '').replace(/[\u200b-\u200f\uFEFF]/g, '').replace(/\s+/g, ' ').trim();

function enrichProduct(input, options = {}) {
  const source = {
    type: options.type || input.source?.type || 'amazon_html',
    url: options.url || input.source?.url || '',
    fetchedAt: input.source?.fetchedAt || new Date().toISOString(),
    channel: options.channel || input.source?.channel || 'page',
    attempts: input.source?.attempts || [],
    ...((options.identity||input.source?.identity)?{identity:options.identity||input.source.identity}:{})
  };
  const product = {
    ...input, title: clean(input.title), category: clean(input.category) || MISSING,
    price: clean(input.price) || MISSING, imageUrl: clean(input.imageUrl),
    features: [...new Set((input.features || []).map(clean).filter(Boolean))].slice(0, 20),
    specs: Object.fromEntries(Object.entries(input.specs || {}).map(([k,v]) => [clean(k), clean(v)]).filter(([k,v])=>k&&v).slice(0,80)),
    source, warnings: [...(input.warnings || [])], conflicts: [...(input.conflicts || [])]
  };
  // Only compare explicit like-for-like attributes across independent fields.
  // Ranges and unlabeled multi-axis dimensions are kept for manual review.
  const numericFields=[...product.features.map((text,i)=>({field:`features.${i}`,text})),
    ...Object.entries(product.specs).map(([key,value])=>({field:`specs.${key}`,text:`${key}: ${value}`}))];
  const groups=new Map();
  for(const row of numericFields){
    const quantities=extractQuantities(row.text).filter(q=>['weight','capacity','width','height','depth','thickness'].includes(q.attribute));
    if(quantities.length!==1)continue;
    const q=quantities[0],key=q.attribute+':'+q.dimension;
    if(!groups.has(key))groups.set(key,[]);
    groups.get(key).push({...row,...q});
  }
  const excluded=new Set();
  for(const [attribute,rows]of groups){
    if(rows.length<2||rows.every(r=>Math.abs(r.value-rows[0].value)<=Math.max(.01,rows[0].value*.005)))continue;
    product.conflicts.push({field:attribute,values:rows.map(r=>r.text),detail:'描述与规格中的同一属性数值不同，已排除争议字段；请核对商品及变体。'});
    rows.forEach(row=>excluded.add(row.field));
  }
  product.features=product.features.filter((_,i)=>!excluded.has(`features.${i}`));
  for(const key of Object.keys(product.specs))if(excluded.has(`specs.${key}`))delete product.specs[key];
  const evidence = [];
  function add(field, label, text, location) {
    if (!text || text.startsWith(MISSING)) return;
    evidence.push({ id: `F${evidence.length + 1}`, field, label, text,
      sourceType: source.type === 'manual' ? 'manual' : field.startsWith('specs.') ? 'page_specification' : 'seller_description',
      sourceUrl: source.url, location });
  }
  add('title', '商品标题', product.title, '商品标题');
  add('category', '页面品类', product.category, '类目导航');
  add('price', '页面显示价格', product.price, '商品价格区域');
  product.features.forEach((text, i)=>add(`features.${i}`, `功能描述 ${i+1}`, text, '商品功能区域'));
  Object.entries(product.specs).forEach(([k,v])=>add(`specs.${k}`, k, `${k}: ${v}`, '商品规格区域'));
  product.evidence = evidence;
  if (product.price.startsWith(MISSING)) product.warnings.push('页面未提供可确认的当前价格；保留原币种，不补造价格。');
  if (source.type === 'manual') product.warnings.push('本次依据用户补充资料，未将其视为自动采集或独立实测。');
  if(source.identity?.status==='unverified')product.warnings.push(source.identity.detail||'页面未提供可核对的商品身份，请核对具体变体。');
  product.warnings = [...new Set(product.warnings)];
  const reviews=input.reviews?.length?normalizeReviewImport({asin:product.asin,items:input.reviews},product.asin,source.url||`https://www.amazon.com/dp/${product.asin}`):[];
  return attachReviewEvidence(product,reviews);
}

function isUnavailableProductTitle(value) {
  const title=clean(value).replace(/^Amazon\.[a-z.]+\s*:\s*/i,'').replace(/\s*:\s*Amazon\.[a-z.]+.*$/i,'');
  // Product names can contain words like “Sorry!”. Reject known service-page
  // phrases, not an arbitrary prefix that can also be a legitimate brand/game.
  return /^(?:sorry[!.\s]*|robot check[!.\s]*|page not found[!.\s]*|amazon(?:\.[a-z.]+)?[.:\s]*)$/i.test(title)
    || /^(?:sorry[!,.\s]*)?(?:something went wrong|we (?:could not|couldn't|cannot|can't) (?:find|complete|process)|access denied|service unavailable|amazon sign.in)(?:\b|[!.])/i.test(title);
}

function assertUsableProduct(product) {
  if (!product.title || isUnavailableProductTitle(product.title) ||
      (!product.features?.length && !Object.keys(product.specs || {}).length)) {
    const error = new Error('商品资料不足，无法进行有依据的分析。请重试或补充商品标题与功能描述。');
    error.code = 'INSUFFICIENT_DATA';
    throw error;
  }
}

module.exports = { enrichProduct, assertUsableProduct, isUnavailableProductTitle, MISSING, clean };
