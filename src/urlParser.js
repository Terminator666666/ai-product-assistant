const ALLOWED_AMAZON_HOSTS = /(?:^|\.)amazon\.(com|co\.uk|co\.jp|de|ca|fr|it|es|com\.au|sg|in|com\.mx|com\.br|nl|se|pl|com\.be|ie|ae|sa|com\.tr|eg|co\.za)$/i;
const ASIN_PATH_REGEX = /(?:\/dp\/|\/gp\/product\/|\/gp\/aw\/d\/|\/product\/)([A-Za-z0-9]{10})(?:[/?#]|$)/i;
const VARIANT_PARAMS = ['th', 'psc', 'variation', 'variant'];

function parseAmazonUrl(rawInput) {
  if (typeof rawInput !== 'string') {
    throw new Error('请输入有效的 Amazon 商品链接');
  }

  // 清除复制 PDF 或多行文本时混入的空白与换行符
  let cleaned = rawInput.replace(/[\s\u200b-\u200f\uFEFF]+/g, '');
  if (!cleaned) {
    throw new Error('请输入 Amazon 商品链接');
  }

  if (/^(?:www\.)?amazon\./i.test(cleaned)) {
    cleaned = `https://${cleaned}`;
  }

  let urlObj;
  try {
    urlObj = new URL(cleaned);
  } catch {
    throw new Error('链接格式无效，请输入完整的 http/https Amazon 商品链接');
  }

  if (urlObj.protocol !== 'http:' && urlObj.protocol !== 'https:') {
    throw new Error('仅支持 http 或 https 协议的 Amazon 商品链接');
  }

  const hostname = urlObj.hostname.toLowerCase();
  const hostMatch = hostname.match(ALLOWED_AMAZON_HOSTS);
  if (!hostMatch) {
    throw new Error('仅支持官方 Amazon 站点商品链接（如 amazon.com）');
  }

  const asinMatch = urlObj.pathname.match(ASIN_PATH_REGEX);
  if (!asinMatch) {
    throw new Error('未在链接中识别到有效 10 位商品编号（支持 /dp/ 或 /gp/product/ 链接）');
  }

  const asin = asinMatch[1].toUpperCase();
  const tld = hostMatch[1].toLowerCase();
  const domain = `www.amazon.${tld}`;
  const canonicalUrl = new URL(`https://${domain}/dp/${asin}`);
  for (const name of VARIANT_PARAMS) {
    const value = urlObj.searchParams.get(name);
    if (value) canonicalUrl.searchParams.set(name, value);
  }
  return {
    asin,
    domain,
    canonicalUrl: canonicalUrl.href
  };
}

module.exports = { parseAmazonUrl };
