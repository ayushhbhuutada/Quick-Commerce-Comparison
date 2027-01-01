// Awkward situations, with the phone side replaced by canned answers so each case is quick and exact.
const test = require('node:test');
const assert = require('node:assert');
const path = require('node:path');
const { chromium } = require('playwright');
const UI = 'file://' + path.join(__dirname, '../app/src/main/assets/ui/index.html');
let browser;
test.before(async () => { browser = await chromium.launch(); });
test.after(() => browser.close());
const P = (store, id, name, price, size = '500 ml') => ({ store, id, name, size, brand: '', price, mrp: null, image: null, url: null, inStock: true });

// answers: { store: { after: ms, r: {status, products} } }; stores not listed say "empty".
async function open(answers, viewport = { width: 360, height: 640 }) {
  const ui = await (await browser.newContext({ viewport })).newPage();
  ui.errors = []; ui.on('pageerror', (e) => ui.errors.push(e.message));
  await ui.addInitScript((answers) => {
    const t0 = {}; window.calls = [];
    window.Android = { load: (s, u) => { t0[s] = Date.now(); calls.push(['load', s, u]); }, close: () => {}, share: () => {}, show: (...a) => calls.push(['show', ...a]), order: (...a) => calls.push(['order', ...a]),
      report: (s, t) => window.onRead(t, '{}'),
      read: (s, t) => { const a = answers[s]; setTimeout(() => window.onRead(t, JSON.stringify(!a || Date.now() - t0[s] < (a.after || 0) ? { status: 'loading', products: [] } : a.r)), 5); } };
  }, answers);
  await ui.goto(UI);
  return ui;
}
const ok = (...products) => ({ status: 'ok', products });
const find = async (ui, text) => { await ui.fill('#q', text); await ui.press('#q', 'Enter'); };

test('an item added mid-search picks up stores that answer later', async () => {
  const ui = await open({ zepto: { r: ok(P('zepto', 'z', 'Amul Milk', 30)) }, blinkit: { after: 4000, r: ok(P('blinkit', 'b', 'Amul Milk', 27)) } });
  await find(ui, 'milk'); await ui.locator('.add').first().click();
  await ui.waitForFunction(() => document.querySelectorAll('.offer').length === 2);
  await ui.click('#tab-basket');
  assert.match(await ui.locator('#view-basket').innerText(), /Blinkit is cheapest before fees: ₹27/);
  assert.deepEqual(ui.errors, []);
});
test('a slow page that first asks for a location still gets its prices', async () => {
  const ui = await open({});
  await ui.evaluate(() => { let n = 0; const loc = { status: 'location', products: [] }; const good = { status: 'ok', products: [{ store: 'zepto', id: '1', name: 'Milk', size: '1 L', brand: '', price: 60, inStock: true }] };
    const start = Date.now(); window.Android.read = (s, t) => setTimeout(() => window.onRead(t, JSON.stringify(s === 'zepto' && Date.now() - start > 8000 ? good : loc)), 5); });
  await find(ui, 'milk');
  await ui.waitForSelector('.offer', { timeout: 12000 });
});
test('product names cannot inject page code, and long names fit a 320 px screen', async () => {
  const evil = '<img src=x onerror="window.hacked=1"> ' + 'Superlongunbrokenproductname'.repeat(6);
  const ui = await open({ zepto: { r: ok(P('zepto', 'z', evil, 123456.5)) } }, { width: 320, height: 560 });
  await find(ui, 'superlong'); await ui.waitForSelector('.offer'); await ui.locator('.add').click();
  const wide = () => ui.evaluate(() => document.documentElement.scrollWidth - innerWidth);
  assert.equal(await ui.evaluate(() => window.hacked), undefined);
  assert.ok((await wide()) <= 0, 'results fit');
  await ui.click('#tab-basket'); assert.ok((await wide()) <= 0, 'basket fits');
});
test('special characters reach every store intact; blank searches do nothing', async () => {
  const ui = await open({});
  await find(ui, '   '); assert.equal(await ui.evaluate(() => calls.length), 0);
  await find(ui, 'दूध & 50% off #1'); await ui.waitForFunction(() => calls.length >= 2);
  for (const [, , u] of await ui.evaluate(() => calls)) assert.equal(new URL(u).searchParams.get('query') ?? new URL(u).searchParams.get('q'), 'दूध & 50% off #1');
});
test('a second search replaces the first, and late answers are ignored', async () => {
  const ui = await open({ zepto: { after: 1500, r: ok(P('zepto', 'z', 'Bread', 40)) } });
  await find(ui, 'bread'); await ui.waitForTimeout(300); await find(ui, 'atta');
  await ui.waitForSelector('.offer');
  assert.equal(await ui.locator('.offer').count(), 1);
  assert.equal(await ui.inputValue('#q'), 'atta');
});
test('basket quantity, fees and removal', async () => {
  const ui = await open({ zepto: { r: ok(P('zepto', 'z', 'Amul Milk', 30)) }, blinkit: { r: ok(P('blinkit', 'b', 'Amul Milk', 27)) } });
  await find(ui, 'milk'); await ui.waitForFunction(() => document.querySelectorAll('.offer').length === 2);
  await ui.locator('.add').click(); await ui.click('#tab-basket');
  await ui.getByLabel('One more Amul Milk').click();
  assert.match(await ui.locator('#view-basket').innerText(), /Blinkit is cheapest before fees: ₹54/);
  await ui.getByLabel('Blinkit fees').fill('25'); await ui.getByLabel('Blinkit fees').blur();
  await ui.getByLabel('Zepto fees').fill('0'); await ui.getByLabel('Zepto fees').blur();
  assert.match(await ui.locator('#view-basket').innerText(), /Zepto is cheapest: ₹60/);
  await ui.getByLabel('One less Amul Milk').click(); await ui.getByLabel('One less Amul Milk').click();
  assert.match(await ui.locator('#view-basket').innerText(), /basket is empty/);
});
