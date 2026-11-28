// Local, deterministic UI verification. External product/model I/O is injected by e2e/server.js.
const { chromium } = require('@playwright/test');
const { spawn } = require('node:child_process');
const fs = require('node:fs/promises');
const path = require('node:path');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const base = 'http://127.0.0.1:4178';
const output = path.join(root, 'artifacts', 'ui-redesign');
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
const luminance = hex => {
  const values = hex.match(/[a-f\d]{2}/gi).map(value => parseInt(value, 16) / 255)
    .map(value => value <= .04045 ? value / 12.92 : ((value + .055) / 1.055) ** 2.4);
  return values[0] * .2126 + values[1] * .7152 + values[2] * .0722;
};
const ratio = (a, b) => {
  const values = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (values[0] + .05) / (values[1] + .05);
};

(async () => {
  await fs.mkdir(output, { recursive: true });
  const server = spawn(process.execPath, ['e2e/server.js'], { cwd: root, windowsHide: true, stdio: 'ignore' });
  let browser;
  try {
    for (let attempt = 0; attempt < 40; attempt++) {
      if (await fetch(base + '/api/health').then(response => response.ok).catch(() => false)) break;
      if (attempt === 39) throw new Error('UI verification server unavailable');
      await delay(100);
    }
    browser = await chromium.launch({ executablePath: process.env.BROWSER_EXECUTABLE || 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe' });
    const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.goto(base);
    await page.waitForFunction(() => document.querySelector('#service').dataset.state);
    const palette = await page.evaluate(() => {
      const styles = getComputedStyle(document.documentElement);
      return Object.fromEntries(['paper', 'ink', 'muted', 'accent', 'success', 'error', 'field']
        .map(name => [name, styles.getPropertyValue(`--${name}`).trim()]));
    });
    const buttonColors = async () => page.locator('.submit').evaluate(node => {
      const style = getComputedStyle(node);
      const hex = rgb => '#' + rgb.match(/\d+/g).slice(0, 3).map(value => Number(value).toString(16).padStart(2, '0')).join('');
      return [hex(style.color), hex(style.backgroundColor)];
    });
    const normalButton = await buttonColors();
    await page.locator('.submit').hover(); await delay(200);
    const hoverButton = await buttonColors();
    await page.mouse.move(0, 0); await delay(200);
    const placeholder = await page.locator('#product-url').evaluate(node => {
      const color = getComputedStyle(node, '::placeholder').color;
      return '#' + color.match(/\d+/g).slice(0, 3).map(value => Number(value).toString(16).padStart(2, '0')).join('');
    });
    await page.screenshot({ path: path.join(output, 'new-desktop.png'), fullPage: true });
    await page.setViewportSize({ width: 390, height: 844 });
    await page.screenshot({ path: path.join(output, 'new-mobile.png'), fullPage: true });
    await page.setViewportSize({ width: 1440, height: 1000 });
    await page.locator('#product-url').fill('https://www.amazon.com/dp/B0CXT9RSGQ');
    await page.getByRole('button', { name: '开始分析' }).click();
    await page.locator('#editor-title').waitFor();
    await page.evaluate(() => { document.activeElement.blur(); window.scrollTo(0, 0); });
    await page.screenshot({ path: path.join(output, 'result-desktop.png'), fullPage: true });
    await page.getByRole('tab', { name: '购买洞察', exact: true }).click();
    await page.screenshot({ path: path.join(output, 'insights-desktop.png'), fullPage: true });
    await page.getByRole('button', { name: '编辑', exact: true }).click();
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.screenshot({ path: path.join(output, 'editing-desktop.png'), fullPage: true });
    await page.getByRole('button', { name: '取消编辑' }).click();
    await page.getByRole('tab', { name: '商品资料', exact: true }).click();
    const viewportChecks = [];
    for (const width of [390, 768, 1024, 1440]) {
      await page.setViewportSize({ width, height: width === 390 ? 844 : 1000 });
      const fits = await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth);
      assert.ok(fits, `Result overflows at ${width}px`);
      viewportChecks.push({ width, fits });
      if (width === 390) await page.screenshot({ path: path.join(output, 'result-mobile.png'), fullPage: true });
    }
    await page.getByRole('button', { name: '新建分析', exact: true }).click();
    await page.locator('#product-url').fill('https://www.amazon.com/dp/B0DRAFT001');
    await page.getByRole('button', { name: '开始分析' }).click();
    await page.locator('#draft-title').waitFor();
    await page.evaluate(() => { document.activeElement.blur(); window.scrollTo(0, 0); });
    await page.screenshot({ path: path.join(output, 'failed-draft-desktop.png'), fullPage: true });
    const pairs = [
      ['body', palette.ink, palette.paper], ['muted', palette.muted, palette.paper],
      ['placeholder', placeholder, palette.field], ['primary button', ...normalButton],
      ['primary hover', ...hoverButton], ['link', palette.accent, palette.paper],
      ['success', palette.success, palette.paper], ['error', palette.error, palette.paper]
    ].map(([name, foreground, background]) => ({ name, contrast: ratio(foreground, background), foreground, background }));
    for (const pair of pairs) assert.ok(pair.contrast >= 4.5, `${pair.name} contrast ${pair.contrast}`);
    assert.deepEqual(errors, []);
    const live = await fetch('http://localhost:3000').then(response => response.text());
    assert.ok(live.includes('好内容，从理解商品开始。'), 'Live server has not picked up UI');
    await fs.writeFile(path.join(output, 'verification.json'), JSON.stringify({
      fixture: 'Synthetic e2e product/model replies; application, storage, editor and validators are real',
      viewportChecks, contrastChecks: pairs, pageErrors: errors, liveServerUpdated: true
    }, null, 2));
    process.stdout.write(JSON.stringify({ screenshots: output, viewportChecks, contrastChecks: pairs, pageErrors: errors }, null, 2) + '\n');
  } finally {
    await browser?.close();
    server.kill();
  }
})().catch(error => { process.stderr.write(error.stack + '\n'); process.exitCode = 1; });
