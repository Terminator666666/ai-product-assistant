import { describe, details, el, externalLink, formatDate, items, list, metadata, safeUrl } from './dom.js';
import { icon } from './icons.js';

const sourceNames = {
  amazon_html: 'Amazon 商品页',
  amazon_markdown: 'Amazon 商品页文本',
  page_specification: '页面规格',
  seller_description: '商家页面描述',
  manual: '用户补充资料',
  user_review_import: '用户导入评论'
};

const identityLabels = {
  verified: '页面 ASIN 与请求一致',
  unverified: '未能从页面确认 ASIN'
};

const themeLabels = { positive: '好评主题', concern: '使用顾虑', request: '改进建议' };

function reviewDetails(task) {
  const raw = task.rawProduct;
  const analysis = task.result?.reviewAnalysis;
  const summary = analysis?.status === 'analyzed' ? analysis : raw?.reviewMetadata;
  if (!summary?.sampleSize) {
    return el('p', { class: 'muted' }, analysis?.detail || '还没有导入这个商品的评论。');
  }
  const reviews = items(raw?.reviews);
  const datedCount = reviews.filter(review => review.date).length;
  const period = summary.dateRange;
  const range = period && period.from !== period.to ? `${period.from} 至 ${period.to}` : period?.from;
  const themes = items(analysis?.themes);
  return el('div', {},
    el('p', { class: 'muted' }, '这里只分析你导入的评论，未核实来源或购买身份，也不能据此判断全部买家的评价。'),
    metadata([
      ['导入样本', `${summary.sampleSize} 条`],
      ['评分覆盖', `${summary.ratedCount} 条有评分，${summary.sampleSize - summary.ratedCount} 条缺失`],
      ['有评分样本均分', Number.isFinite(summary.averageRating) ? `${summary.averageRating} / 5` : '未提供'],
      ['日期覆盖', `${datedCount} 条有日期，${summary.sampleSize - datedCount} 条缺失`],
      ['已知日期范围', range]
    ]),
    ...themes.map(theme => details(`${themeLabels[theme.type] || '评论主题'} · ${theme.label}（${theme.count} 条）`,
      list(theme.quotes, quote => el('li', {},
        el('span', { class: 'muted' }, quote.reviewId),
        el('blockquote', { class: 'review-quote' }, quote.text),
        externalLink(quote.sourceUrl, '查看用户提供的评论来源'))))),
    themes.length ? null : el('p', { class: 'muted' }, analysis?.detail || '暂无评论主题。'));
}

export function productHero(task) {
  const raw = task.rawProduct || {};
  const info = task.result?.productInfo;
  const title = raw.title || info?.name || task.asin || '商品分析';
  const translation = info?.translatedName?.trim();
  const source = raw.source || {};
  const url = safeUrl(source.url || task.canonicalUrl);
  const sourceLabel = sourceNames[source.type] || '来源未提供';
  const imageUrl = safeUrl(raw.imageUrl);
  const image = imageUrl && el('img', {
    src: imageUrl.href, alt: '商品主图', referrerpolicy: 'no-referrer', decoding: 'async'
  });
  const imageFrame = el('div', { class: 'product-image' }, image || icon('box'));
  if (!image) {
    imageFrame.setAttribute('role', 'img');
    imageFrame.setAttribute('aria-label', '本次暂无商品图片');
  }
  image?.addEventListener?.('error', () => {
    imageFrame.replaceChildren(icon('box'));
    imageFrame.setAttribute('role', 'img');
    imageFrame.setAttribute('aria-label', '商品图片暂时无法加载');
  });
  const headline = el('h2', { id: 'result-title', tabindex: '-1' }, title);
  const time = formatDate(source.fetchedAt);
  const sourceSite = source.type === 'manual' ? '' : url?.hostname;
  const sourceLine = el('p', { class: 'muted' },
    sourceSite ? externalLink(url.href, sourceSite) : sourceLabel, time ? ` · ${time}` : '');
  const positioning = task.result?.productAnalysis?.positioning;
  return el('header', { class: 'result-hero' }, imageFrame,
    el('div', {}, headline,
      translation && translation !== title ? el('p', { class: 'muted' }, `译名 · ${translation}`) : null,
      sourceLine, positioning ? el('p', {}, positioning) : null));
}

function evidenceItem(item) {
  const isReview = item.sourceType === 'user_review_import';
  const link = externalLink(item.sourceUrl, isReview ? '查看用户提供的评论来源' : '查看原始页面');
  return el('li', {},
    el('strong', {}, item.label || item.field || '商品资料'),
    el('p', { class: isReview ? 'review-evidence' : null }, item.text),
    el('p', { class: 'muted' }, [sourceNames[item.sourceType] || '', isReview ? item.id : '', item.location].filter(Boolean).join(' · ')),
    link || null
  );
}

export function linkedEvidence(ids, raw) {
  const matches = items(raw?.evidence).filter(item => items(ids).includes(item.id));
  return matches.length ? details(`查看依据（${matches.length}）`, list(matches, evidenceItem)) : null;
}

export function productDetails(task) {
  const raw = task.rawProduct || {};
  const source = raw.source || {};
  const info = task.result?.productInfo || {};
  const vision = task.result?.vision;
  const observations = items(vision?.observations).map(item => item?.observation).filter(Boolean);
  const hasObservations = vision?.status === 'analyzed' && observations.length > 0;
  const section = el('section', { class: 'work-section', 'aria-labelledby': 'product-title' },
    el('div', { class: 'section-head' }, el('h2', { id: 'product-title' }, '商品资料')),
    metadata([
      ['原始标题', raw.title],
      ['类目', raw.category || info.category],
      ['页面价格', raw.price],
      ['ASIN', raw.asin || task.asin],
      ...(identityLabels[source.identity?.status] ? [['商品身份', identityLabels[source.identity.status]]] : []),
      ['资料来源', sourceNames[source.type]],
      ['获取时间', formatDate(source.fetchedAt)]
    ])
  );
  const spec = Object.entries(raw.specs || {}).map(([label, value]) => `${label}：${describe(value)}`);
  const facts = items(raw.features);
  const evidence = items(raw.evidence);
  const warnings = items(raw.warnings);
  const conflicts = [...items(raw.conflicts), ...items(vision?.conflicts)];
  section.append(
    details('规格与页面描述',
      el('h3', {}, '规格'), spec.length ? list(spec) : el('p', { class: 'muted' }, '规格未提供'),
      el('h3', {}, source.type === 'manual' ? '用户补充描述' : '页面描述'),
      facts.length ? list(facts) : el('p', { class: 'muted' }, '商品描述未提供')),
    details(`来源证据（${evidence.length}）`, evidence.length
      ? el('ul', { class: 'entry-list' }, ...evidence.map(evidenceItem))
      : el('p', { class: 'muted' }, '本次没有可展开的证据。')),
    issues('资料提示', warnings),
    issues('来源冲突', conflicts),
    details('图片与评论',
      el('h3', {}, '图片观察'),
      hasObservations ? el('p', { class: 'muted' }, '以下内容来自商品主图，只说明可见外观，不证明性能。') : null,
      hasObservations ? list(observations) : null,
      hasObservations ? externalLink(raw.imageUrl, '查看商品主图') : null,
      hasObservations ? null : el('p', { class: 'muted' }, vision?.status === 'analyzed'
        ? '本次没有图片观察记录。'
        : vision?.reason ? `本次未进行图片理解。 ${vision.reason}` : '本次未进行图片理解。'),
      el('h3', {}, '评论资料'),
      reviewDetails(task))
  );
  return section;
}

function issues(label, values) {
  const panel = details(values.length ? `${label}（${values.length}）` : label,
    values.length ? list(values) : el('p', { class: 'muted' }, '当前资料无此记录。'));
  panel.open = values.length > 0;
  return panel;
}
