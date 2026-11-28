import { describe, el, items, list } from './dom.js';
import { linkedEvidence } from './product.js';

export function insights(task) {
  const analysis = task.result?.productAnalysis || {};
  const raw = task.rawProduct;
  const section = el('section', { class: 'work-section', 'aria-labelledby': 'insights-title' },
    el('div', { class: 'section-head' }, el('h2', { id: 'insights-title' }, '商品分析')),
    el('p', { class: 'muted' }, '根据页面资料整理，卖点可展开查看原文。')
  );
  const priorities = items(analysis.prioritizedSellingPoints);
  if (priorities.length) {
    section.append(el('h3', {}, '优先讲的卖点'), el('ul', { class: 'entry-list' },
      ...priorities.map(item => el('li', {},
        el('strong', {}, item.feature),
        el('p', {}, item.benefit),
        item.scenario ? el('p', { class: 'muted' }, `适用场景 · ${item.scenario}`) : null,
        linkedEvidence(item.evidenceIds, raw)
      ))));
  } else if (analysis.sellingPoints) {
    section.append(el('h3', {}, '值得强调的特点'), content(analysis.sellingPoints));
  }
  for (const [label, value] of [
    ['目标用户', analysis.targetUsers],
    ['使用场景', analysis.useScenarios],
    ['可能的使用痛点', analysis.painPoints],
    ['不适用情况', analysis.unsuitableFor]
  ]) {
    if (describe(value)) section.append(el('h3', {}, label), content(value));
  }
  const objections = items(analysis.objections);
  if (objections.length) {
    section.append(el('h3', {}, '购买顾虑'), el('ul', { class: 'entry-list' },
      ...objections.map(item => el('li', {},
        el('strong', {}, item.concern),
        el('p', {}, item.response),
        linkedEvidence(item.evidenceIds, raw)
      ))));
  }
  return section;
}

function content(value) {
  return Array.isArray(value) ? list(value) : el('p', {}, describe(value));
}
