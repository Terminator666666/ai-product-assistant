import { el } from './dom.js';
import { productDetails } from './product.js';
import { insights } from './insights.js';
import { icon } from './icons.js';

// Switching the reference panel never recreates or discards the script editor.
export function inspector(task) {
  const views = [productDetails(task), insights(task)];
  const tabs = ['商品资料', '购买洞察'].map((label, index) => {
    const tab = el('button', {
      type: 'button', role: 'tab', id: `reference-tab-${index}`,
      'aria-controls': `reference-panel-${index}`, 'aria-selected': String(index === 0),
      tabindex: index === 0 ? '0' : '-1'
    }, icon(index === 0 ? 'box' : 'spark'), label);
    tab.addEventListener('click', () => select(index));
    tab.addEventListener('keydown', event => {
      const destinations = { ArrowRight: (index + 1) % tabs.length,
        ArrowLeft: (index + tabs.length - 1) % tabs.length, Home: 0, End: tabs.length - 1 };
      if (!(event.key in destinations)) return;
      event.preventDefault();
      select(destinations[event.key]);
      tabs[destinations[event.key]].focus();
    });
    return tab;
  });
  const panels = views.map((view, index) => {
    const panel = el('div', { class: 'reference-panel', role: 'tabpanel',
      id: `reference-panel-${index}`, 'aria-labelledby': `reference-tab-${index}`, tabindex: '0' }, view);
    panel.hidden = index !== 0;
    return panel;
  });
  function select(selected) {
    tabs.forEach((tab, index) => {
      tab.setAttribute('aria-selected', String(index === selected));
      tab.tabIndex = index === selected ? 0 : -1;
      panels[index].hidden = index !== selected;
    });
  }
  return el('aside', { class: 'reference-workspace', 'aria-label': '创作参考' },
    el('div', { class: 'reference-tabs', role: 'tablist', 'aria-label': '创作参考' }, ...tabs), ...panels);
}
