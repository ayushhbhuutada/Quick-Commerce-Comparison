// Runs the real UI, hook.js and extract.js in Chromium at phone size. The store pages are
// imitations with invented prices: this proves the logic, not that the live sites still look like this.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { chromium, devices } = require('playwright');
const A = path.join(__dirname, '../app/src/main/assets');
const hook = fs.readFileSync(A + '/hook.js', 'utf8'), extract = fs.readFileSync(A + '/extract.js', 'utf8');

const html = (body, script = '') => `<!doctype html><meta charset=utf-8><body>${body}<script>${script}</script>`;
const viaFetch = (json, body) => html('<div id=r>Loading</div>', `setTimeout(async()=>{const d=await(await fetch('/api/data')).json();document.getElementById('r').innerHTML=${JSON.stringify(body)}},300)`);
const zepto = { items: [
  { product: { name: 'Amul Taaza Toned Fresh Milk', brand: 'Amul' }, productVariant: { id: 'z1', formattedPacksize: '500 ml', images: [] }, mrp: 3000, discountedSellingPrice: 2900, availableQuantity: 5 },
  { product: { name: 'Amul Gold Full Cream Milk', brand: 'Amul' }, productVariant: { id: 'z2', formattedPacksize: '500 ml' }, mrp: 3600, discountedSellingPrice: 3500, availableQuantity: 5 },
  { product: { name: 'Milk Hidden Price', brand: 'X' }, productVariant: { id: 'z3', formattedPacksize: '1 L' }, mrp: 99900, discountedSellingPrice: 88800, availableQuantity: 5 }] };
const blinkit = { snippets: [
  { data: { atc: { cart_item: { product_id: 11, product_name: 'Amul Taaza Toned Milk', brand: 'Amul', unit: '500 ml', price: 27, mrp: 30, inventory: 9 } } } },
  { data: { atc: { cart_item: { product_id: 12, product_name: 'Amul Gold Full Cream Milk', brand: 'Amul', unit: '500 ml', price: 31, mrp: 36, inventory: 0 } } } }] };
const flipkart = { s: [{ productInfo: { value: { id: 'f1', titles: { title: 'Amul Taaza Toned Milk', subtitle: '500 ml' }, pricing: { finalPrice: { value: 28 }, mrp: { value: 30 } }, baseUrl: '/amul/p/itm1?pid=1&marketplace=HYPERLOCAL' } } }] };
const pages = {
  'www.zepto.com': viaFetch(zepto, '<p>₹29 ₹30</p><p>₹35 ₹36</p>'),
  'blinkit.com': viaFetch(blinkit, '<p>₹27 ₹30 ₹31 ₹36</p>'),
  'www.swiggy.com': html('<h1>Select your location</h1>'),
  'www.amazon.in': html('<div data-asin="B1"><h2>Amul Milk 1 L</h2><a href="/dp/B1">x</a><span class="a-price"><span class="a-offscreen">₹99</span></span></div>'),
  'www.flipkart.com': html('<p>₹28 <s>₹30</s></p>', 'window.__INITIAL_STATE__=' + JSON.stringify(flipkart)),
};
const api = { 'www.zepto.com': zepto, 'blinkit.com': blinkit };
const serve = (c, over = {}) => c.route(/^https:/, (r) => {
  const u = new URL(r.request().url());
  if (u.pathname === '/api/data') return r.fulfill({ json: api[u.hostname] });
  const body = { ...pages, ...over }[u.hostname];
  return body ? r.fulfill({ contentType: 'text/html', body }) : r.abort();
});

let browser;
test.before(async () => { browser = await chromium.launch(); });
test.after(() => browser.close());

async function readPage(store, url, over) {
  const c = await browser.newContext(); await serve(c, over); await c.addInitScript(hook);
  const p = await c.newPage(); await p.goto(url); await p.waitForTimeout(700);
  const r = await p.evaluate(extract + `;window.__qcRead('${store}')`);
  await c.close(); return r;
}

test('prices that the page does not show are never reported; paise become rupees', async () => {
  const r = await readPage('zepto', 'https://www.zepto.com/search?query=milk');
  assert.deepEqual(r.products.map((p) => [p.id, p.price]), [['z1', 29], ['z2', 35]]);
});
test('normal-delivery listings on Amazon are rejected, quick ones accepted', async () => {
  assert.equal((await readPage('amazon', 'https://www.amazon.in/s')).status, 'wrongstore');
  const r = await readPage('amazon', 'https://www.amazon.in/s', { 'www.amazon.in': pages['www.amazon.in'].replace('/dp/B1', '/dp/B1?almBrandId=ctnow') });
  assert.deepEqual(r.products.map((p) => p.price), [99]);
});
test('tiles on screen are read when the data format is unknown, ignoring the struck-out MRP', async () => {
  const tile = (n, s, p, m) => `<a href="/p/${p}"><div><img src="https://x.test/y.png"><div>8 MINS</div><div>${n}</div><div>${s}</div><div><div style="text-decoration:line-through">₹${m}</div><div>₹${p}</div></div><div>ADD</div></div></a>`;
  const r = await readPage('blinkit', 'https://blinkit.com/s/', { 'blinkit.com': html(tile('Amul Butter Salted', '100 g', 58, 62) + tile('Amul Butter Salted', '500 g', 285, 300)) });
  assert.deepEqual(r.products.map((p) => [p.name, p.size, p.price, p.mrp]), [['Amul Butter Salted', '100 g', 58, 62], ['Amul Butter Salted', '500 g', 285, 300]]);
});
test('a tile holding two products is skipped, and one bad record does not hide the rest', async () => {
  const two = '<div><img src="https://x.test/y.png"><p>Amul Butter</p><p>₹58</p><p>ADD</p><p>Amul Cheese Slices Family Pack</p><p>₹285</p><p>ADD</p></div>';
  assert.deepEqual((await readPage('blinkit', 'https://blinkit.com/s/', { 'blinkit.com': html(two) })).products, []);
  const bad = { a: [{ titles: { title: 'Broken' }, pricing: { finalPrice: { value: 28 } }, baseUrl: 'https://[' }, flipkart] };
  const r = await readPage('flipkart', 'https://www.flipkart.com/search', { 'www.flipkart.com': html('<p>₹28</p>', 'window.__INITIAL_STATE__=' + JSON.stringify(bad)) });
  assert.deepEqual(r.products.map((p) => p.id), ['f1']);
});
test('search, compare, basket and order on a phone-sized screen', async () => {
  const stores = await browser.newContext(); await serve(stores); await stores.addInitScript(hook);
  const tabs = {}, calls = []; let most = 0;
  const phone = await browser.newContext({ ...devices['Pixel 7'] });
  const ui = await phone.newPage(); const errors = []; ui.on('pageerror', (e) => errors.push(e.message));
  ui.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  await ui.exposeFunction('_native', async (fn, store, arg) => {
    calls.push([fn, store, arg]);
    if (fn === 'close') { const t = tabs[store]; delete tabs[store]; await t?.close(); }
    if (fn === 'load') { tabs[store] ??= await stores.newPage(); most = Math.max(most, Object.keys(tabs).length); await tabs[store].goto(arg).catch(() => {}); }
    if (fn === 'read' || fn === 'report') {
      const json = await tabs[store]?.evaluate(extract + `;JSON.stringify(window.${fn === 'read' ? '__qcRead' : '__qcReport'}('${store}'))`).catch(() => null);
      await ui.evaluate(([t, j]) => window.onRead(t, j), [arg, json ?? null]);
    }
  });
  await ui.addInitScript(() => { window.Android = Object.fromEntries(['load', 'read', 'report', 'share', 'close', 'show', 'order'].map((f) => [f, (s, a) => { window._native(f, s, a); }])); });
  await ui.goto('file://' + A + '/ui/index.html');
  const shot = (n) => process.env.SHOTS && ui.screenshot({ path: `${process.env.SHOTS}/${n}.png` });
  await shot('1-start');
  await ui.fill('#q', 'milk'); await ui.press('#q', 'Enter');
  await ui.waitForFunction(() => !document.querySelector('.busy'), null, { timeout: 40000 });
  assert.ok(most <= 2, `at most two store pages open, saw ${most}`);
  assert.deepEqual(Object.keys(tabs), [], 'all store pages closed after the search');
  const first = ui.locator('.card').first();
  assert.deepEqual(await first.locator('.offer b').allTextContents(), ['₹27', '₹28', '₹29']);
  assert.match(await first.locator('.win').innerText(), /Blinkit/);
  assert.match(await ui.locator('#notice').innerText(), /Instamart needs your delivery address[\s\S]*Amazon Now showed its normal-delivery/);
  // Out-of-stock Blinkit offer is cheaper but must not win.
  const second = ui.locator('.card').nth(1);
  assert.deepEqual(await second.locator('.win').allInnerTexts().then((t) => t.map((x) => x.split('\n')[0])), ['Zepto']);
  await shot('2-results');
  await first.locator('.win .order').click();
  assert.deepEqual(calls.at(-1), ['order', 'blinkit', 'https://blinkit.com/prn/amul-taaza-toned-milk/prid/11']);
  await ui.getByText('Share report').click();
  for (let i = 0; i < 40 && calls.at(-1)[0] !== 'share'; i++) await ui.waitForTimeout(50);
  assert.match(calls.at(-1)[1], /Blinkit \(ok\)[\s\S]*cart_item/);
  await first.locator('.add').click(); await second.locator('.add').click();
  await ui.click('#tab-basket');
  assert.match(await ui.locator('#view-basket h2').nth(1).innerText(), /Only Zepto has everything: ₹64/);
  await shot('3-basket');
  assert.ok(await ui.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'no sideways scrolling');
  // Android closed the app in the background: basket and last comparison come back, with their true age.
  await ui.evaluate(() => { const l = JSON.parse(localStorage.last); for (const k in l.at) l.at[k] -= 30 * 60000; localStorage.last = JSON.stringify(l); });
  await ui.reload(); assert.equal(await ui.locator('#badge').innerText(), '2');
  assert.equal(await ui.locator('.card').count(), 2);
  assert.match(await ui.locator('#count').innerText(), /checked 30 min ago/);
  // Done in a store that needed an address retries that store only.
  calls.length = 0; await ui.evaluate(() => window.onStoreClosed('instamart'));
  await ui.waitForFunction(() => !document.querySelector('.busy'), null, { timeout: 30000 });
  assert.deepEqual([...new Set(calls.filter((c) => c[0] === 'load').map((c) => c[1]))], ['instamart']);
  assert.deepEqual(errors, []);
});
